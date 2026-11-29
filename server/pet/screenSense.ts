import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { promisify } from "node:util";
import type {
  ActiveWindowInfo,
  MediaKind,
  MonitorBounds,
  ScreenContextSnapshot,
  ScreenPlatform,
  ScreenRect,
  SenseScreenOptions
} from "./types.js";

const execFileAsync = promisify(execFile);

const ACTIVE_CACHE_TTL_MS = 2_500;
const SENSE_CACHE_TTL_MS = 3_000;

let cachedActive: ActiveWindowInfo | null = null;
let inFlightActive: Promise<ActiveWindowInfo> | null = null;
let lastValidActive: { activeApp: string; activeTitle: string } | null = null;

let cachedSnapshot: ScreenContextSnapshot | null = null;
let cachedSnapshotKey = "";
let inFlightSense: Promise<ScreenContextSnapshot> | null = null;

/**
 * Script Python ultra-leve (AT-SPI2 + Mutter DisplayConfig + MPRIS D-Bus).
 * NÃO tira screenshot — executa em ~25–50ms com uso irrisório de CPU.
 */
const PY_ACTIVE_CONTEXT_SCRIPT = `
import json, sys, time
import gi

result = {
    "capturedAt": int(time.time() * 1000),
    "activeApp": "",
    "activeTitle": "",
    "isFullscreen": False,
    "mediaPlaying": False,
    "mediaPlayer": None,
    "mediaDurationSec": None,
    "mediaTitle": None,
    "mediaArtist": None,
    "mediaAlbum": None,
    "mediaGenre": None,
    "mediaUrl": None,
    "monitors": [],
    "petWindowRect": None,
}

# 1. Monitores via GNOME Mutter DisplayConfig
primary_mon = None
try:
    gi.require_version("Gio", "2.0")
    from gi.repository import Gio, GLib
    bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    try:
        dc = Gio.DBusProxy.new_sync(
            bus, Gio.DBusProxyFlags.NONE, None,
            "org.gnome.Mutter.DisplayConfig",
            "/org/gnome/Mutter/DisplayConfig",
            "org.gnome.Mutter.DisplayConfig", None
        )
        _serial, monitors_raw, logical_raw, _props = dc.call_sync(
            "GetCurrentState", None, Gio.DBusCallFlags.NONE, 1500, None
        ).unpack()
        mode_by_conn = {}
        for spec, modes, _mprops in monitors_raw:
            conn = spec[0]
            for m in modes:
                if m[6].get("is-current"):
                    mode_by_conn[conn] = (int(m[1]), int(m[2]))
                    break
        for lm in logical_raw:
            lx, ly, scale, _transform, is_primary, mons = lm[0], lm[1], float(lm[2]), lm[3], bool(lm[4]), lm[5]
            conn = mons[0][0] if mons else ""
            pw, ph = mode_by_conn.get(conn, (1920, 1080))
            lw = int(round(pw / scale)) if scale > 0 else pw
            lh = int(round(ph / scale)) if scale > 0 else ph
            entry = {
                "x": int(lx), "y": int(ly), "w": lw, "h": lh,
                "scale": round(scale, 3), "primary": is_primary, "connector": conn
            }
            result["monitors"].append(entry)
            if is_primary:
                primary_mon = entry
    except Exception:
        pass

    # 2. Detecção leve de música via MPRIS D-Bus
    try:
        dbus_proxy = Gio.DBusProxy.new_sync(
            bus, Gio.DBusProxyFlags.NONE, None,
            "org.freedesktop.DBus", "/org/freedesktop/DBus",
            "org.freedesktop.DBus", None
        )
        names = dbus_proxy.call_sync("ListNames", None, Gio.DBusCallFlags.NONE, 1200, None).unpack()[0]
        mpris_names = [n for n in names if n.startswith("org.mpris.MediaPlayer2.")]
        for mname in mpris_names:
            try:
                pproxy = Gio.DBusProxy.new_sync(
                    bus, Gio.DBusProxyFlags.NONE, None,
                    mname, "/org/mpris/MediaPlayer2",
                    "org.freedesktop.DBus.Properties", None
                )
                status = pproxy.call_sync(
                    "Get", GLib.Variant("(ss)", ("org.mpris.MediaPlayer2.Player", "PlaybackStatus")),
                    Gio.DBusCallFlags.NONE, 900, None
                ).unpack()[0]
                if status == "Playing":
                    meta = pproxy.call_sync(
                        "Get", GLib.Variant("(ss)", ("org.mpris.MediaPlayer2.Player", "Metadata")),
                        Gio.DBusCallFlags.NONE, 900, None
                    ).unpack()[0]
                    ident = None
                    try:
                        ident = pproxy.call_sync(
                            "Get", GLib.Variant("(ss)", ("org.mpris.MediaPlayer2", "Identity")),
                            Gio.DBusCallFlags.NONE, 600, None
                        ).unpack()[0]
                    except Exception:
                        ident = mname.replace("org.mpris.MediaPlayer2.", "").split(".")[0]
                    title = meta.get("xesam:title")
                    artists = meta.get("xesam:artist")
                    album = meta.get("xesam:album")
                    genres = meta.get("xesam:genre")
                    url = meta.get("xesam:url")
                    length_us = meta.get("mpris:length")
                    artist_str = None
                    if isinstance(artists, (list, tuple)) and artists:
                        artist_str = ", ".join(str(a) for a in artists if a)
                    elif isinstance(artists, str) and artists:
                        artist_str = artists
                    genre_str = None
                    if isinstance(genres, (list, tuple)) and genres:
                        genre_str = ", ".join(str(g) for g in genres if g)
                    elif isinstance(genres, str) and genres:
                        genre_str = genres
                    result["mediaPlaying"] = True
                    result["mediaPlayer"] = str(ident).strip()[:64] if ident else None
                    result["mediaDurationSec"] = int(round(float(length_us) / 1_000_000.0)) if isinstance(length_us, (int, float)) and length_us > 0 else None
                    result["mediaTitle"] = str(title).strip()[:120] if title else None
                    result["mediaArtist"] = artist_str[:100] if artist_str else None
                    result["mediaAlbum"] = str(album).strip()[:100] if album else None
                    result["mediaGenre"] = genre_str[:80] if genre_str else None
                    result["mediaUrl"] = str(url).strip()[:200] if url else None
                    break
            except Exception:
                continue
    except Exception:
        pass
except Exception:
    pass

# 3. Janela ativa, fullscreen e rect do overlay Null Dot via AT-SPI2
preferred_app = (sys.argv[1] if len(sys.argv) > 1 else "").strip().lower()
fallback_windows = []

def is_null_dot_window(aname, wname):
    al = aname.lower()
    wl = wname.lower()
    return ("null dot" in wl or "null-dot" in wl or al in ("null dot", "null-dot"))

def app_priority(aname):
    al = aname.lower()
    if any(k in al for k in ("chrome", "chromium", "firefox", "edge", "zen", "vivaldi")):
        return 3
    if any(k in al for k in ("code", "cursor", "ptyxis", "terminal", "wezterm", "alacritty", "kitty", "jetbrains")):
        return 2
    return 1

try:
    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi
    try:
        Atspi.set_timeout(150, 150)
    except Exception:
        pass
    desktop = Atspi.get_desktop(0)
    top_bar_showing = True
    primary_w = primary_mon["w"] if primary_mon else 1920
    primary_h = primary_mon["h"] if primary_mon else 1080
    primary_x = primary_mon["x"] if primary_mon else 0

    for i in range(desktop.get_child_count()):
        app = desktop.get_child_at_index(i)
        if not app:
            continue
        aname = (app.get_name() or "").strip()
        if not aname:
            continue

        if aname == "gnome-shell":
            # Checa se a barra superior do GNOME (altura ~24..44px) está visível no monitor primário
            try:
                stage = app.get_child_at_index(0)
                if stage and stage.get_child_count() > 0:
                    root_panel = stage.get_child_at_index(0)
                    if root_panel:
                        for c_idx in range(min(root_panel.get_child_count(), 10)):
                            ch = root_panel.get_child_at_index(c_idx)
                            if not ch:
                                continue
                            comp = ch.get_component_iface()
                            if not comp:
                                continue
                            r = comp.get_extents(Atspi.CoordType.SCREEN)
                            if r.width >= primary_w - 8 and 20 <= r.height <= 48 and abs(r.x - primary_x) <= 8:
                                st = ch.get_state_set()
                                top_bar_showing = bool(st.contains(Atspi.StateType.SHOWING))
                                break
            except Exception:
                pass
            continue

        for j in range(app.get_child_count()):
            w = app.get_child_at_index(j)
            if not w:
                continue
            try:
                wname = (w.get_name() or "").strip()
                st = w.get_state_set()
                comp = w.get_component_iface()
                rect = comp.get_extents(Atspi.CoordType.SCREEN) if comp else None

                # Identifica e ignora a janelinha do pet Null Dot (e o painel Null Dot) como activeApp
                if is_null_dot_window(aname, wname):
                    if rect and 80 <= rect.width <= 260 and 80 <= rect.height <= 260:
                        result["petWindowRect"] = {
                            "x": int(rect.x), "y": int(rect.y),
                            "w": int(rect.width), "h": int(rect.height)
                        }
                    continue

                if aname in ("gjs", "mutter-x11-frames") or wname.startswith("Desktop Icons"):
                    continue

                is_showing = bool(st.contains(Atspi.StateType.SHOWING))
                if is_showing and rect and rect.width >= 260 and rect.height >= 160 and (wname or aname):
                    fallback_windows.append({
                        "app": aname,
                        "title": wname[:200],
                        "area": int(rect.width) * int(rect.height),
                    })

                if st.contains(Atspi.StateType.ACTIVE):
                    result["activeApp"] = aname
                    result["activeTitle"] = wname[:200]
                    states = [s.value_nick for s in st.get_states()]
                    explicit_fs = "full-screen" in states or "fullscreen" in states
                    covers_primary = bool(
                        rect and rect.width >= primary_w - 2 and rect.height >= primary_h - 2 and not top_bar_showing
                    )
                    result["isFullscreen"] = bool(explicit_fs or covers_primary)
            except Exception:
                continue

    if not result["activeApp"] and fallback_windows:
        chosen = None
        if preferred_app:
            for fw in fallback_windows:
                if fw["app"].lower() == preferred_app:
                    chosen = fw
                    break
        if not chosen:
            fallback_windows.sort(key=lambda fw: (app_priority(fw["app"]), 1 if fw["title"] else 0, fw["area"]), reverse=True)
            chosen = fallback_windows[0]
        result["activeApp"] = chosen["app"]
        result["activeTitle"] = chosen["title"]
except Exception:
    pass

print(json.dumps(result, ensure_ascii=False))
`;

/**
 * Script Python 100% silencioso via AT-SPI2 + Mutter DisplayConfig + MPRIS D-Bus (+ X11).
 * ZERO screenshots e ZERO XDG Portal Screenshot — lê diretamente a árvore do GNOME Shell
 * (Window group com Z-order e coordenadas globais exatas em multi-monitor, Ubuntu Dock),
 * ícones visíveis da Área de Trabalho (com teste de oclusão), janelas flutuantes/laterais
 * e elementos acessíveis de apps.
 */
const PY_SENSE_SCREEN_SCRIPT = `
import hashlib, json, sys, time
import gi

cfg = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
max_platforms = max(8, min(120, int(cfg.get("maxPlatforms", 64))))
exclude_rect_arg = cfg.get("excludeRect")
monitor_bounds_arg = cfg.get("monitorBounds")
preferred_app = str(cfg.get("preferredApp") or "").strip().lower()

out = {
    "capturedAt": int(time.time() * 1000),
    "activeApp": "",
    "activeTitle": "",
    "isFullscreen": False,
    "mediaPlaying": False,
    "mediaPlayer": None,
    "mediaDurationSec": None,
    "mediaTitle": None,
    "mediaArtist": None,
    "mediaAlbum": None,
    "mediaGenre": None,
    "mediaUrl": None,
    "platforms": [],
    "screenHash": "",
    "source": "atspi",
}

monitors = []
primary_mon = None
pet_rect = None
atspi_platforms = []
dock_platforms = []
desktop_icon_platforms = []
window_platforms = []
visible_windows = []
stage_windows_raw = []
dock_buttons_raw = []
desktop_icon_wins = []

gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)

# 1. Monitores (Mutter DisplayConfig)
try:
    dc = Gio.DBusProxy.new_sync(
        bus, Gio.DBusProxyFlags.NONE, None,
        "org.gnome.Mutter.DisplayConfig",
        "/org/gnome/Mutter/DisplayConfig",
        "org.gnome.Mutter.DisplayConfig", None
    )
    _serial, monitors_raw, logical_raw, _props = dc.call_sync(
        "GetCurrentState", None, Gio.DBusCallFlags.NONE, 1500, None
    ).unpack()
    mode_by_conn = {}
    for spec, modes, _mprops in monitors_raw:
        conn = spec[0]
        for m in modes:
            if m[6].get("is-current"):
                mode_by_conn[conn] = (int(m[1]), int(m[2]))
                break
    for lm in logical_raw:
        lx, ly, scale, _tr, is_primary, mons = lm[0], lm[1], float(lm[2]), lm[3], bool(lm[4]), lm[5]
        conn = mons[0][0] if mons else ""
        pw, ph = mode_by_conn.get(conn, (1920, 1080))
        lw = int(round(pw / scale)) if scale > 0 else pw
        lh = int(round(ph / scale)) if scale > 0 else ph
        entry = {"x": int(lx), "y": int(ly), "w": lw, "h": lh, "scale": scale, "primary": is_primary, "connector": conn}
        monitors.append(entry)
        if is_primary:
            primary_mon = entry
except Exception:
    pass

if not monitors:
    monitors = [{"x": 0, "y": 0, "w": 1920, "h": 1080, "scale": 1.0, "primary": True, "connector": "default"}]
    primary_mon = monitors[0]
if not primary_mon:
    primary_mon = monitors[0]

def find_monitor_for_point(gx, gy):
    for m in monitors:
        if m["x"] <= gx < m["x"] + m["w"] and m["y"] <= gy < m["y"] + m["h"]:
            return m
    return primary_mon

def clip_to_monitor(cand):
    cx = cand["x"] + cand["w"] * 0.5
    cy = cand["y"] + cand["h"] * 0.5
    m = find_monitor_for_point(cx, cy)
    if not m:
        return cand
    mx1, my1, mx2, my2 = m["x"], m["y"], m["x"] + m["w"], m["y"] + m["h"]
    nx1 = max(mx1, cand["x"])
    ny1 = max(my1, cand["y"])
    nx2 = min(mx2, cand["x"] + cand["w"])
    ny2 = min(my2, cand["y"] + cand["h"])
    nw = nx2 - nx1
    nh = ny2 - ny1
    if nw < 12 or nh < 10:
        return None
    cand["x"], cand["y"], cand["w"], cand["h"] = int(nx1), int(ny1), int(nw), int(nh)
    return cand

# 2. MPRIS D-Bus (mídia tocando)
try:
    dbus_proxy = Gio.DBusProxy.new_sync(
        bus, Gio.DBusProxyFlags.NONE, None,
        "org.freedesktop.DBus", "/org/freedesktop/DBus",
        "org.freedesktop.DBus", None
    )
    names = dbus_proxy.call_sync("ListNames", None, Gio.DBusCallFlags.NONE, 1200, None).unpack()[0]
    for mname in [n for n in names if n.startswith("org.mpris.MediaPlayer2.")]:
        try:
            pproxy = Gio.DBusProxy.new_sync(
                bus, Gio.DBusProxyFlags.NONE, None,
                mname, "/org/mpris/MediaPlayer2",
                "org.freedesktop.DBus.Properties", None
            )
            status = pproxy.call_sync(
                "Get", GLib.Variant("(ss)", ("org.mpris.MediaPlayer2.Player", "PlaybackStatus")),
                Gio.DBusCallFlags.NONE, 800, None
            ).unpack()[0]
            if status == "Playing":
                meta = pproxy.call_sync(
                    "Get", GLib.Variant("(ss)", ("org.mpris.MediaPlayer2.Player", "Metadata")),
                    Gio.DBusCallFlags.NONE, 800, None
                ).unpack()[0]
                ident = None
                try:
                    ident = pproxy.call_sync(
                        "Get", GLib.Variant("(ss)", ("org.mpris.MediaPlayer2", "Identity")),
                        Gio.DBusCallFlags.NONE, 600, None
                    ).unpack()[0]
                except Exception:
                    ident = mname.replace("org.mpris.MediaPlayer2.", "").split(".")[0]
                title = meta.get("xesam:title")
                artists = meta.get("xesam:artist")
                album = meta.get("xesam:album")
                genres = meta.get("xesam:genre")
                url = meta.get("xesam:url")
                length_us = meta.get("mpris:length")
                artist_str = ", ".join(str(a) for a in artists if a) if isinstance(artists, (list, tuple)) else (str(artists) if artists else None)
                genre_str = ", ".join(str(g) for g in genres if g) if isinstance(genres, (list, tuple)) else (str(genres) if genres else None)
                out["mediaPlaying"] = True
                out["mediaPlayer"] = str(ident).strip()[:64] if ident else None
                out["mediaDurationSec"] = int(round(float(length_us) / 1_000_000.0)) if isinstance(length_us, (int, float)) and length_us > 0 else None
                out["mediaTitle"] = str(title).strip()[:120] if title else None
                out["mediaArtist"] = artist_str[:100] if artist_str else None
                out["mediaAlbum"] = str(album).strip()[:100] if album else None
                out["mediaGenre"] = genre_str[:80] if genre_str else None
                out["mediaUrl"] = str(url).strip()[:200] if url else None
                break
        except Exception:
            continue
except Exception:
    pass

# 3. AT-SPI2 completo (GNOME Shell Window group + Ubuntu Dock + Desktop Icons + Apps)
TEXT_ROLES = {
    "heading", "link", "push button", "page tab", "static",
    "text", "paragraph", "label", "menu item", "entry"
}
SKIP_APPS = {"gnome-shell", "gjs", "mutter-x11-frames"}
top_bar_showing = True
dock_monitor = None
dock_rects = []
desktop_icon_nodes = []

def is_valid_coord(v):
    return -100000 < v < 100000

def clean_icon_label(raw):
    s = (raw or "").replace("\\u200b", "").strip()
    for suf in (" Folder", " File", " Pasta", " Arquivo"):
        if s.endswith(suf) and len(s) > len(suf):
            s = s[:-len(suf)].strip()
    return " ".join(s.split())[:48]

def walk_atspi_text(node, app_name, depth, collected, budget, ox, oy, win_w, win_h, global_win):
    if not node or depth > 10 or len(collected) >= 36 or budget[0] <= 0:
        return
    budget[0] -= 1
    try:
        st = node.get_state_set()
        if depth > 1 and not st.contains(Atspi.StateType.VISIBLE):
            return
        role = node.get_role_name()
        if role in TEXT_ROLES and st.contains(Atspi.StateType.SHOWING):
            comp = node.get_component_iface()
            if comp:
                r = comp.get_extents(Atspi.CoordType.SCREEN)
                if r and is_valid_coord(r.x) and is_valid_coord(r.y) and 24 <= r.width <= 860 and 12 <= r.height <= 64:
                    gx, gy = int(r.x), int(r.y)
                    # Mapeia coordenadas locais de Wayland (0..win_w, 0..win_h) para coordenadas globais da janela
                    if (ox != 0 or oy != 0) and global_win:
                        in_global = (
                            global_win["x"] - 8 <= gx <= global_win["x"] + global_win["w"] + 8
                            and global_win["y"] - 8 <= gy <= global_win["y"] + global_win["h"] + 8
                        )
                        if not in_global and 0 <= gx <= win_w + 8 and 0 <= gy <= win_h + 8:
                            gx += ox
                            gy += oy
                    if gy >= 32:
                        label = (node.get_name() or "").strip()
                        if not label:
                            ti = node.get_text_iface()
                            if ti:
                                nc = min(ti.get_character_count(), 64)
                                if nc > 0:
                                    label = (ti.get_text(0, nc) or "").strip()
                        label = " ".join(label.split())[:64]
                        if label:
                            kind = "word" if (len(label.split()) <= 3 and r.width <= 320) else "text-line"
                            collected.append({
                                "id": f"atspi_{len(collected)}",
                                "kind": kind,
                                "x": gx, "y": gy,
                                "w": int(r.width), "h": int(r.height),
                                "label": label,
                                "appName": app_name,
                                "confidence": 0.94 if role in ("heading", "link", "page tab") else 0.86,
                                "_z": global_win["z"] if global_win else -1,
                            })
        cnt = min(node.get_child_count(), 32)
        for idx in range(cnt):
            if len(collected) >= 36 or budget[0] <= 0:
                break
            ch = node.get_child_at_index(idx)
            if ch:
                walk_atspi_text(ch, app_name, depth + 1, collected, budget, ox, oy, win_w, win_h, global_win)
    except Exception:
        return

def collect_dock_buttons(panel_node, collected):
    stack = [(panel_node, 0)]
    visited = 0
    while stack and visited < 260 and len(collected) < 28:
        nd, dp = stack.pop()
        visited += 1
        try:
            ss = nd.get_state_set()
            if dp > 0 and not ss.contains(Atspi.StateType.VISIBLE):
                continue
            rl = nd.get_role_name()
            if ss.contains(Atspi.StateType.SHOWING) and rl in ("button", "toggle button", "push button"):
                comp = nd.get_component_iface()
                if comp:
                    e = comp.get_extents(Atspi.CoordType.SCREEN)
                    nm = (nd.get_name() or "").strip()
                    if (
                        nm
                        and is_valid_coord(e.x) and is_valid_coord(e.y)
                        and 28 <= e.width <= 130 and 28 <= e.height <= 130
                        and e.y >= 32
                    ):
                        collected.append({
                            "x": int(e.x), "y": int(e.y),
                            "w": int(e.width), "h": int(e.height),
                            "label": nm[:48],
                        })
            if dp < 11:
                nch = min(nd.get_child_count(), 40)
                for m in range(nch - 1, -1, -1):
                    c = nd.get_child_at_index(m)
                    if c:
                        stack.append((c, dp + 1))
        except Exception:
            continue

def collect_desktop_icons(win_node):
    icons = []
    inset_x = 0
    inset_y = 0
    try:
        if win_node.get_child_count() > 0:
            p0 = win_node.get_child_at_index(0)
            if p0:
                c0 = p0.get_component_iface()
                if c0:
                    r0 = c0.get_extents(Atspi.CoordType.SCREEN)
                    if is_valid_coord(r0.x) and is_valid_coord(r0.y):
                        inset_x, inset_y = int(r0.x), int(r0.y)
    except Exception:
        pass

    stack = [(win_node, 0)]
    visited = 0
    while stack and visited < 320 and len(icons) < 36:
        nd, dp = stack.pop()
        visited += 1
        try:
            ss = nd.get_state_set()
            if dp > 0 and not ss.contains(Atspi.StateType.VISIBLE):
                continue
            rl = nd.get_role_name()
            nm = (nd.get_name() or "").strip()
            if dp >= 2 and rl == "filler" and nm and ss.contains(Atspi.StateType.SHOWING):
                comp = nd.get_component_iface()
                if comp:
                    e = comp.get_extents(Atspi.CoordType.SCREEN)
                    if is_valid_coord(e.x) and is_valid_coord(e.y) and 40 <= e.width <= 220 and 40 <= e.height <= 180:
                        label = clean_icon_label(nm)
                        if label:
                            icons.append({
                                "x": int(e.x), "y": int(e.y),
                                "w": int(e.width), "h": int(e.height),
                                "label": label,
                            })
                            continue  # não precisa descer dentro do mesmo ícone
            if dp < 6:
                nch = min(nd.get_child_count(), 60)
                for m in range(nch - 1, -1, -1):
                    c = nd.get_child_at_index(m)
                    if c:
                        stack.append((c, dp + 1))
        except Exception:
            continue
    return inset_x, inset_y, icons

try:
    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi
    try:
        Atspi.set_timeout(150, 150)
    except Exception:
        pass
    desktop = Atspi.get_desktop(0)
    primary_w = primary_mon["w"]
    primary_h = primary_mon["h"]
    primary_x = primary_mon["x"]

    for i in range(desktop.get_child_count()):
        app = desktop.get_child_at_index(i)
        if not app:
            continue
        aname = (app.get_name() or "").strip()
        if not aname:
            continue

        # 3a) GNOME Shell: Top bar, Window group (coordenadas globais + Z-order) e Ubuntu Dock
        if aname == "gnome-shell":
            try:
                stage = app.get_child_at_index(0)
                if stage and stage.get_child_count() > 0:
                    rp = stage.get_child_at_index(0)
                    if rp:
                        wg_node = None
                        for c_idx in range(min(rp.get_child_count(), 32)):
                            ch = rp.get_child_at_index(c_idx)
                            if not ch:
                                continue
                            cname = (ch.get_name() or "").strip()
                            if cname == "Window group" or (c_idx == 0 and wg_node is None and ch.get_child_count() > 0):
                                wg_node = ch
                                continue
                            comp = ch.get_component_iface()
                            if not comp:
                                continue
                            r = comp.get_extents(Atspi.CoordType.SCREEN)
                            if not (is_valid_coord(r.x) and is_valid_coord(r.y)):
                                continue
                            # Barra superior do GNOME
                            if r.width >= primary_w - 8 and 20 <= r.height <= 48 and abs(r.x - primary_x) <= 8:
                                top_bar_showing = bool(ch.get_state_set().contains(Atspi.StateType.SHOWING))
                                continue
                            # Faixa lateral ou inferior do Ubuntu Dock
                            if (
                                ch.get_state_set().contains(Atspi.StateType.SHOWING)
                                and (
                                    (40 <= r.width <= 130 and r.height >= 260)
                                    or (40 <= r.height <= 130 and r.width >= 260 and r.y >= 100)
                                )
                            ):
                                dock_rects.append({"x": int(r.x), "y": int(r.y), "w": int(r.width), "h": int(r.height)})
                                collect_dock_buttons(ch, dock_buttons_raw)
                                if dock_buttons_raw and dock_monitor is None:
                                    dock_monitor = find_monitor_for_point(r.x + r.width * 0.5, r.y + r.height * 0.5)

                        if wg_node is not None:
                            for wi in range(wg_node.get_child_count()):
                                wactor = wg_node.get_child_at_index(wi)
                                if not wactor:
                                    continue
                                wname_a = (wactor.get_name() or "").strip()
                                if wname_a not in ("Wayland window", "X11 window"):
                                    continue
                                st_a = wactor.get_state_set()
                                if not st_a.contains(Atspi.StateType.SHOWING):
                                    continue
                                comp_a = wactor.get_component_iface()
                                if not comp_a:
                                    continue
                                ra = comp_a.get_extents(Atspi.CoordType.SCREEN)
                                if not (is_valid_coord(ra.x) and is_valid_coord(ra.y)):
                                    continue
                                if ra.width >= 80 and ra.height >= 60:
                                    stage_windows_raw.append({
                                        "z": len(stage_windows_raw),
                                        "actorType": wname_a,
                                        "x": int(ra.x), "y": int(ra.y),
                                        "w": int(ra.width), "h": int(ra.height),
                                    })
            except Exception:
                pass
            continue

        # 3b) Ícones da Área de Trabalho (gjs / ding@rastersoft.com) — guarda referência para só percorrer se área estiver descoberta!
        if aname == "gjs":
            for j in range(app.get_child_count()):
                w = app.get_child_at_index(j)
                if not w:
                    continue
                try:
                    wname = (w.get_name() or "").strip()
                    if not wname.startswith("Desktop Icons"):
                        continue
                    comp = w.get_component_iface()
                    rect = comp.get_extents(Atspi.CoordType.SCREEN) if comp else None
                    if rect and rect.width >= 600 and rect.height >= 400:
                        ix, iy = 0, 0
                        try:
                            if w.get_child_count() > 0:
                                p0 = w.get_child_at_index(0)
                                c0 = p0.get_component_iface() if p0 else None
                                r0 = c0.get_extents(Atspi.CoordType.SCREEN) if c0 else None
                                if r0 and is_valid_coord(r0.x) and is_valid_coord(r0.y):
                                    ix, iy = int(r0.x), int(r0.y)
                        except Exception:
                            pass
                        desktop_icon_nodes.append({
                            "name": wname,
                            "w": int(rect.width), "h": int(rect.height),
                            "insetX": ix, "insetY": iy,
                            "node": w,
                        })
                except Exception:
                    continue
            continue

        # 3c) Aplicativos normais via AT-SPI2
        for j in range(app.get_child_count()):
            w = app.get_child_at_index(j)
            if not w:
                continue
            try:
                wname = (w.get_name() or "").strip()
                st = w.get_state_set()
                comp = w.get_component_iface()
                rect = comp.get_extents(Atspi.CoordType.SCREEN) if comp else None
                is_null_dot = ("null dot" in wname.lower() or "null-dot" in wname.lower() or aname.lower() in ("null dot", "null-dot"))
                if is_null_dot:
                    if rect and 80 <= rect.width <= 260 and 80 <= rect.height <= 260:
                        pet_rect = {"x": int(rect.x), "y": int(rect.y), "w": int(rect.width), "h": int(rect.height)}
                    continue

                if aname in SKIP_APPS or wname.startswith("Desktop Icons"):
                    continue

                is_active = bool(st.contains(Atspi.StateType.ACTIVE))
                is_showing = bool(st.contains(Atspi.StateType.SHOWING))

                if is_active:
                    out["activeApp"] = aname
                    out["activeTitle"] = wname[:200]
                    states = [s.value_nick for s in st.get_states()]
                    explicit_fs = "full-screen" in states or "fullscreen" in states
                    covers_primary = bool(
                        rect and rect.width >= primary_w - 2 and rect.height >= primary_h - 2 and not top_bar_showing
                    )
                    out["isFullscreen"] = bool(explicit_fs or covers_primary)

                if is_showing and rect and rect.width >= 240 and rect.height >= 140:
                    visible_windows.append({
                        "app": aname,
                        "title": wname[:200],
                        "active": is_active,
                        "x": int(rect.x), "y": int(rect.y),
                        "w": int(rect.width), "h": int(rect.height),
                        "node": w,
                    })
            except Exception:
                continue

    # Fallback seguro: se a janela focada era o próprio Null Dot ou foi ignorada, escolhe janela visível não-Null-Dot
    if not out["activeApp"] and visible_windows:
        def _win_prio(win):
            al = win["app"].lower()
            if any(k in al for k in ("chrome", "chromium", "firefox", "edge", "zen", "vivaldi")):
                p = 3
            elif any(k in al for k in ("code", "cursor", "ptyxis", "terminal", "wezterm", "alacritty", "kitty", "jetbrains")):
                p = 2
            else:
                p = 1
            return (1 if (preferred_app and al == preferred_app) else 0, p, 1 if win["title"] else 0, win["w"] * win["h"])

        best_win = max(visible_windows, key=_win_prio)
        out["activeApp"] = best_win["app"]
        out["activeTitle"] = best_win["title"][:200]
except Exception:
    pass

# Monta retângulos de exclusão (pet passado pelo caller + pet detectado via AT-SPI)
exclude_rects = []
for er in (exclude_rect_arg, pet_rect):
    if isinstance(er, dict) and er.get("w", 0) > 0 and er.get("h", 0) > 0:
        exclude_rects.append({
            "x": int(er["x"]) - 20,
            "y": int(er["y"]) - 20,
            "w": int(er["w"]) + 40,
            "h": int(er["h"]) + 40,
        })

def is_same_pet_window(r):
    for er in (exclude_rect_arg, pet_rect):
        if isinstance(er, dict) and er.get("w", 0) > 0 and er.get("h", 0) > 0:
            if (
                abs(r["w"] - int(er["w"])) <= 28
                and abs(r["h"] - int(er["h"])) <= 28
                and abs(r["x"] - int(er["x"])) <= 48
                and abs(r["y"] - int(er["y"])) <= 48
            ):
                return True
    return False

def overlaps_any(box, rects):
    bx1, by1, bx2, by2 = box["x"], box["y"], box["x"] + box["w"], box["y"] + box["h"]
    for r in rects:
        rx1, ry1, rx2, ry2 = r["x"], r["y"], r["x"] + r["w"], r["y"] + r["h"]
        if bx1 < rx2 and bx2 > rx1 and by1 < ry2 and by2 > ry1:
            return True
    return False

def inside_bounds(box, bounds):
    if not bounds:
        return True
    cx = box["x"] + box["w"] * 0.5
    cy = box["y"] + box["h"] * 0.5
    return (
        bounds["x"] <= cx <= bounds["x"] + bounds["w"]
        and bounds["y"] <= cy <= bounds["y"] + bounds["h"]
    )

# 4. Filtra Window group: remove o próprio pet e separa camadas de fundo Desktop Icons
desktop_backdrop_mon_used = set()
has_desktop_icons = len(desktop_icon_nodes) > 0
stage_app_windows = []

for sw in stage_windows_raw:
    if is_same_pet_window(sw):
        continue
    if sw["w"] < 180 or sw["h"] < 120:
        continue
    # Se Desktop Icons (gjs) está ativo, a primeira Wayland window full-monitor no fundo de cada monitor é o papel de parede de ícones
    is_desktop_backdrop = False
    if has_desktop_icons and sw["actorType"] == "Wayland window":
        for m_idx, m in enumerate(monitors):
            if m_idx in desktop_backdrop_mon_used:
                continue
            if (
                abs(sw["x"] - m["x"]) <= 4 and abs(sw["y"] - m["y"]) <= 4
                and abs(sw["w"] - m["w"]) <= 4 and abs(sw["h"] - m["h"]) <= 4
            ):
                desktop_backdrop_mon_used.add(m_idx)
                is_desktop_backdrop = True
                break
    if is_desktop_backdrop:
        continue
    stage_app_windows.append({
        "z": len(stage_app_windows),
        "actorType": sw["actorType"],
        "x": sw["x"], "y": sw["y"],
        "w": sw["w"], "h": sw["h"],
        "app": "",
        "title": "",
        "active": False,
    })

def is_point_occluded(px, py, min_z=0):
    for sw in stage_app_windows:
        if sw["z"] < min_z:
            continue
        if sw["x"] <= px <= sw["x"] + sw["w"] and sw["y"] <= py <= sw["y"] + sw["h"]:
            return True
    return False

# 5. Associa janelas AT-SPI2 às janelas globais do Window group e percorre árvores acessíveis internas
used_stage_idx = set()
for winfo in visible_windows:
    matched = None
    # Primeiro tenta casar por posição + tamanho exatos (XWayland ou janelas com pos global)
    if winfo["x"] > 0 or winfo["y"] > 0:
        for idx in range(len(stage_app_windows) - 1, -1, -1):
            if idx in used_stage_idx:
                continue
            sw = stage_app_windows[idx]
            if (
                abs(sw["x"] - winfo["x"]) <= 16 and abs(sw["y"] - winfo["y"]) <= 16
                and abs(sw["w"] - winfo["w"]) <= 24 and abs(sw["h"] - winfo["h"]) <= 24
            ):
                matched = (idx, sw)
                break
    # Em Wayland nativo, apps reportam (0,0): casa pelo tamanho (w, h) dando prioridade à janela mais acima no Z-order
    if matched is None:
        for idx in range(len(stage_app_windows) - 1, -1, -1):
            if idx in used_stage_idx:
                continue
            sw = stage_app_windows[idx]
            if abs(sw["w"] - winfo["w"]) <= 28 and abs(sw["h"] - winfo["h"]) <= 28:
                matched = (idx, sw)
                break
    if matched is not None:
        idx, sw = matched
        used_stage_idx.add(idx)
        sw["app"] = winfo["app"]
        sw["title"] = winfo["title"]
        sw["active"] = winfo["active"]
        ox = sw["x"] - winfo["x"]
        oy = sw["y"] - winfo["y"]
    else:
        sw = None
        ox, oy = 0, 0

    # Percorre elementos de texto/botões internos quando o app expõe árvore AT-SPI2
    if winfo["active"] or matched is not None:
        walk_atspi_text(
            winfo["node"], winfo["app"], 0, atspi_platforms, [180],
            ox, oy, winfo["w"], winfo["h"], sw
        )

# Filtra elementos AT-SPI2 internos que estejam cobertos por outra janela acima no Z-order
filtered_atspi = []
for p in atspi_platforms:
    pz = p.pop("_z", -1)
    if pz >= 0 and is_point_occluded(p["x"] + p["w"] * 0.5, p["y"] + p["h"] * 0.5, min_z=pz + 1):
        continue
    cand = clip_to_monitor(p)
    if cand and inside_bounds(cand, monitor_bounds_arg) and not overlaps_any(cand, exclude_rects):
        filtered_atspi.append(cand)
atspi_platforms = filtered_atspi

# 6. Bordas reais de janelas (window-top + window-side esquerda/direita) a partir do Window group global
for sw in stage_app_windows:
    mon = find_monitor_for_point(sw["x"] + sw["w"] * 0.5, sw["y"] + sw["h"] * 0.5)
    app_label = sw["app"] or out["activeApp"] or "Janela"
    title_label = (sw["title"][:44] if sw["title"] else app_label)

    # Topo de janela flutuante/dividida (abaixo da barra superior para caber o personagem em cima)
    if sw["y"] >= mon["y"] + 48 and sw["w"] >= 180:
        if not is_point_occluded(sw["x"] + sw["w"] * 0.5, sw["y"] + 6, min_z=sw["z"] + 1):
            cand_top = clip_to_monitor({
                "id": f"win_top_{len(window_platforms)}",
                "kind": "window-top",
                "x": sw["x"] + 16,
                "y": sw["y"],
                "w": max(120, sw["w"] - 32),
                "h": 20,
                "label": title_label,
                "appName": app_label,
                "confidence": 0.94 if sw["active"] else 0.84,
            })
            if cand_top and inside_bounds(cand_top, monitor_bounds_arg) and not overlaps_any(cand_top, exclude_rects):
                window_platforms.append(cand_top)

    # Bordas laterais esquerda e direita (escalada estilo Shimeji!)
    if sw["h"] >= 220:
        side_y = max(mon["y"] + 48, sw["y"] + 28)
        side_h = max(140, min(mon["y"] + mon["h"] - side_y - 90, sw["h"] - 56))
        if side_h >= 140:
            # Lateral esquerda (clipada dentro do monitor caso haja sombra CSD negativa)
            lx = max(mon["x"], min(mon["x"] + mon["w"] - 14, sw["x"]))
            in_dock_l = any(dr["x"] <= lx + 4 <= dr["x"] + dr["w"] and dr["y"] <= side_y + side_h * 0.5 <= dr["y"] + dr["h"] for dr in dock_rects)
            if not in_dock_l and not is_point_occluded(lx + 4, side_y + side_h * 0.5, min_z=sw["z"] + 1):
                cand_l = {
                    "id": f"win_side_l_{len(window_platforms)}",
                    "kind": "window-side",
                    "x": lx, "y": side_y, "w": 14, "h": side_h,
                    "label": app_label,
                    "appName": app_label,
                    "confidence": 0.86 if sw["active"] else 0.78,
                }
                if inside_bounds(cand_l, monitor_bounds_arg):
                    window_platforms.append(cand_l)
            # Lateral direita
            rx = max(mon["x"], min(mon["x"] + mon["w"] - 14, sw["x"] + sw["w"] - 14))
            in_dock_r = any(dr["x"] <= rx + 6 <= dr["x"] + dr["w"] and dr["y"] <= side_y + side_h * 0.5 <= dr["y"] + dr["h"] for dr in dock_rects)
            if not in_dock_r and not is_point_occluded(rx + 6, side_y + side_h * 0.5, min_z=sw["z"] + 1):
                cand_r = {
                    "id": f"win_side_r_{len(window_platforms)}",
                    "kind": "window-side",
                    "x": rx, "y": side_y, "w": 14, "h": side_h,
                    "label": app_label,
                    "appName": app_label,
                    "confidence": 0.86 if sw["active"] else 0.78,
                }
                if inside_bounds(cand_r, monitor_bounds_arg):
                    window_platforms.append(cand_r)

# Garante ao menos as bordas laterais reais do monitor atual se nenhuma janela gerou window-side nele
target_mons = []
if monitor_bounds_arg:
    target_mons = [find_monitor_for_point(
        monitor_bounds_arg["x"] + monitor_bounds_arg["w"] * 0.5,
        monitor_bounds_arg["y"] + monitor_bounds_arg["h"] * 0.5
    )]
else:
    target_mons = list(monitors)

for m in target_mons:
    has_side_in_m = any(
        p["kind"] == "window-side"
        and m["x"] <= p["x"] + p["w"] * 0.5 <= m["x"] + m["w"]
        and m["y"] <= p["y"] + p["h"] * 0.5 <= m["y"] + m["h"]
        for p in window_platforms
    )
    if not has_side_in_m:
        side_y = m["y"] + 56
        side_h = max(200, m["h"] - 150)
        app_lbl = out["activeApp"] or "Tela"
        for side_tag, sx in (("l", m["x"]), ("r", m["x"] + m["w"] - 14)):
            cand = {
                "id": f"mon_side_{side_tag}_{m['x']}",
                "kind": "window-side",
                "x": int(sx), "y": int(side_y), "w": 14, "h": int(side_h),
                "label": app_lbl,
                "appName": app_lbl,
                "confidence": 0.76,
            }
            if inside_bounds(cand, monitor_bounds_arg):
                window_platforms.append(cand)

# 7. Ícones reais do Ubuntu Dock (somente se visíveis e não cobertos por janela fullscreen)
if not out["isFullscreen"]:
    for idx, btn in enumerate(dock_buttons_raw):
        cx = btn["x"] + btn["w"] * 0.5
        cy = btn["y"] + btn["h"] * 0.5
        if is_point_occluded(cx, cy, min_z=0):
            continue
        cand = {
            "id": f"dock_{idx}",
            "kind": "word",
            "x": btn["x"], "y": btn["y"],
            "w": btn["w"], "h": btn["h"],
            "label": btn["label"],
            "appName": "Dock",
            "confidence": 0.88,
        }
        if inside_bounds(cand, monitor_bounds_arg) and not overlaps_any(cand, exclude_rects):
            dock_platforms.append(cand)

# 8. Ícones reais da Área de Trabalho (Desktop Icons) com mapeamento de monitor e checagem de oclusão
# Só percorre a árvore de ícones dos monitores que estão dentro do escopo e têm área descoberta!
assigned_mon_indices = set()
desktop_win_mon_map = {}

# Primeiro associa a janela Desktop Icons que tem recorte de dock/top-bar (inset > 0) ao monitor do Dock/primário
for dw_idx, dw in enumerate(desktop_icon_nodes):
    if dw["insetX"] > 0 or dw["insetY"] > 0:
        pref = dock_monitor or primary_mon
        for m_idx, m in enumerate(monitors):
            if m is pref and m_idx not in assigned_mon_indices:
                desktop_win_mon_map[dw_idx] = m
                assigned_mon_indices.add(m_idx)
                break

# Associa demais janelas Desktop Icons aos monitores restantes por dimensão
for dw_idx, dw in enumerate(desktop_icon_nodes):
    if dw_idx in desktop_win_mon_map:
        continue
    for m_idx, m in enumerate(monitors):
        if m_idx in assigned_mon_indices:
            continue
        if abs(m["w"] - dw["w"]) <= 16 and abs(m["h"] - dw["h"]) <= 16:
            desktop_win_mon_map[dw_idx] = m
            assigned_mon_indices.add(m_idx)
            break

def monitor_has_uncovered_desktop(mon, ix, iy):
    # Amostra 9 pontos na área útil do monitor; se algum estiver descoberto, vale percorrer os ícones!
    x0 = mon["x"] + ix + 40
    y0 = mon["y"] + iy + 40
    w_eff = max(80, mon["w"] - ix - 80)
    h_eff = max(80, mon["h"] - iy - 80)
    for fx in (0.12, 0.50, 0.88):
        for fy in (0.18, 0.50, 0.82):
            if not is_point_occluded(x0 + w_eff * fx, y0 + h_eff * fy, min_z=0):
                return True
    return False

for dw_idx, dw in enumerate(desktop_icon_nodes):
    mon = desktop_win_mon_map.get(dw_idx)
    if not mon:
        continue
    if monitor_bounds_arg:
        if not (
            mon["x"] < monitor_bounds_arg["x"] + monitor_bounds_arg["w"]
            and mon["x"] + mon["w"] > monitor_bounds_arg["x"]
            and mon["y"] < monitor_bounds_arg["y"] + monitor_bounds_arg["h"]
            and mon["y"] + mon["h"] > monitor_bounds_arg["y"]
        ):
            continue
    if not monitor_has_uncovered_desktop(mon, dw["insetX"], dw["insetY"]):
        continue
    _ix, _iy, icons = collect_desktop_icons(dw["node"])
    for ic_idx, ic in enumerate(icons):
        gx = mon["x"] + ic["x"]
        gy = mon["y"] + ic["y"]
        gw = ic["w"]
        gh = ic["h"]
        # Só inclui se o ícone estiver realmente visível (não coberto por janela acima!)
        if (
            is_point_occluded(gx + gw * 0.5, gy + gh * 0.5, min_z=0)
            or is_point_occluded(gx + gw * 0.5, gy + 6, min_z=0)
        ):
            continue
        cand = clip_to_monitor({
            "id": f"desk_icon_{dw_idx}_{ic_idx}",
            "kind": "word",
            "x": gx, "y": gy, "w": gw, "h": gh,
            "label": ic["label"],
            "appName": "Desktop",
            "confidence": 0.90,
        })
        if cand and inside_bounds(cand, monitor_bounds_arg) and not overlaps_any(cand, exclude_rects):
            desktop_icon_platforms.append(cand)

# 9. Fusão AT-SPI2 (apps + ícones visíveis da Área de Trabalho + Ubuntu Dock + bordas de janela)
def iou(a, b):
    ix1 = max(a["x"], b["x"])
    iy1 = max(a["y"], b["y"])
    ix2 = min(a["x"] + a["w"], b["x"] + b["w"])
    iy2 = min(a["y"] + a["h"], b["y"] + b["h"])
    if ix2 <= ix1 or iy2 <= iy1:
        return 0.0
    inter = float((ix2 - ix1) * (iy2 - iy1))
    union = float(a["w"] * a["h"] + b["w"] * b["h"] - inter)
    return inter / max(1.0, union)

merged = []
for group in (atspi_platforms, desktop_icon_platforms, dock_platforms, window_platforms):
    for p in group:
        if any(m["kind"] == p["kind"] and iou(m, p) > 0.60 for m in merged):
            continue
        merged.append(p)

merged = merged[:max_platforms]
merged.sort(key=lambda p: (p["y"], p["x"]))

# Hash estrutural leve (100% AT-SPI2, zero screenshot)
sig_str = json.dumps({
    "app": out["activeApp"],
    "title": out["activeTitle"],
    "fs": out["isFullscreen"],
    "wins": [(sw["x"], sw["y"], sw["w"], sw["h"]) for sw in stage_app_windows],
    "p": [(p["kind"], p["x"], p["y"], p["w"], p["h"]) for p in merged[:16]]
}, ensure_ascii=False)
screen_hash = hashlib.sha256(sig_str.encode("utf-8")).hexdigest()[:16]

if atspi_platforms:
    out["source"] = "atspi-apps+shell"
elif desktop_icon_platforms or dock_platforms or window_platforms:
    out["source"] = "atspi-shell"
else:
    out["source"] = "atspi-minimal"

out["platforms"] = merged
out["screenHash"] = screen_hash

print(json.dumps(out, ensure_ascii=False))
`;

function clampRect(r: ScreenRect | undefined): ScreenRect | undefined {
  if (!r) return undefined;
  if (!Number.isFinite(r.x) || !Number.isFinite(r.y) || !Number.isFinite(r.w) || !Number.isFinite(r.h)) {
    return undefined;
  }
  if (r.w <= 0 || r.h <= 0) return undefined;
  return {
    x: Math.round(r.x),
    y: Math.round(r.y),
    w: Math.round(r.w),
    h: Math.round(r.h)
  };
}

function sanitizePlatforms(raw: unknown): ScreenPlatform[] {
  if (!Array.isArray(raw)) return [];
  const validKinds = new Set(["word", "text-line", "window-top", "window-side"]);
  const cleaned: ScreenPlatform[] = [];

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i] as Record<string, unknown> | null;
    if (!item || typeof item !== "object") continue;
    const kind = typeof item.kind === "string" && validKinds.has(item.kind) ? item.kind : null;
    if (!kind) continue;

    const x = Number(item.x);
    const y = Number(item.y);
    const w = Number(item.w);
    const h = Number(item.h);
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) continue;

    const confRaw = Number(item.confidence);
    const confidence = Number.isFinite(confRaw) ? Math.max(0, Math.min(1, confRaw)) : 0.7;

    cleaned.push({
      id: typeof item.id === "string" && item.id ? item.id : `plat_${i}`,
      kind: kind as ScreenPlatform["kind"],
      x: Math.round(x),
      y: Math.round(y),
      w: Math.round(w),
      h: Math.round(h),
      label: typeof item.label === "string" && item.label.trim() ? item.label.trim().slice(0, 80) : undefined,
      appName: typeof item.appName === "string" && item.appName.trim() ? item.appName.trim().slice(0, 64) : undefined,
      confidence
    });
  }
  return cleaned;
}

function fallbackHash(activeApp: string, activeTitle: string): string {
  return crypto
    .createHash("sha256")
    .update(`${activeApp}|${activeTitle}`)
    .digest("hex")
    .slice(0, 16);
}

/**
 * Classifica a mídia atual em `music`, `calm-music`, `movie`, `video` ou `none`
 * usando sinais combinados de MPRIS (player, duração, título, artista, álbum, gênero, URL)
 * e contexto da janela ativa (streaming de filmes/séries, tela cheia, horário).
 */
export function classifyMedia(input: {
  mediaPlaying?: boolean;
  mediaPlayer?: string;
  mediaDurationSec?: number;
  mediaTitle?: string;
  mediaArtist?: string;
  mediaAlbum?: string;
  mediaGenre?: string;
  mediaUrl?: string;
  activeApp?: string;
  activeTitle?: string;
  isFullscreen?: boolean;
  hour?: number;
}): MediaKind {
  const player = (input.mediaPlayer ?? "").toLowerCase();
  const title = (input.mediaTitle ?? "").toLowerCase();
  const artist = (input.mediaArtist ?? "").toLowerCase();
  const album = (input.mediaAlbum ?? "").toLowerCase();
  const genre = (input.mediaGenre ?? "").toLowerCase();
  const url = (input.mediaUrl ?? "").toLowerCase();
  const app = (input.activeApp ?? "").toLowerCase();
  const winTitle = (input.activeTitle ?? "").toLowerCase();
  const dur = typeof input.mediaDurationSec === "number" && Number.isFinite(input.mediaDurationSec) ? input.mediaDurationSec : 0;
  const hour = typeof input.hour === "number" ? input.hour : new Date().getHours();

  const mediaHay = `${title} ${artist} ${album} ${genre} ${url}`;
  const winHay = `${app} ${winTitle} ${url}`;

  const isDedicatedMoviePlayer = /\b(vlc|mpv|celluloid|totem|smplayer|kodi|stremio|haruna|showtime|mplayer|dragon)\b/.test(
    `${player} ${app}`
  );
  const isDedicatedMusicPlayer =
    /\b(spotify|rhythmbox|audacious|clementine|strawberry|amberol|lollypop|elisa|gapless|tidal|deezer|soundcloud|apple music|youtube music)\b/.test(
      `${player} ${winTitle} ${url}`
    ) || url.includes("music.youtube.com");

  const isMovieStreaming =
    /\b(netflix|prime video|amazon prime|disney\+|disney plus|max\b|hbo|crunchyroll|globoplay|apple tv|paramount\+|star\+|plex|jellyfin|pluto tv|mercado play|mubi|telecine|viki|animefire|betteranime|redecanais|pobreflix)\b/.test(
      winHay
    ) ||
    /\b(s\d{1,2}e\d{1,2}|temporada|epis[oó]dio|ep\.?\s*\d+|filme\b|dublado|legendado|bluray|web-?dl|1080p|2160p)\b|\.(mkv|mp4|avi|mov)\b/.test(
      `${mediaHay} ${winTitle}`
    );

  // Mesmo se algum streaming web não expor MPRIS momentaneamente, fullscreen em Netflix/Prime/etc. conta como filme
  if (!input.mediaPlaying) {
    if (isMovieStreaming && input.isFullscreen) return "movie";
    return "none";
  }

  const isStrongCalmHint =
    /\b(lo-?fi|chill|ambient|sleep|dormir|sono|relax|medita|ora[cç][aã]o|rain|chuva|study beats|lullaby|ninar|deep focus|peaceful|sereno|soaking|fundo musical)\b/.test(
      `${mediaHay} ${winTitle}`
    );
  const isCalmHint =
    isStrongCalmHint ||
    /\b(piano|viol[aã]o|ac[uú]stic[ao]?|acoustic|instrumental|bossa|soft|cl[aá]ssic[ao]?|classical|smooth jazz|calm[ao]|paz|tranquil|adora[cç][aã]o|worship|ballad|harpa|cello|flauta)\b/.test(
      `${mediaHay} ${winTitle}`
    );
  const isHypeHint =
    /\b(rock|metal|funk|phonk|workout|gym|trap|hardstyle|edm|eletro|treino|pesado|remix|rap|hip[- ]hop|pagode|sertanejo|forr[oó]|pop|dance|party|festa|agita)\b/.test(
      mediaHay
    );
  const isMusicHint =
    isDedicatedMusicPlayer ||
    /\b(clipe|ao vivo|live session|official (video|audio|music)|lyrics|letra|feat\.?|ft\.?|cover|remix|single|[aá]lbum|m[uú]sica|can[cç][aã]o|louvor|som do reino|banda|ac[uú]stico|spotify|deezer|playlist|mix)\b/.test(
      `${mediaHay} ${winTitle}`
    ) ||
    Boolean(album && album.length >= 2);

  // 1) Filme / Série / Vídeo longo em player ou streaming
  if (isDedicatedMoviePlayer || isMovieStreaming) {
    return "movie";
  }
  if (input.isFullscreen && !isDedicatedMusicPlayer && !isMusicHint) {
    return "movie";
  }
  if (dur >= 1080 && !isMusicHint && !isCalmHint) {
    return "movie";
  }

  // 2) Música calma (ou música tarde da noite sem pegada agitada)
  if (isStrongCalmHint || (isCalmHint && !isHypeHint)) {
    return "calm-music";
  }
  if ((isMusicHint || (dur > 0 && dur <= 780)) && !isHypeHint && (hour >= 23 || hour < 5)) {
    return "calm-music";
  }

  // 3) Música normal (player de música, pista de música ou faixa típica < 15 min)
  if (isMusicHint || (dur > 0 && dur <= 900 && Boolean(artist))) {
    return "music";
  }

  // 4) Vídeo curto / stream (YouTube, Twitch, aula, vlog etc.)
  if (/\b(youtube|twitch|vimeo|kick)\b/.test(winHay) && dur > 0) {
    return dur >= 900 ? "movie" : "video";
  }

  return "music";
}

/**
 * Leitura ultra-leve (AT-SPI2 + DisplayConfig + MPRIS D-Bus) sem tirar screenshot.
 * Ideal para monitoramento contínuo de app ativo, fullscreen e música tocando.
 */
export async function getActiveScreenContext(options?: { force?: boolean }): Promise<ActiveWindowInfo> {
  const now = Date.now();
  if (!options?.force && cachedActive && now - cachedActive.capturedAt < ACTIVE_CACHE_TTL_MS) {
    return cachedActive;
  }
  if (inFlightActive) return inFlightActive;

  inFlightActive = (async () => {
    try {
      const { stdout } = await execFileAsync(
        "python3",
        ["-c", PY_ACTIVE_CONTEXT_SCRIPT, lastValidActive?.activeApp ?? ""],
        {
          timeout: 6_500,
          maxBuffer: 512 * 1024
        }
      );
      const parsed = JSON.parse(stdout.trim()) as Partial<ActiveWindowInfo> & {
        mediaAlbum?: string;
        mediaGenre?: string;
        mediaUrl?: string;
      };
      let activeApp = typeof parsed.activeApp === "string" ? parsed.activeApp.trim() : "";
      let activeTitle = typeof parsed.activeTitle === "string" ? parsed.activeTitle.trim() : "";
      const isNullDotSelf =
        activeTitle.toLowerCase().includes("null dot") ||
        activeApp.toLowerCase() === "null dot" ||
        activeApp.toLowerCase() === "null-dot";

      if (activeApp && !isNullDotSelf) {
        lastValidActive = { activeApp, activeTitle };
      } else if (lastValidActive) {
        activeApp = lastValidActive.activeApp;
        activeTitle = lastValidActive.activeTitle;
      } else if (isNullDotSelf) {
        activeApp = "";
        activeTitle = "";
      }

      const mediaPlaying = Boolean(parsed.mediaPlaying);
      const mediaPlayer = typeof parsed.mediaPlayer === "string" && parsed.mediaPlayer ? parsed.mediaPlayer : undefined;
      const mediaDurationSec =
        typeof parsed.mediaDurationSec === "number" && Number.isFinite(parsed.mediaDurationSec)
          ? parsed.mediaDurationSec
          : undefined;
      const mediaTitle = typeof parsed.mediaTitle === "string" && parsed.mediaTitle ? parsed.mediaTitle : undefined;
      const mediaArtist = typeof parsed.mediaArtist === "string" && parsed.mediaArtist ? parsed.mediaArtist : undefined;
      const mediaKind = classifyMedia({
        mediaPlaying,
        mediaPlayer,
        mediaDurationSec,
        mediaTitle,
        mediaArtist,
        mediaAlbum: typeof parsed.mediaAlbum === "string" ? parsed.mediaAlbum : undefined,
        mediaGenre: typeof parsed.mediaGenre === "string" ? parsed.mediaGenre : undefined,
        mediaUrl: typeof parsed.mediaUrl === "string" ? parsed.mediaUrl : undefined,
        activeApp,
        activeTitle,
        isFullscreen: Boolean(parsed.isFullscreen)
      });

      const info: ActiveWindowInfo = {
        capturedAt: typeof parsed.capturedAt === "number" ? parsed.capturedAt : Date.now(),
        activeApp,
        activeTitle,
        isFullscreen: Boolean(parsed.isFullscreen),
        mediaPlaying,
        mediaKind,
        mediaPlayer,
        mediaDurationSec,
        mediaTitle,
        mediaArtist,
        monitors: Array.isArray(parsed.monitors) ? (parsed.monitors as MonitorBounds[]) : [],
        petWindowRect: clampRect(parsed.petWindowRect)
      };
      cachedActive = info;
      return info;
    } catch {
      const fallback: ActiveWindowInfo = cachedActive ?? {
        capturedAt: Date.now(),
        activeApp: "",
        activeTitle: "",
        isFullscreen: false,
        mediaPlaying: false,
        monitors: []
      };
      return fallback;
    } finally {
      inFlightActive = null;
    }
  })();

  return inFlightActive;
}

/**
 * Análise real sob demanda das plataformas escaláveis da tela 100% via AT-SPI2
 * (GNOME Shell Window group, Ubuntu Dock, Desktop Icons visíveis, bordas de janelas
 * e elementos acessíveis de apps). Zero screenshots / zero XDG Portal Screenshot.
 */
export async function senseScreen(options: SenseScreenOptions = {}): Promise<ScreenContextSnapshot> {
  const now = Date.now();
  const force = Boolean(options.force);
  const monitorBounds = clampRect(options.monitorBounds);
  const cacheKey = monitorBounds
    ? `${monitorBounds.x},${monitorBounds.y},${monitorBounds.w},${monitorBounds.h}`
    : "all";

  // Cache normal quando não é forçado e consulta o mesmo monitor
  if (
    !force &&
    cachedSnapshot &&
    cachedSnapshotKey === cacheKey &&
    now - cachedSnapshot.capturedAt < SENSE_CACHE_TTL_MS
  ) {
    return cachedSnapshot;
  }

  if (inFlightSense) return inFlightSense;

  const payload = {
    maxPlatforms: Math.max(8, Math.min(120, options.maxPlatforms ?? 64)),
    excludeRect: clampRect(options.excludeRect),
    monitorBounds,
    preferredApp: lastValidActive?.activeApp ?? ""
  };

  inFlightSense = (async () => {
    try {
      const { stdout } = await execFileAsync("python3", ["-c", PY_SENSE_SCREEN_SCRIPT, JSON.stringify(payload)], {
        timeout: 8_000,
        maxBuffer: 2 * 1024 * 1024
      });
      const parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;

      let activeApp = typeof parsed.activeApp === "string" ? parsed.activeApp.trim() : "";
      let activeTitle = typeof parsed.activeTitle === "string" ? parsed.activeTitle.trim() : "";
      const isNullDotSelf =
        activeTitle.toLowerCase().includes("null dot") ||
        activeApp.toLowerCase() === "null dot" ||
        activeApp.toLowerCase() === "null-dot";

      if (activeApp && !isNullDotSelf) {
        lastValidActive = { activeApp, activeTitle };
      } else if (lastValidActive) {
        activeApp = lastValidActive.activeApp;
        activeTitle = lastValidActive.activeTitle;
      } else if (isNullDotSelf) {
        activeApp = "";
        activeTitle = "";
      }
      const mediaPlaying = Boolean(parsed.mediaPlaying);
      const mediaPlayer = typeof parsed.mediaPlayer === "string" && parsed.mediaPlayer ? parsed.mediaPlayer : undefined;
      const mediaDurationSec =
        typeof parsed.mediaDurationSec === "number" && Number.isFinite(parsed.mediaDurationSec)
          ? parsed.mediaDurationSec
          : undefined;
      const mediaTitle = typeof parsed.mediaTitle === "string" && parsed.mediaTitle ? parsed.mediaTitle : undefined;
      const mediaArtist = typeof parsed.mediaArtist === "string" && parsed.mediaArtist ? parsed.mediaArtist : undefined;
      const mediaKind = classifyMedia({
        mediaPlaying,
        mediaPlayer,
        mediaDurationSec,
        mediaTitle,
        mediaArtist,
        mediaAlbum: typeof parsed.mediaAlbum === "string" ? parsed.mediaAlbum : undefined,
        mediaGenre: typeof parsed.mediaGenre === "string" ? parsed.mediaGenre : undefined,
        mediaUrl: typeof parsed.mediaUrl === "string" ? parsed.mediaUrl : undefined,
        activeApp,
        activeTitle,
        isFullscreen: Boolean(parsed.isFullscreen)
      });

      const snap: ScreenContextSnapshot = {
        capturedAt: typeof parsed.capturedAt === "number" ? parsed.capturedAt : Date.now(),
        activeApp,
        activeTitle,
        isFullscreen: Boolean(parsed.isFullscreen),
        platforms: sanitizePlatforms(parsed.platforms),
        screenHash:
          typeof parsed.screenHash === "string" && parsed.screenHash
            ? parsed.screenHash
            : fallbackHash(activeApp, activeTitle),
        source: typeof parsed.source === "string" && parsed.source ? parsed.source : "atspi",
        mediaPlaying,
        mediaKind,
        mediaPlayer,
        mediaDurationSec,
        mediaTitle,
        mediaArtist
      };

      cachedSnapshot = snap;
      cachedSnapshotKey = cacheKey;
      // Mantém também o cache leve de contexto ativo sincronizado
      cachedActive = {
        capturedAt: snap.capturedAt,
        activeApp: snap.activeApp,
        activeTitle: snap.activeTitle,
        isFullscreen: snap.isFullscreen,
        mediaPlaying: Boolean(snap.mediaPlaying),
        mediaKind: snap.mediaKind,
        mediaPlayer: snap.mediaPlayer,
        mediaDurationSec: snap.mediaDurationSec,
        mediaTitle: snap.mediaTitle,
        mediaArtist: snap.mediaArtist,
        monitors: cachedActive?.monitors ?? [],
        petWindowRect: cachedActive?.petWindowRect
      };
      return snap;
    } catch {
      // Degradação graciosa via AT-SPI2 leve
      const active = await getActiveScreenContext({ force: false });
      const fallback: ScreenContextSnapshot = {
        capturedAt: Date.now(),
        activeApp: active.activeApp,
        activeTitle: active.activeTitle,
        isFullscreen: active.isFullscreen,
        platforms: [],
        screenHash: fallbackHash(active.activeApp, active.activeTitle),
        source: "fallback",
        mediaPlaying: active.mediaPlaying,
        mediaKind: active.mediaKind,
        mediaPlayer: active.mediaPlayer,
        mediaDurationSec: active.mediaDurationSec,
        mediaTitle: active.mediaTitle,
        mediaArtist: active.mediaArtist
      };
      cachedSnapshot = fallback;
      return fallback;
    } finally {
      inFlightSense = null;
    }
  })();

  return inFlightSense;
}

/**
 * Retorna o último snapshot em cache sem disparar captura nem I/O.
 */
export function getLastScreenSnapshot(): ScreenContextSnapshot | null {
  return cachedSnapshot;
}

/**
 * Limpa caches em memória (útil para testes ou após troca de configuração de monitores).
 */
export function resetScreenSenseCache(): void {
  cachedActive = null;
  lastValidActive = null;
  cachedSnapshot = null;
  cachedSnapshotKey = "";
}
