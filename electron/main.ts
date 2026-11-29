import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  screen,
  shell,
  Tray,
  type MenuItemConstructorOptions
} from "electron";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getYdotoolSocketPath } from "../server/agent/ydotool.js";
import { SERVER_PORT, startDotServer, type StartedServer } from "../server/index.js";
import { getConfig, saveConfig, type ModelConfig, type PetActivity } from "../server/db.js";
import { eventBus, type AgentEvent, type PetRoutineAction } from "../server/events.js";
import { getPetIdentity } from "../server/pet/taskhubBridge.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "../..");
const DIST_DIR = path.join(PROJECT_ROOT, "dist");
const ICON_PATH = fs.existsSync(path.join(PROJECT_ROOT, "assets", "vnz-icon.png"))
  ? path.join(PROJECT_ROOT, "assets", "vnz-icon.png")
  : path.join(PROJECT_ROOT, "assets", "icon.png");
const PRELOAD_PATH = path.join(PROJECT_ROOT, "electron", "preload.cjs");

const PET_WIN_W = 148;
const PET_WIN_H = 148;
const MOUSE_NUDGE_COOLDOWN_MS = 12_000;
const MOUSE_NUDGE_MAX_DELTA = 75;
const MOUSE_CARRY_MAX_DURATION_MS = 4_800;
const MOUSE_CARRY_STEP_MIN_INTERVAL_MS = 26;
const MOUSE_CARRY_STEP_MAX_DELTA = 26;
const MOUSE_CARRY_ESCAPE_THRESHOLD_PX = 6;
const VALID_ACTIVITIES: ReadonlySet<string> = new Set(["walk", "pc", "devotional", "prayer", "bed", "study"]);

let serverHandle: StartedServer | null = null;
let petWindow: BrowserWindow | null = null;
let panelWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let cursorTimer: NodeJS.Timeout | null = null;
let mouseRescanTimer: NodeJS.Timeout | null = null;
let mutterIdleTimer: NodeJS.Timeout | null = null;
let mutterIdleMs: number | null = null;
let mutterIdleFetchedAt = 0;
let mutterIdleInFlight = false;
let lastEmittedIdleSec = -1;
const inputStreams = new Map<string, fs.ReadStream>();
let isQuitting = false;
let lastMouseNudgeAt = 0;
let lastInputShapeKey = "";
let shapeHelperProc: ChildProcess | null = null;
let shapeHelperBackoffUntil = 0;
let shapeFallbackInFlight = false;
let routineActionSeq = 0;
let onBusEvent: ((evt: AgentEvent) => void) | null = null;

// Controle de "roubo/fuga" do mouse: separa input físico real do usuário do virtual ydotoold
let mouseCarryActive = false;
let mouseCarryStartedAt = 0;
let lastCarryStepAt = 0;
let carryUserMoveAccum = 0;
let ydotoolInFlight = false;
let lastYdotoolMoveAt = 0;

// Posição global estimada do cursor (combina X11 absoluto + mouses físicos /dev/input/mouse* no Wayland)
let trackedCursor = { x: 0, y: 0 };
let lastX11Cursor = { x: -1, y: -1 };
let lastCursorMoveAt = 0;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

function getBaseUrl(): string {
  return process.env.NULL_DOT_DEV_URL || `http://127.0.0.1:${SERVER_PORT}`;
}

function getDisplaysPayload() {
  const primaryId = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d) => ({
    id: d.id,
    x: d.workArea.x,
    y: d.workArea.y,
    width: d.workArea.width,
    height: d.workArea.height,
    primary: d.id === primaryId
  }));
}

function clampToDesktop(x: number, y: number): { x: number; y: number } {
  const displays = screen.getAllDisplays();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const d of displays) {
    minX = Math.min(minX, d.bounds.x);
    minY = Math.min(minY, d.bounds.y);
    maxX = Math.max(maxX, d.bounds.x + d.bounds.width);
    maxY = Math.max(maxY, d.bounds.y + d.bounds.height);
  }
  return {
    x: Math.max(minX, Math.min(maxX, x)),
    y: Math.max(minY, Math.min(maxY, y))
  };
}

function triggerMouseEscape(reason: string): void {
  if (!mouseCarryActive) return;
  mouseCarryActive = false;
  carryUserMoveAccum = 0;
  if (petWindow && !petWindow.isDestroyed()) {
    petWindow.webContents.send("null-dot:mouse-escaped", { reason, at: Date.now() });
  }
}

function recordPhysicalMouseInput(dx: number, dy: number, buttons: number): void {
  if (dx !== 0 || dy !== 0) {
    // Ganho leve 1.25x para acompanhar melhor a aceleração do libinput no GNOME Wayland
    trackedCursor = clampToDesktop(trackedCursor.x + dx * 1.25, trackedCursor.y + dy * 1.25);
    lastCursorMoveAt = Date.now();
    if (mouseCarryActive) {
      carryUserMoveAccum += Math.hypot(dx, dy);
      if (carryUserMoveAccum >= MOUSE_CARRY_ESCAPE_THRESHOLD_PX) {
        triggerMouseEscape("user-move");
      }
    }
  }
  if (buttons !== 0 && mouseCarryActive) {
    lastCursorMoveAt = Date.now();
    triggerMouseEscape("user-click");
  }
}

function listPhysicalMouseDevicePaths(): string[] {
  const found: string[] = [];
  try {
    const procText = fs.readFileSync("/proc/bus/input/devices", "utf-8");
    for (const block of procText.split("\n\n")) {
      if (!block.trim()) continue;
      // Exclui o dispositivo virtual do ydotoold para que o movimento do próprio Dot nunca cause falso escape
      if (/ydotoold/i.test(block)) continue;
      const m = block.match(/H:\s*Handlers=.*\b(mouse\d+)\b/);
      if (m) found.push(`/dev/input/${m[1]}`);
    }
  } catch {
    // ignora
  }
  return found;
}

function attachPs2MouseStream(devPath: string): boolean {
  if (inputStreams.has(devPath) || !fs.existsSync(devPath)) return false;
  try {
    fs.accessSync(devPath, fs.constants.R_OK);
    const stream = fs.createReadStream(devPath, { highWaterMark: 3 * 32 });
    let pending: Buffer = Buffer.alloc(0);
    // Protocolo PS/2 padrão (3 bytes): [flags (bit 3 sempre 1, bits 0..2 botões), dx int8, -dy int8]
    stream.on("data", (chunk: Buffer | string) => {
      const buf: Buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      pending = pending.length > 0 ? Buffer.concat([pending, buf]) : buf;
      let dx = 0;
      let dy = 0;
      let buttons = 0;
      let offset = 0;
      while (offset + 3 <= pending.length) {
        const flags = pending[offset];
        if ((flags & 0x08) === 0) {
          // Ressincroniza stream PS/2 se algum byte ficar desalinhado
          offset += 1;
          continue;
        }
        buttons |= flags & 0x07;
        if ((flags & 0xc0) === 0) {
          dx += pending.readInt8(offset + 1);
          dy -= pending.readInt8(offset + 2);
        }
        offset += 3;
      }
      pending = offset < pending.length ? pending.subarray(offset) : Buffer.alloc(0);
      if (dx !== 0 || dy !== 0 || buttons !== 0) {
        recordPhysicalMouseInput(dx, dy, buttons);
      }
    });
    const cleanup = () => {
      if (inputStreams.get(devPath) === stream) {
        inputStreams.delete(devPath);
      }
    };
    stream.on("error", cleanup);
    stream.on("close", cleanup);
    inputStreams.set(devPath, stream);
    return true;
  } catch {
    return false;
  }
}

/**
 * Escuta individualmente todos os `/dev/input/mouse*` FÍSICOS (touchpad + mouses USB/Bluetooth,
 * com re-scan periódico para hotplug), ignorando o dispositivo virtual `ydotoold` (`mouseN`).
 * Assim, 100% dos eventos capturados são movimento real do usuário — permitindo que o Dot
 * corra carregando o cursor sem auto-cancelar, mas soltando instantaneamente quando o usuário mexer.
 */
function startMouseDeltaWatcher(): void {
  const syncPhysicalMice = (): number => {
    const paths = listPhysicalMouseDevicePaths();
    for (const devPath of paths) {
      attachPs2MouseStream(devPath);
    }
    return inputStreams.size;
  };

  if (syncPhysicalMice() > 0) {
    mouseRescanTimer = setInterval(() => {
      if (!isQuitting) syncPhysicalMice();
    }, 8000);
    return;
  }

  // Fallback 1: varre /proc/bus/input/devices atrás de handlers event* que emitam EV_REL (ignorando ydotoold)
  const candidates = new Set<string>();
  try {
    const procText = fs.readFileSync("/proc/bus/input/devices", "utf-8");
    for (const block of procText.split("\n\n")) {
      if (!/B:\s*REL=/i.test(block)) continue;
      if (/ydotoold/i.test(block)) continue;
      const m = block.match(/H:\s*Handlers=.*\b(event\d+)\b/);
      if (m) candidates.add(`/dev/input/${m[1]}`);
    }
  } catch {
    // ignora
  }

  for (const devPath of candidates) {
    try {
      const stream = fs.createReadStream(devPath, { highWaterMark: 24 * 16 });
      let pending: Buffer = Buffer.alloc(0);
      stream.on("data", (chunk: Buffer | string) => {
        const buf: Buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        pending = pending.length > 0 ? Buffer.concat([pending, buf]) : buf;
        let dx = 0;
        let dy = 0;
        let offset = 0;
        while (offset + 24 <= pending.length) {
          const evType = pending.readUInt16LE(offset + 16);
          const evCode = pending.readUInt16LE(offset + 18);
          const evVal = pending.readInt32LE(offset + 20);
          if (evType === 2) {
            if (evCode === 0) dx += evVal;
            else if (evCode === 1) dy += evVal;
          }
          offset += 24;
        }
        pending = offset < pending.length ? pending.subarray(offset) : Buffer.alloc(0);
        if (dx !== 0 || dy !== 0) {
          recordPhysicalMouseInput(dx / 1.25, dy / 1.25, 0);
        }
      });
      stream.on("error", () => {
        inputStreams.delete(devPath);
      });
      inputStreams.set(devPath, stream);
    } catch {
      // ignora
    }
  }

  // Fallback 2: /dev/input/mice somente se nenhum dispositivo físico individual foi acessível
  if (inputStreams.size === 0) {
    attachPs2MouseStream("/dev/input/mice");
  }
}

function isPetActivity(value: unknown): value is PetActivity {
  return typeof value === "string" && VALID_ACTIVITIES.has(value);
}

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  let userName = "vnzinxz";
  try {
    const identity = getPetIdentity();
    if (identity.userName?.trim()) {
      userName = identity.userName.trim();
    }
  } catch {
    // fallback seguro
  }
  if (hour >= 5 && hour <= 11) return `Bom dia, ${userName}!`;
  if (hour >= 12 && hour <= 17) return `Boa tarde, ${userName}!`;
  return `Boa noite, ${userName}!`;
}

const X11_SKIP_TASKBAR_SCRIPT = `
import ctypes, sys

wid = int(sys.argv[1], 0)
x11 = ctypes.CDLL("libX11.so.6")
x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
x11.XOpenDisplay.restype = ctypes.c_void_p
x11.XDefaultRootWindow.argtypes = [ctypes.c_void_p]
x11.XDefaultRootWindow.restype = ctypes.c_ulong
x11.XInternAtom.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]
x11.XInternAtom.restype = ctypes.c_ulong
x11.XSendEvent.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int, ctypes.c_long, ctypes.c_void_p]
x11.XSendEvent.restype = ctypes.c_int
x11.XFlush.argtypes = [ctypes.c_void_p]
x11.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]
x11.XCloseDisplay.argtypes = [ctypes.c_void_p]

class XClientMessageData(ctypes.Union):
    _fields_ = [("b", ctypes.c_char * 20), ("s", ctypes.c_short * 10), ("l", ctypes.c_long * 5)]

class XClientMessageEvent(ctypes.Structure):
    _fields_ = [
        ("type", ctypes.c_int),
        ("serial", ctypes.c_ulong),
        ("send_event", ctypes.c_int),
        ("display", ctypes.c_void_p),
        ("window", ctypes.c_ulong),
        ("message_type", ctypes.c_ulong),
        ("format", ctypes.c_int),
        ("data", XClientMessageData),
    ]

class XEvent(ctypes.Union):
    _fields_ = [("xclient", XClientMessageEvent), ("pad", ctypes.c_long * 24)]

dpy = x11.XOpenDisplay(None)
if not dpy:
    sys.exit(1)
try:
    root = x11.XDefaultRootWindow(dpy)
    wm_state = x11.XInternAtom(dpy, b"_NET_WM_STATE", 0)
    skip_taskbar = x11.XInternAtom(dpy, b"_NET_WM_STATE_SKIP_TASKBAR", 0)
    skip_pager = x11.XInternAtom(dpy, b"_NET_WM_STATE_SKIP_PAGER", 0)
    ev = XEvent()
    ev.xclient.type = 33
    ev.xclient.serial = 0
    ev.xclient.send_event = 1
    ev.xclient.display = dpy
    ev.xclient.window = wid
    ev.xclient.message_type = wm_state
    ev.xclient.format = 32
    ev.xclient.data.l[0] = 1
    ev.xclient.data.l[1] = skip_taskbar
    ev.xclient.data.l[2] = skip_pager
    ev.xclient.data.l[3] = 1
    ev.xclient.data.l[4] = 0
    mask = (1 << 20) | (1 << 19)
    x11.XSendEvent(dpy, root, 0, mask, ctypes.byref(ev))
    x11.XFlush(dpy)
    x11.XSync(dpy, 0)
finally:
    x11.XCloseDisplay(dpy)
`;

const X11_SHAPE_DAEMON_SCRIPT = `
import ctypes, json, sys

x11 = ctypes.CDLL("libX11.so.6")
xext = ctypes.CDLL("libXext.so.6")

x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
x11.XOpenDisplay.restype = ctypes.c_void_p
x11.XFlush.argtypes = [ctypes.c_void_p]
x11.XCloseDisplay.argtypes = [ctypes.c_void_p]

ERROR_HANDLER_TYPE = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p)
x11.XSetErrorHandler.argtypes = [ERROR_HANDLER_TYPE]
x11.XSetErrorHandler.restype = ctypes.c_void_p

def _ignore_x_err(_dpy, _err):
    return 0

_err_cb = ERROR_HANDLER_TYPE(_ignore_x_err)
x11.XSetErrorHandler(_err_cb)

class XRectangle(ctypes.Structure):
    _fields_ = [
        ("x", ctypes.c_short),
        ("y", ctypes.c_short),
        ("width", ctypes.c_ushort),
        ("height", ctypes.c_ushort),
    ]

xext.XShapeCombineRectangles.argtypes = [
    ctypes.c_void_p,
    ctypes.c_ulong,
    ctypes.c_int,
    ctypes.c_int,
    ctypes.c_int,
    ctypes.POINTER(XRectangle),
    ctypes.c_int,
    ctypes.c_int,
    ctypes.c_int,
]

dpy = x11.XOpenDisplay(None)
if not dpy:
    sys.exit(1)

try:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
            wid = int(msg["wid"])
            rects_in = msg.get("rects") or []
            if not rects_in:
                continue
            arr = (XRectangle * len(rects_in))()
            for i, r in enumerate(rects_in):
                arr[i].x = int(r["x"])
                arr[i].y = int(r["y"])
                arr[i].width = max(1, int(r["w"]))
                arr[i].height = max(1, int(r["h"]))
            # ShapeInput = 2, ShapeSet = 0, Unsorted = 0
            xext.XShapeCombineRectangles(dpy, wid, 2, 0, 0, arr, len(rects_in), 0, 0)
            x11.XFlush(dpy)
        except Exception:
            continue
finally:
    x11.XCloseDisplay(dpy)
`;

const X11_SET_INPUT_SHAPE_SCRIPT = `
import ctypes, json, sys

wid = int(sys.argv[1], 0)
rects_in = json.loads(sys.argv[2])
if not rects_in:
    sys.exit(0)

x11 = ctypes.CDLL("libX11.so.6")
xext = ctypes.CDLL("libXext.so.6")

x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
x11.XOpenDisplay.restype = ctypes.c_void_p
x11.XFlush.argtypes = [ctypes.c_void_p]
x11.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]
x11.XCloseDisplay.argtypes = [ctypes.c_void_p]

class XRectangle(ctypes.Structure):
    _fields_ = [
        ("x", ctypes.c_short),
        ("y", ctypes.c_short),
        ("width", ctypes.c_ushort),
        ("height", ctypes.c_ushort),
    ]

xext.XShapeCombineRectangles.argtypes = [
    ctypes.c_void_p,
    ctypes.c_ulong,
    ctypes.c_int,
    ctypes.c_int,
    ctypes.c_int,
    ctypes.POINTER(XRectangle),
    ctypes.c_int,
    ctypes.c_int,
    ctypes.c_int,
]

dpy = x11.XOpenDisplay(None)
if not dpy:
    sys.exit(1)
try:
    arr = (XRectangle * len(rects_in))()
    for i, r in enumerate(rects_in):
        arr[i].x = int(r["x"])
        arr[i].y = int(r["y"])
        arr[i].width = max(1, int(r["w"]))
        arr[i].height = max(1, int(r["h"]))
    # ShapeInput = 2, ShapeSet = 0, Unsorted = 0
    xext.XShapeCombineRectangles(dpy, wid, 2, 0, 0, arr, len(rects_in), 0, 0)
    x11.XFlush(dpy)
    x11.XSync(dpy, 0)
finally:
    x11.XCloseDisplay(dpy)
`;

function ensureShapeHelper(): ChildProcess | null {
  if (isQuitting || process.platform !== "linux") return null;
  if (
    shapeHelperProc &&
    !shapeHelperProc.killed &&
    shapeHelperProc.exitCode === null &&
    shapeHelperProc.stdin &&
    shapeHelperProc.stdin.writable
  ) {
    return shapeHelperProc;
  }
  if (Date.now() < shapeHelperBackoffUntil) return null;

  try {
    const proc = spawn("/usr/bin/python3", ["-u", "-c", X11_SHAPE_DAEMON_SCRIPT], {
      stdio: ["pipe", "ignore", "ignore"],
      env: { ...process.env, DISPLAY: process.env.DISPLAY || ":0" }
    });
    proc.stdin?.on("error", () => {
      // ignora EPIPE se o helper reiniciar
    });
    const onDown = () => {
      if (shapeHelperProc === proc) {
        shapeHelperProc = null;
        lastInputShapeKey = "";
        shapeHelperBackoffUntil = Date.now() + 1500;
      }
    };
    proc.on("error", onDown);
    proc.on("exit", onDown);
    shapeHelperProc = proc;
    return proc;
  } catch {
    shapeHelperBackoffUntil = Date.now() + 3000;
    return null;
  }
}

function stopShapeHelper(): void {
  const proc = shapeHelperProc;
  shapeHelperProc = null;
  if (!proc) return;
  try {
    proc.stdin?.end();
  } catch {
    // ignora
  }
  try {
    proc.kill("SIGTERM");
  } catch {
    // ignora
  }
}

function applyX11InputShape(
  win: BrowserWindow,
  rects: Array<{ x: number; y: number; w: number; h: number }>
): void {
  if (process.platform !== "linux" || win.isDestroyed() || rects.length === 0) return;
  try {
    const handle = win.getNativeWindowHandle();
    if (handle.length < 4) return;
    const xid = handle.readUInt32LE(0);
    if (!xid) return;
    const normalized = rects.map((r) => ({
      x: Math.max(0, Math.min(PET_WIN_W - 1, Math.round(r.x))),
      y: Math.max(0, Math.min(PET_WIN_H - 1, Math.round(r.y))),
      w: Math.max(1, Math.min(PET_WIN_W, Math.round(r.w))),
      h: Math.max(1, Math.min(PET_WIN_H, Math.round(r.h)))
    }));
    const key = `${xid}:${JSON.stringify(normalized)}`;
    if (key === lastInputShapeKey) return;
    lastInputShapeKey = key;

    // Caminho rápido (<1ms): processo helper python3 persistente lendo NDJSON via stdin
    const helper = ensureShapeHelper();
    if (helper?.stdin?.writable) {
      helper.stdin.write(`${JSON.stringify({ wid: xid, rects: normalized })}\n`);
      return;
    }

    // Fallback seguro sem acúmulo de processos caso o helper persistente esteja reiniciando
    if (shapeFallbackInFlight) return;
    shapeFallbackInFlight = true;
    execFile(
      "/usr/bin/python3",
      ["-c", X11_SET_INPUT_SHAPE_SCRIPT, `0x${xid.toString(16)}`, JSON.stringify(normalized)],
      {
        timeout: 1500,
        env: { ...process.env, DISPLAY: process.env.DISPLAY || ":0" }
      },
      () => {
        shapeFallbackInFlight = false;
      }
    );
  } catch {
    // fallback silencioso
  }
}

const skipTaskbarTimers = new WeakMap<BrowserWindow, NodeJS.Timeout[]>();

function sendX11SkipTaskbar(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  try {
    const handle = win.getNativeWindowHandle();
    if (handle.length < 4) return;
    const xid = handle.readUInt32LE(0);
    if (!xid) return;
    execFile(
      "/usr/bin/python3",
      ["-c", X11_SKIP_TASKBAR_SCRIPT, `0x${xid.toString(16)}`],
      {
        timeout: 1500,
        env: { ...process.env, DISPLAY: process.env.DISPLAY || ":0" }
      },
      () => {
        // fallback silencioso caso X11/python3 não responda
      }
    );
  } catch {
    // fallback silencioso
  }
}

/**
 * Reaplica skipTaskbar e envia EWMH ClientMessage (_NET_WM_STATE_ADD para
 * _NET_WM_STATE_SKIP_TASKBAR + _NET_WM_STATE_SKIP_PAGER) na root window X11,
 * pois no GNOME/XWayland setAlwaysOnTop/setVisibleOnAllWorkspaces descartam
 * o átomo e win.setSkipTaskbar(true) sozinho não é reaplicado pelo Mutter.
 */
function ensureSkipTaskbar(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return;
  win.setSkipTaskbar(true);

  if (process.platform !== "linux") return;

  const prev = skipTaskbarTimers.get(win);
  if (prev) {
    for (const t of prev) clearTimeout(t);
  }

  const timers: NodeJS.Timeout[] = [120, 600].map((delayMs) =>
    setTimeout(() => {
      if (!win || win.isDestroyed() || !win.isVisible()) return;
      win.setSkipTaskbar(true);
      sendX11SkipTaskbar(win);
    }, delayMs)
  );
  skipTaskbarTimers.set(win, timers);
}

function startUserIdleWatcher(): void {
  if (process.platform !== "linux") return;
  const pollMutterIdle = () => {
    if (isQuitting || mutterIdleInFlight) return;
    mutterIdleInFlight = true;
    execFile(
      "/usr/bin/gdbus",
      [
        "call",
        "--session",
        "--dest",
        "org.gnome.Mutter.IdleMonitor",
        "--object-path",
        "/org/gnome/Mutter/IdleMonitor/Core",
        "--method",
        "org.gnome.Mutter.IdleMonitor.GetIdletime"
      ],
      { timeout: 1200 },
      (err, stdout) => {
        mutterIdleInFlight = false;
        if (err || !stdout) return;
        const m = String(stdout).match(/uint64\s+(\d+)/);
        if (m) {
          mutterIdleMs = Number(m[1]);
          mutterIdleFetchedAt = Date.now();
        }
      }
    );
  };
  pollMutterIdle();
  mutterIdleTimer = setInterval(pollMutterIdle, 2500);
}

function getUserIdleSec(now: number): number {
  const cursorIdleSec = lastCursorMoveAt > 0 ? Math.max(0, (now - lastCursorMoveAt) / 1000) : 0;

  // No GNOME Wayland, Mutter.IdleMonitor captura teclado + mouse reais de toda a sessão
  if (mutterIdleMs !== null && now - mutterIdleFetchedAt < 10_000) {
    const mutterSec = Math.max(0, (mutterIdleMs + (now - mutterIdleFetchedAt)) / 1000);
    return Math.floor(Math.min(mutterSec, cursorIdleSec));
  }

  let sysIdleSec = -1;
  try {
    sysIdleSec = powerMonitor.getSystemIdleTime();
  } catch {
    sysIdleSec = -1;
  }
  if (sysIdleSec >= 0) {
    if (sysIdleSec > 0) return Math.floor(Math.min(sysIdleSec, cursorIdleSec));
    if (cursorIdleSec >= 8) return Math.floor(cursorIdleSec);
    return 0;
  }
  return Math.floor(cursorIdleSec);
}

function createPetWindow(): void {
  const pt = screen.getCursorScreenPoint();
  trackedCursor = { x: pt.x, y: pt.y };
  lastX11Cursor = { x: pt.x, y: pt.y };
  lastCursorMoveAt = Date.now();

  // Inicia na barra inferior do monitor principal (onde fica o dock/desktop)
  const display = screen.getPrimaryDisplay();
  const startX = display.workArea.x + Math.round(display.workArea.width * 0.25);
  const startY = display.workArea.y + display.workArea.height - PET_WIN_H;

  // Janela compacta do tamanho exato do Null (sem type:toolbar e sem setIgnoreMouseEvents):
  // garante _NET_WM_STATE_ABOVE real no GNOME, hover instantâneo, clique 100% confiável e arraste livre pelos 2 monitores
  petWindow = new BrowserWindow({
    x: startX,
    y: startY,
    width: PET_WIN_W,
    height: PET_WIN_H,
    transparent: true,
    backgroundColor: "#00000000",
    frame: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  petWindow.setAlwaysOnTop(true, "screen-saver");
  petWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  petWindow.setSkipTaskbar(true);
  ensureSkipTaskbar(petWindow);

  petWindow.on("ready-to-show", () => ensureSkipTaskbar(petWindow));
  petWindow.on("show", () => ensureSkipTaskbar(petWindow));
  petWindow.webContents.once("did-finish-load", () => ensureSkipTaskbar(petWindow));

  void petWindow.loadURL(`${getBaseUrl()}/?view=pet`);

  petWindow.on("closed", () => {
    petWindow = null;
  });

  // Emite a coordenada global do cursor a ~25fps para o Null girar a cabeça + detectar proximidade no Wayland
  cursorTimer = setInterval(() => {
    if (!petWindow || petWindow.isDestroyed()) return;
    const now = Date.now();
    const x11Pt = screen.getCursorScreenPoint();
    if (x11Pt.x !== lastX11Cursor.x || x11Pt.y !== lastX11Cursor.y) {
      lastX11Cursor = { x: x11Pt.x, y: x11Pt.y };
      // Não sobrescreve lastCursorMoveAt durante movimento sintético do próprio ydotoold
      const syntheticMove = mouseCarryActive || now - lastYdotoolMoveAt < 180;
      if (!syntheticMove) {
        trackedCursor = { x: x11Pt.x, y: x11Pt.y };
        lastCursorMoveAt = now;
      } else {
        trackedCursor = { x: x11Pt.x, y: x11Pt.y };
      }
    }
    const idleSec = getUserIdleSec(now);
    petWindow.webContents.send("null-dot:cursor", {
      x: Math.round(trackedCursor.x),
      y: Math.round(trackedCursor.y),
      movedAt: lastCursorMoveAt,
      idleSec
    });
    if (idleSec !== lastEmittedIdleSec) {
      lastEmittedIdleSec = idleSec;
      petWindow.webContents.send("null-dot:user-idle", { idleSec, at: now });
    }
  }, 40);
}

function createPanelWindow(): void {
  panelWindow = new BrowserWindow({
    width: 1160,
    height: 760,
    minWidth: 820,
    minHeight: 560,
    show: false,
    skipTaskbar: true,
    title: "Null Dot — Centro de Comando",
    icon: ICON_PATH,
    backgroundColor: "#090a0d",
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  panelWindow.setSkipTaskbar(true);
  panelWindow.on("ready-to-show", () => panelWindow?.setSkipTaskbar(true));
  panelWindow.on("show", () => ensureSkipTaskbar(panelWindow));
  panelWindow.on("hide", () => panelWindow?.setSkipTaskbar(true));
  panelWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url).catch(() => {});
    return { action: "deny" };
  });

  void panelWindow.loadURL(`${getBaseUrl()}/?view=panel`);

  panelWindow.on("close", (e) => {
    if (!isQuitting) {
      e.preventDefault();
      panelWindow?.setSkipTaskbar(true);
      panelWindow?.hide();
    }
  });
}

function showPanel(): void {
  if (!panelWindow || panelWindow.isDestroyed()) {
    createPanelWindow();
  }
  panelWindow?.setSkipTaskbar(true);
  panelWindow?.show();
  ensureSkipTaskbar(panelWindow);
  panelWindow?.focus();
}

function applyPetActivity(activity: PetActivity): void {
  const prev = getConfig().petActivity;
  saveConfig({ petActivity: activity });
  if (activity === "study") {
    eventBus.startStudyTimer(prev !== "study" && eventBus.getStudyElapsedMs() === 0);
  } else if (prev === "study") {
    eventBus.pauseStudyTimer();
  }
  petWindow?.webContents.send("null-dot:pet-command", { type: "set-activity", activity });
  eventBus.broadcast({ type: "pet:activity", payload: { activity } });
  refreshTrayMenu();
}

function applyStudyAction(action: "toggle" | "reset" | "stop"): void {
  if (action === "toggle") {
    saveConfig({ petActivity: "study" });
    eventBus.toggleStudyTimer();
    petWindow?.webContents.send("null-dot:pet-command", { type: "set-activity", activity: "study" });
  } else if (action === "reset") {
    saveConfig({ petActivity: "study" });
    eventBus.resetStudyTimer(true);
    petWindow?.webContents.send("null-dot:pet-command", { type: "set-activity", activity: "study" });
  } else if (action === "stop") {
    const { totalMs } = eventBus.stopStudyTimer();
    saveConfig({ petActivity: "walk" });
    petWindow?.webContents.send("null-dot:pet-command", { type: "study-stopped", activity: "walk", totalMs });
    eventBus.broadcast({ type: "pet:activity", payload: { activity: "walk" } });
  }
  refreshTrayMenu();
}

function broadcastPetConfig(updated: ModelConfig): void {
  eventBus.broadcast({
    type: "pet:config",
    payload: {
      petWalking: updated.petWalking,
      petSkin: updated.petSkin,
      petActivity: updated.petActivity,
      petRoutineEnabled: updated.petRoutineEnabled,
      petClimbEnabled: updated.petClimbEnabled,
      petTaskReminders: updated.petTaskReminders
    }
  });
}

function applyPetSkin(petSkin: ModelConfig["petSkin"]): void {
  const updated = saveConfig({ petSkin });
  broadcastPetConfig(updated);
  refreshTrayMenu();
}

function triggerPetRoutineAction(action: PetRoutineAction, source = "menu"): void {
  // Rotina viva e escalada são exclusivas do Mini-vnz1nxz (Automático, Digital ou Casual)
  if (getConfig().petSkin === "null-signal") return;
  const requestedAt = Date.now();
  const id = `ra_${requestedAt}_${++routineActionSeq}`;
  const payload = { id, action, source, requestedAt };
  petWindow?.webContents.send("null-dot:pet-command", {
    type: "routine-action",
    action,
    id,
    requestedAt
  });
  eventBus.broadcast({ type: "pet:routine-action", payload });
}

function togglePetConfigFlag(
  key: "petRoutineEnabled" | "petClimbEnabled" | "petTaskReminders",
  value: boolean
): void {
  const updated = saveConfig({ [key]: value });
  broadcastPetConfig(updated);
  refreshTrayMenu();
}

function buildPetMenu(opts: { includeQuit: boolean; currentActivity?: PetActivity }): Menu {
  const cfg = getConfig();
  const activeActivity: PetActivity = opts.currentActivity ?? cfg.petActivity ?? "walk";
  const activeSkin = cfg.petSkin;
  const studyTimer = eventBus.getStudyTimer();

  const template: MenuItemConstructorOptions[] = [
    {
      label: "⏱️ Modo Estudo (Plaquinha)",
      type: "radio",
      checked: activeActivity === "study",
      click: () => applyPetActivity("study")
    },
    {
      label: "💻 No Computador (aqui)",
      type: "radio",
      checked: activeActivity === "pc",
      click: () => applyPetActivity("pc")
    },
    {
      label: "📖 Modo Devocional (Bíblia)",
      type: "radio",
      checked: activeActivity === "devotional",
      click: () => applyPetActivity("devotional")
    },
    {
      label: "🙏 Modo Oração",
      type: "radio",
      checked: activeActivity === "prayer",
      click: () => applyPetActivity("prayer")
    },
    {
      label: "🛏️ Modo Cama / Descanso",
      type: "radio",
      checked: activeActivity === "bed",
      click: () => applyPetActivity("bed")
    },
    {
      label: "🚶 Voltar a Andar",
      type: "radio",
      checked: activeActivity === "walk",
      click: () => applyPetActivity("walk")
    }
  ];

  if (activeActivity === "study") {
    template.push(
      { type: "separator" },
      {
        label: studyTimer.running ? "⏸️ Pausar Cronômetro" : "▶️ Continuar Cronômetro",
        click: () => applyStudyAction("toggle")
      },
      {
        label: "🔄 Zerar Cronômetro (00:00)",
        click: () => applyStudyAction("reset")
      },
      {
        label: "⏹️ Encerrar Estudo (ver total)",
        click: () => applyStudyAction("stop")
      }
    );
  }

  const isMiniVnz = activeSkin !== "null-signal";

  template.push({ type: "separator" });
  if (!isMiniVnz) {
    template.push({
      label: "✨ Rotina Viva (exclusiva do Mini-vnz1nxz)",
      enabled: false
    });
  }
  template.push(
    {
      label: "💧 Beber Água",
      enabled: isMiniVnz,
      click: () => triggerPetRoutineAction("drink", "menu")
    },
    {
      label: "📚 Sentar e Ler",
      enabled: isMiniVnz,
      click: () => triggerPetRoutineAction("read", "menu")
    },
    {
      label: "🎧 Ouvir Música",
      enabled: isMiniVnz,
      click: () => triggerPetRoutineAction("music", "menu")
    },
    {
      label: "😴 Cochilar c/ Música",
      enabled: isMiniVnz,
      click: () => triggerPetRoutineAction("nap", "menu")
    },
    {
      label: "🍿 Assistir Filme",
      enabled: isMiniVnz,
      click: () => triggerPetRoutineAction("watch-movie", "menu")
    },
    {
      label: "💪 Bíceps",
      enabled: isMiniVnz,
      click: () => triggerPetRoutineAction("biceps", "menu")
    },
    {
      label: "🏋️ Flexão",
      enabled: isMiniVnz,
      click: () => triggerPetRoutineAction("pushup", "menu")
    },
    {
      label: "🧗 Escalar Tela Agora",
      enabled: isMiniVnz,
      click: () => triggerPetRoutineAction("climb", "menu")
    },
    { type: "separator" },
    {
      label: "Rotina Viva Automática",
      type: "checkbox",
      enabled: isMiniVnz,
      checked: cfg.petRoutineEnabled !== false,
      click: (item) => togglePetConfigFlag("petRoutineEnabled", item.checked)
    },
    {
      label: "Escalar Palavras/Janelas",
      type: "checkbox",
      enabled: isMiniVnz,
      checked: cfg.petClimbEnabled !== false,
      click: (item) => togglePetConfigFlag("petClimbEnabled", item.checked)
    },
    {
      label: "Lembretes do TaskHub",
      type: "checkbox",
      checked: cfg.petTaskReminders !== false,
      click: (item) => togglePetConfigFlag("petTaskReminders", item.checked)
    },
    { type: "separator" },
    {
      label: "👕 Trocar Roupa",
      submenu: [
        {
          label: "Automático (Casual / Digital)",
          type: "radio",
          checked: activeSkin === "vnz-auto",
          click: () => applyPetSkin("vnz-auto")
        },
        {
          label: "Digital",
          type: "radio",
          checked: activeSkin === "vnz-digital",
          click: () => applyPetSkin("vnz-digital")
        },
        {
          label: "Casual",
          type: "radio",
          checked: activeSkin === "vnz-casual",
          click: () => applyPetSkin("vnz-casual")
        },
        {
          label: "Null Signal (Clássico)",
          type: "radio",
          checked: activeSkin === "null-signal",
          click: () => applyPetSkin("null-signal")
        }
      ]
    },
    { type: "separator" },
    {
      label: "💬 Abrir Painel / Chat",
      click: () => showPanel()
    }
  );

  if (opts.includeQuit) {
    template.push(
      { type: "separator" },
      {
        label: "Sair do Null Dot",
        click: () => {
          isQuitting = true;
          app.quit();
        }
      }
    );
  }

  return Menu.buildFromTemplate(template);
}

function refreshTrayMenu(): void {
  if (!tray) return;
  tray.setContextMenu(buildPetMenu({ includeQuit: true }));
}

function createTray(): void {
  const img = nativeImage.createFromPath(ICON_PATH).resize({ width: 24, height: 24 });
  tray = new Tray(img);
  tray.setToolTip("Null Dot — Agente Local Multi-Modelos");
  refreshTrayMenu();
  tray.on("click", () => showPanel());
}

app.on("second-instance", () => {
  showPanel();
});

app.whenReady().then(async () => {
  serverHandle = await startDotServer(DIST_DIR);
  startMouseDeltaWatcher();
  startUserIdleWatcher();
  ensureShapeHelper();
  createPetWindow();
  createPanelWindow();
  createTray();

  onBusEvent = (evt: AgentEvent) => {
    if (evt.type === "pet:activity" || evt.type === "pet:config" || evt.type === "pet:study") {
      refreshTrayMenu();
    }
  };
  eventBus.on("event", onBusEvent);

  screen.on("display-metrics-changed", () => {
    petWindow?.webContents.send("null-dot:displays", getDisplaysPayload());
  });
  screen.on("display-added", () => {
    petWindow?.webContents.send("null-dot:displays", getDisplaysPayload());
  });
  screen.on("display-removed", () => {
    petWindow?.webContents.send("null-dot:displays", getDisplaysPayload());
  });

  globalShortcut.register("CommandOrControl+Shift+Space", () => {
    if (panelWindow?.isVisible()) {
      panelWindow.setSkipTaskbar(true);
      panelWindow.hide();
    } else {
      showPanel();
    }
  });

  setTimeout(() => {
    const greeting = getTimeGreeting();
    eventBus.setPetState("waving", greeting);
    setTimeout(() => {
      const current = eventBus.getPetState();
      if (current.state === "waving" && current.bubble === greeting) {
        eventBus.setPetState("idle");
      }
    }, 4500);
  }, 800);

  if (process.argv.includes("--show-panel")) {
    showPanel();
  }
});

ipcMain.handle("null-dot:get-displays", () => {
  return {
    displays: getDisplaysPayload(),
    winBounds: petWindow?.getBounds() ?? { x: 200, y: 800, width: PET_WIN_W, height: PET_WIN_H }
  };
});

ipcMain.on("null-dot:move-pet", (_evt, pos: { x: number; y: number }) => {
  if (!petWindow || petWindow.isDestroyed()) return;
  if (!Number.isFinite(pos?.x) || !Number.isFinite(pos?.y)) return;
  petWindow.setBounds({
    x: Math.round(pos.x),
    y: Math.round(pos.y),
    width: PET_WIN_W,
    height: PET_WIN_H
  });
});

ipcMain.on("null-dot:anchor-cursor", (_evt, pos: { x: number; y: number; userMoved?: boolean }) => {
  trackedCursor = { x: pos.x, y: pos.y };
  lastX11Cursor = { x: pos.x, y: pos.y };
  if (pos.userMoved && !mouseCarryActive && Date.now() - lastYdotoolMoveAt > 180) {
    lastCursorMoveAt = Date.now();
  }
});

ipcMain.on(
  "null-dot:mouse-carry",
  (_evt, payload?: { action?: string; dx?: number; dy?: number }) => {
    if (!payload || typeof payload.action !== "string") return;
    const now = Date.now();

    if (payload.action === "stop") {
      mouseCarryActive = false;
      carryUserMoveAccum = 0;
      return;
    }

    if (payload.action === "start") {
      // Se o usuário acabou de mexer o mouse nos últimos 300ms, cancela na hora
      if (now - lastCursorMoveAt < 300) {
        mouseCarryActive = false;
        carryUserMoveAccum = 0;
        if (petWindow && !petWindow.isDestroyed()) {
          petWindow.webContents.send("null-dot:mouse-escaped", { reason: "user-move", at: now });
        }
        return;
      }
      mouseCarryActive = true;
      mouseCarryStartedAt = now;
      lastCarryStepAt = 0;
      carryUserMoveAccum = 0;
      return;
    }

    if (payload.action === "step") {
      if (!mouseCarryActive) return;
      if (now - mouseCarryStartedAt > MOUSE_CARRY_MAX_DURATION_MS) {
        mouseCarryActive = false;
        carryUserMoveAccum = 0;
        return;
      }
      if (ydotoolInFlight || now - lastCarryStepAt < MOUSE_CARRY_STEP_MIN_INTERVAL_MS) return;

      const rawDx = Number(payload.dx ?? 0);
      const rawDy = Number(payload.dy ?? 0);
      if (!Number.isFinite(rawDx) || !Number.isFinite(rawDy)) return;

      const clampedDx = Math.max(
        -MOUSE_CARRY_STEP_MAX_DELTA,
        Math.min(MOUSE_CARRY_STEP_MAX_DELTA, Math.round(rawDx))
      );
      const clampedDy = Math.max(
        -MOUSE_CARRY_STEP_MAX_DELTA,
        Math.min(MOUSE_CARRY_STEP_MAX_DELTA, Math.round(rawDy))
      );
      if (clampedDx === 0 && clampedDy === 0) return;

      lastCarryStepAt = now;
      lastYdotoolMoveAt = now;
      ydotoolInFlight = true;
      const ydotoolSocket = getYdotoolSocketPath();

      try {
        execFile(
          "/usr/bin/ydotool",
          ["mousemove", "--", String(clampedDx), String(clampedDy)],
          {
            timeout: 800,
            env: { ...process.env, YDOTOOL_SOCKET: ydotoolSocket }
          },
          (err) => {
            ydotoolInFlight = false;
            lastYdotoolMoveAt = Date.now();
            if (!err && mouseCarryActive) {
              trackedCursor = clampToDesktop(trackedCursor.x + clampedDx, trackedCursor.y + clampedDy);
            }
          }
        );
      } catch {
        ydotoolInFlight = false;
      }
    }
  }
);

ipcMain.on(
  "null-dot:set-input-shape",
  (_evt, rects: Array<{ x: number; y: number; w: number; h: number }>) => {
    if (!petWindow || petWindow.isDestroyed() || !Array.isArray(rects)) return;
    applyX11InputShape(petWindow, rects);
  }
);

ipcMain.on("null-dot:pet-context-menu", (_evt, currentActivity?: string) => {
  if (!petWindow || petWindow.isDestroyed()) return;
  const menu = buildPetMenu({
    includeQuit: false,
    currentActivity: isPetActivity(currentActivity) ? currentActivity : undefined
  });
  menu.popup({ window: petWindow });
});

ipcMain.on("null-dot:nudge-mouse", (_evt, delta?: { dx?: number; dy?: number }) => {
  const now = Date.now();
  if (now - lastMouseNudgeAt < MOUSE_NUDGE_COOLDOWN_MS) return;

  const rawDx = Number(delta?.dx ?? 0);
  const rawDy = Number(delta?.dy ?? 0);
  if (!Number.isFinite(rawDx) || !Number.isFinite(rawDy)) return;

  const clampedDx = Math.max(-MOUSE_NUDGE_MAX_DELTA, Math.min(MOUSE_NUDGE_MAX_DELTA, Math.round(rawDx)));
  const clampedDy = Math.max(-MOUSE_NUDGE_MAX_DELTA, Math.min(MOUSE_NUDGE_MAX_DELTA, Math.round(rawDy)));
  if (clampedDx === 0 && clampedDy === 0) return;

  lastMouseNudgeAt = now;
  lastYdotoolMoveAt = now;
  const ydotoolSocket = getYdotoolSocketPath();

  try {
    execFile(
      "/usr/bin/ydotool",
      ["mousemove", "--", String(clampedDx), String(clampedDy)],
      {
        timeout: 1500,
        env: { ...process.env, YDOTOOL_SOCKET: ydotoolSocket }
      },
      (err) => {
        lastYdotoolMoveAt = Date.now();
        if (!err) {
          trackedCursor = clampToDesktop(trackedCursor.x + clampedDx, trackedCursor.y + clampedDy);
        }
      }
    );
  } catch {
    // Falha silenciosa
  }
});

ipcMain.on("null-dot:open-panel", () => {
  showPanel();
});

ipcMain.on("null-dot:hide-panel", () => {
  panelWindow?.setSkipTaskbar(true);
  panelWindow?.hide();
});

app.on("before-quit", async () => {
  isQuitting = true;
  mouseCarryActive = false;
  if (cursorTimer) clearInterval(cursorTimer);
  if (mouseRescanTimer) clearInterval(mouseRescanTimer);
  if (mutterIdleTimer) clearInterval(mutterIdleTimer);
  stopShapeHelper();
  if (onBusEvent) {
    eventBus.off("event", onBusEvent);
    onBusEvent = null;
  }
  for (const s of inputStreams.values()) {
    try {
      s.destroy();
    } catch {
      // ignora
    }
  }
  inputStreams.clear();
  globalShortcut.unregisterAll();
  await serverHandle?.close();
});
