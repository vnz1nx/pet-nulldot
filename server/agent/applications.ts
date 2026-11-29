import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import { request as httpRequest } from "node:http";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { findFilesByName, resolveUserPath } from "./tools.js";

const execFileAsync = promisify(execFile);
const desktopSessionHelper = fileURLToPath(new URL("../../../server/agent/desktopSession.py", import.meta.url));

export interface DesktopApp {
  id: string;
  name: string;
  displayName: string;
  executable: string;
}

interface SessionWindowInfo {
  id: string;
  app: string;
  title: string;
  pid?: number;
  executable: string;
  visible: boolean;
  active: boolean;
}

const desktopCatalog = `
import json
from gi.repository import Gio

apps = [{"id": app.get_id(), "name": app.get_name(), "displayName": app.get_display_name(),
         "executable": app.get_executable() or ""}
        for app in Gio.AppInfo.get_all() if app.get_id() and app.should_show()]
browser = Gio.AppInfo.get_default_for_uri_scheme("https")
print(json.dumps({"apps": apps, "browserId": browser.get_id() if browser else None}))
`;

const appAliases: Record<string, string[]> = {
  calculadora: ["org.gnome.Calculator.desktop"],
  calculator: ["org.gnome.Calculator.desktop"],
  arquivos: ["org.gnome.Nautilus.desktop"],
  files: ["org.gnome.Nautilus.desktop"],
  nautilus: ["org.gnome.Nautilus.desktop"],
  explorador: ["org.gnome.Nautilus.desktop"],
  "gerenciador de arquivos": ["org.gnome.Nautilus.desktop"],
  "editor de texto": ["org.gnome.TextEditor.desktop", "org.gnome.gedit.desktop"],
  "bloco de notas": ["org.gnome.TextEditor.desktop", "org.gnome.gedit.desktop"],
  "text editor": ["org.gnome.TextEditor.desktop", "org.gnome.gedit.desktop"],
  notas: ["org.gnome.TextEditor.desktop", "org.gnome.gedit.desktop"],
  notepad: ["org.gnome.TextEditor.desktop", "org.gnome.gedit.desktop"],
  terminal: ["org.gnome.Ptyxis.desktop", "org.gnome.Terminal.desktop", "org.gnome.Console.desktop"],
  console: ["org.gnome.Ptyxis.desktop", "org.gnome.Terminal.desktop", "org.gnome.Console.desktop"],
  ptyxis: ["org.gnome.Ptyxis.desktop"],
  configuracoes: ["org.gnome.Settings.desktop"],
  ajustes: ["org.gnome.Settings.desktop"],
  settings: ["org.gnome.Settings.desktop"],
  "vs code": ["com.microsoft.VSCode.desktop", "code.desktop"],
  vscode: ["com.microsoft.VSCode.desktop", "code.desktop"],
  code: ["com.microsoft.VSCode.desktop", "code.desktop"],
  "visual studio code": ["com.microsoft.VSCode.desktop", "code.desktop"],
  "task hub": ["taskhub.desktop"],
  taskhub: ["taskhub.desktop"],
  takhub: ["taskhub.desktop"],
  chrome: ["google-chrome.desktop", "com.google.Chrome.desktop"],
  "google chrome": ["google-chrome.desktop", "com.google.Chrome.desktop"],
  firefox: ["firefox_firefox.desktop", "firefox.desktop"],
  calendario: ["org.gnome.Calendar.desktop"],
  calendar: ["org.gnome.Calendar.desktop"],
  relogio: ["org.gnome.clocks.desktop"],
  clocks: ["org.gnome.clocks.desktop"],
  camera: ["org.gnome.Snapshot.desktop"],
  "monitor do sistema": ["net.nokyan.Resources.desktop", "org.gnome.SystemMonitor.desktop"],
  recursos: ["net.nokyan.Resources.desktop"],
  resources: ["net.nokyan.Resources.desktop"],
  discos: ["org.gnome.DiskUtility.desktop"],
  "visualizador de imagens": ["org.gnome.Loupe.desktop"],
  "visualizador de documentos": ["org.gnome.Papers.desktop"],
  "player de video": ["org.gnome.Showtime.desktop"],
  videos: ["org.gnome.Showtime.desktop"],
  musica: ["org.gnome.Rhythmbox3.desktop"],
  rhythmbox: ["org.gnome.Rhythmbox3.desktop"],
  writer: ["libreoffice-writer.desktop"],
  word: ["libreoffice-writer.desktop"],
  calc: ["libreoffice-calc.desktop"],
  excel: ["libreoffice-calc.desktop"],
  impress: ["libreoffice-impress.desktop"],
  powerpoint: ["libreoffice-impress.desktop"],
  libreoffice: ["libreoffice-startcenter.desktop"],
  thunderbird: ["thunderbird_thunderbird.desktop"],
  email: ["thunderbird_thunderbird.desktop"],
  nitrosense: ["damx.desktop"],
  damx: ["damx.desktop"],
  hydra: ["hydralauncher.desktop"],
  "projection jesus": ["projection-jesus.desktop"],
  projection: ["projection-jesus.desktop"],
  antigravity: ["antigravity.desktop"],
  orca: ["orca-ide.desktop"],
  chatgpt: ["chatgpt.desktop"],
  transmission: ["transmission-gtk.desktop"],
  remmina: ["org.remmina.Remmina.desktop"]
};

// Mapeia nomes de processos reais quando diferem do nome do executável no .desktop
const extraProcessHints: Record<string, string[]> = {
  "google-chrome.desktop": ["chrome", "google-chrome", "google-chrome-stable"],
  "firefox_firefox.desktop": ["firefox", "firefox-bin"],
  "com.microsoft.VSCode.desktop": ["code"],
  "libreoffice-writer.desktop": ["soffice.bin", "libreoffice"],
  "libreoffice-calc.desktop": ["soffice.bin", "libreoffice"],
  "libreoffice-impress.desktop": ["soffice.bin", "libreoffice"],
  "libreoffice-startcenter.desktop": ["soffice.bin", "libreoffice"],
  "org.gnome.TextEditor.desktop": ["gnome-text-editor"],
  "org.gnome.Calculator.desktop": ["gnome-calculator"],
  "org.gnome.Nautilus.desktop": ["nautilus"],
  "org.gnome.Ptyxis.desktop": ["ptyxis"],
  "org.gnome.Settings.desktop": ["gnome-control-center"],
  "taskhub.desktop": ["task-hub", "taskhub"],
  "damx.desktop": ["divacermanagermax", "damx"],
  "projection-jesus.desktop": ["projection-jesus", "projection jesus"],
  "hydralauncher.desktop": ["hydralauncher"]
};

const BLOCKED_APPS = new Set(["brave", "brave browser", "brave-browser", "brave beta", "brave nightly"]);

const PROTECTED_PROCESS_NAMES = new Set([
  "systemd",
  "init",
  "gnome-shell",
  "mutter",
  "xwayland",
  "dbus-daemon",
  "dbus-broker",
  "pipewire",
  "wireplumber",
  "pulseaudio",
  "gdm",
  "gdm-wayland-session",
  "gdm-x-session",
  "ydotoold",
  "sshd",
  "networkmanager",
  "llama-server",
  "null-dot",
  "bash",
  "sh",
  "zsh",
  "fish",
  "sudo",
  "login"
]);

const KNOWN_USER_DIRS: Record<string, string[]> = {
  "area de trabalho": ["Área de trabalho", "Desktop"],
  desktop: ["Área de trabalho", "Desktop"],
  documentos: ["Documentos", "Documents"],
  documents: ["Documentos", "Documents"],
  downloads: ["Downloads"],
  imagens: ["Imagens", "Pictures"],
  pictures: ["Imagens", "Pictures"],
  videos: ["Vídeos", "Videos"],
  musicas: ["Músicas", "Music"],
  music: ["Músicas", "Music"],
  projetos: ["Projetos", "Documentos/Projetos"],
  home: [""],
  "pasta pessoal": [""]
};

export function normalizeAppName(name: string): string {
  return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function cleanExecutableName(raw: string): string {
  const unquoted = raw.trim().replace(/^["']|["']$/g, "");
  return path.basename(unquoted.replace(/ \(deleted\)$/, "")).trim();
}

function isBlockedAppQuery(query: string): boolean {
  return BLOCKED_APPS.has(query) || /\bbrave\b/.test(query);
}

export function matchOpenAppRequest(text: string): string | undefined {
  const request = /^(?:(?:por favor[,\s]+)|(?:(?:voc[eê]\s+)?(?:pode|consegue)\s+))*(?:abra|abre|abrir|inicie|iniciar)\s+(?:me\s+)?(?:(?:o|a|um|uma)\s+)?(?:(?:programa|aplicativo|app)\s+)?([^\n]+)$/iu.exec(text.trim());
  const name = request?.[1]?.replace(/\s+(?:por favor|pra mim|para mim)[.!?]?$/iu, "").replace(/[.!?]+$/u, "").trim();
  if (
    !name ||
    /[/:\\]|\.[a-z0-9]{1,5}$/iu.test(name) ||
    /^(?:esse|essa|este|esta|aquele|aquela|ele|ela|isso|isto|aquilo|aqui|l[aá]|arquivo|pasta|diret[oó]rio|documento|site|link|p[aá]gina|url)\b/iu.test(name) ||
    /\b(?:arquivo|pasta|documento|texto|pdf|planilha|imagem|foto|v[ií]deo|link|site)\b/iu.test(name) ||
    /\be\s+(?:escreva|digite|salve|fa[cç]a|pesquise|abra|feche|crie|edite|mostre|leia|me)\b/iu.test(name)
  ) {
    return;
  }
  return name.replace(/^["“'‘]|["”'’]$/gu, "");
}

async function fetchDesktopCatalog(): Promise<{ apps: DesktopApp[]; browserId: string | null }> {
  const { stdout } = await execFileAsync("python3", ["-c", desktopCatalog], { timeout: 5000 });
  return JSON.parse(stdout) as { apps: DesktopApp[]; browserId: string | null };
}

export async function listInstalledApps(filter?: string): Promise<string> {
  try {
    const { apps } = await fetchDesktopCatalog();
    const normFilter = filter ? normalizeAppName(filter) : "";
    const filtered = apps
      .filter((app) => !isBlockedAppQuery(normalizeAppName(`${app.name} ${app.displayName} ${app.id}`)))
      .filter((app) => {
        if (!normFilter) return true;
        const hay = normalizeAppName(`${app.displayName} ${app.name} ${app.id} ${cleanExecutableName(app.executable)}`);
        return hay.includes(normFilter);
      })
      .sort((a, b) => a.displayName.localeCompare(b.displayName, "pt-BR"));

    if (filtered.length === 0) {
      return normFilter
        ? `Nenhum aplicativo instalado corresponde a “${filter}”.`
        : "Nenhum aplicativo listado no catálogo do sistema.";
    }
    return filtered
      .slice(0, 50)
      .map((app) => `• ${app.displayName} (${app.id})`)
      .join("\n");
  } catch {
    return "Não consegui consultar os aplicativos instalados no sistema.";
  }
}

export async function resolveDesktopApp(name: string): Promise<{ app: DesktopApp } | { message: string }> {
  const query = normalizeAppName(name.replace(/\.desktop$/i, ""));
  if (!query || /^(?:programa|aplicativo|app)$/.test(query)) {
    return { message: "Qual aplicativo você quer abrir?" };
  }
  if (isBlockedAppQuery(query)) {
    return { message: "Esse navegador está permanentemente bloqueado neste notebook." };
  }

  try {
    const { apps, browserId } = await fetchDesktopCatalog();
    const allowedApps = apps.filter((app) => !isBlockedAppQuery(normalizeAppName(`${app.name} ${app.displayName} ${app.id}`)));
    const aliasIds = Object.hasOwn(appAliases, query) ? appAliases[query] : [];
    const preferredIds = query === "navegador" && browserId ? [browserId] : aliasIds;
    const preferred = preferredIds.map((id) => allowedApps.find((app) => app.id === id)).find(Boolean);
    if (preferred) return { app: preferred };

    const appNames = (app: DesktopApp) => [
      app.name,
      app.displayName,
      app.id.replace(/\.desktop$/i, ""),
      cleanExecutableName(app.executable)
    ].map(normalizeAppName).filter(Boolean);

    const exact = allowedApps.filter((app) => appNames(app).includes(query));
    if (exact.length === 1) return { app: exact[0] };

    const starts = exact.length
      ? exact
      : allowedApps.filter((app) => appNames(app).some((value) => value.startsWith(`${query} `) || value.startsWith(query)));
    if (starts.length === 1) return { app: starts[0] };

    const queryTokens = query.split(" ").filter(Boolean);
    const includes = starts.length
      ? starts
      : allowedApps.filter((app) => {
          const joined = appNames(app).join(" ");
          return queryTokens.every((token) => joined.includes(token));
        });

    if (includes.length === 0) {
      return { message: `Não encontrei um aplicativo instalado com o nome “${name}”.` };
    }
    if (includes.length > 1) {
      const labels = includes.slice(0, 6).map((match) => `${match.displayName} (${match.id})`);
      return { message: `Encontrei mais de um aplicativo para “${name}”. Qual deles devo usar? ${labels.join(", ")}.` };
    }
    return { app: includes[0] };
  } catch {
    return { message: `Não consegui consultar “${name}” no menu de aplicativos do sistema.` };
  }
}

export async function openDesktopApp(name: string): Promise<string> {
  const query = normalizeAppName(name.replace(/\.desktop$/i, ""));
  if (isBlockedAppQuery(query)) {
    return "Esse navegador está permanentemente bloqueado neste notebook.";
  }

  const result = await resolveDesktopApp(name);
  if ("app" in result) {
    try {
      await execFileAsync("gtk-launch", ["--", result.app.id], { timeout: 8000 });
      return `Abri ${result.app.displayName}.`;
    } catch {
      return `Não consegui abrir “${result.app.displayName}” pelo menu de aplicativos do sistema.`;
    }
  }

  // Fallback para binários GUI/CLI diretos no PATH (ex.: caso não possua .desktop)
  const rawBin = name.trim().replace(/^["“'‘]|["”'’]$/gu, "");
  if (/^[a-zA-Z0-9._-]+$/.test(rawBin) && !isBlockedAppQuery(normalizeAppName(rawBin))) {
    try {
      const { stdout } = await execFileAsync("which", [rawBin], { timeout: 3000 });
      const binPath = stdout.trim();
      if (binPath) {
        const child = spawn(binPath, [], { detached: true, stdio: "ignore", env: process.env });
        child.unref();
        return `Abri ${rawBin} (${binPath}).`;
      }
    } catch {
      // não existe no PATH; mantém mensagem original
    }
  }

  return result.message;
}

function launchXdgOpen(target: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("xdg-open", [target], {
      detached: true,
      stdio: "ignore",
      env: process.env
    });
    let settled = false;
    child.once("error", (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    setTimeout(() => {
      if (!settled) {
        settled = true;
        child.unref();
        resolve();
      }
    }, 180);
  });
}

/**
 * Abre um arquivo, pasta ou URL usando o programa padrão do sistema (xdg-open).
 * Se o caminho não existir diretamente, tenta resolver pastas conhecidas ou procurar pelo nome.
 */
export async function openFileOrPath(rawTarget: string): Promise<string> {
  const cleaned = rawTarget.trim().replace(/^["“'‘]|["”'’]$/gu, "").trim();
  if (!cleaned) {
    return "Erro: informe o caminho ou nome do arquivo/pasta/link que deseja abrir.";
  }

  if (/^https?:\/\//i.test(cleaned)) {
    try {
      await launchXdgOpen(cleaned);
      return `Abri o link ${cleaned} no navegador padrão.`;
    } catch (err) {
      return `Erro ao abrir link ${cleaned}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  // Verifica pastas padrão em português/inglês (ex.: "Downloads", "Área de trabalho", "Documentos")
  const normQuery = normalizeAppName(cleaned);
  if (Object.hasOwn(KNOWN_USER_DIRS, normQuery)) {
    for (const rel of KNOWN_USER_DIRS[normQuery]) {
      const candidate = rel ? path.join(os.homedir(), rel) : os.homedir();
      if (fs.existsSync(candidate)) {
        try {
          await launchXdgOpen(candidate);
          return `Abri a pasta ${candidate}.`;
        } catch (err) {
          return `Erro ao abrir pasta ${candidate}: ${err instanceof Error ? err.message : String(err)}`;
        }
      }
    }
  }

  const directPath = resolveUserPath(cleaned);
  if (fs.existsSync(directPath)) {
    try {
      const isDir = fs.statSync(directPath).isDirectory();
      await launchXdgOpen(directPath);
      return isDir ? `Abri a pasta ${directPath}.` : `Abri o arquivo ${directPath}.`;
    } catch (err) {
      return `Erro ao abrir ${directPath}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  // Se o usuário deu apenas o nome do arquivo/pasta, busca automaticamente na pasta pessoal
  const found = findFilesByName(cleaned, os.homedir(), 8);
  if (found.length === 0) {
    return `Não encontrei nenhum arquivo ou pasta correspondente a “${cleaned}”.`;
  }
  if (found.length === 1 || (found.length > 1 && found[0].score >= found[1].score + 25)) {
    const best = found[0];
    try {
      await launchXdgOpen(best.fullPath);
      return best.isDir ? `Abri a pasta ${best.fullPath}.` : `Abri o arquivo ${best.fullPath}.`;
    } catch (err) {
      return `Erro ao abrir ${best.fullPath}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  const list = found.map((f) => `- ${f.isDir ? "[DIR]" : "[FILE]"} ${f.fullPath}`).join("\n");
  return `Encontrei mais de um item para “${cleaned}”. Escolha o caminho exato e chame open_path novamente (ou pergunte ao usuário):\n${list}`;
}

async function querySessionHelper(command: Record<string, unknown>): Promise<{ windows?: SessionWindowInfo[]; performed?: boolean; message?: string }> {
  const child = execFileAsync("python3", ["-W", "ignore", desktopSessionHelper], {
    timeout: 6000,
    maxBuffer: 512 * 1024
  });
  child.child.stdin?.on("error", () => {});
  child.child.stdin?.end(JSON.stringify({ ...command, ownPid: process.pid }));
  const { stdout } = await child;
  return JSON.parse(stdout) as { windows?: SessionWindowInfo[]; performed?: boolean; message?: string };
}

function sendTaskHubClose(): Promise<string | null> {
  const runtime = process.env.XDG_RUNTIME_DIR || path.join("/run/user", String(process.getuid?.()));
  const body = JSON.stringify({ action: "close" });
  return new Promise((resolve) => {
    const req = httpRequest(
      {
        socketPath: path.join(runtime, "taskhub-control", "commands.sock"),
        path: "/command",
        method: "POST",
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(Buffer.from(c)));
        res.on("end", () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as { message?: string };
            resolve(typeof parsed.message === "string" ? parsed.message : null);
          } catch {
            resolve(null);
          }
        });
      }
    );
    req.on("error", () => resolve(null));
    req.setTimeout(2500, () => {
      req.destroy();
      resolve(null);
    });
    req.end(body);
  });
}

async function getProtectedPids(): Promise<Set<number>> {
  const protectedSet = new Set<number>([process.pid, process.ppid]);
  try {
    const { stdout } = await execFileAsync("ps", ["-eo", "pid=,ppid=,comm=,args="], { timeout: 3000 });
    const rows = stdout
      .trim()
      .split("\n")
      .map((line) => {
        const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s*(.*)$/.exec(line);
        if (!m) return null;
        return { pid: Number(m[1]), ppid: Number(m[2]), comm: m[3].toLowerCase(), args: m[4].toLowerCase() };
      })
      .filter((r): r is { pid: number; ppid: number; comm: string; args: string } => Boolean(r));

    const byPid = new Map(rows.map((r) => [r.pid, r]));
    // Sobe a árvore de ancestrais do processo atual para nunca encerrar o próprio Null Dot
    let cursor = byPid.get(process.pid);
    while (cursor && cursor.ppid > 1) {
      protectedSet.add(cursor.ppid);
      cursor = byPid.get(cursor.ppid);
    }

    // Marca qualquer processo pertencente ao Null Dot ou ao runtime Bonsai
    for (const r of rows) {
      if (
        PROTECTED_PROCESS_NAMES.has(r.comm) ||
        r.args.includes("null-dot") ||
        r.args.includes("ternary-bonsai") ||
        r.args.includes("llama-server")
      ) {
        protectedSet.add(r.pid);
      }
    }

    // Expande descendentes dos processos do próprio Null Dot
    let changed = true;
    while (changed) {
      changed = false;
      for (const r of rows) {
        if (!protectedSet.has(r.pid) && protectedSet.has(r.ppid) && (r.args.includes("electron") || r.args.includes("null-dot"))) {
          protectedSet.add(r.pid);
          changed = true;
        }
      }
    }
  } catch {
    // mantém ao menos pid/ppid protegidos
  }
  return protectedSet;
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function findRunningPidsForApp(
  query: string,
  app: DesktopApp | undefined,
  protectedPids: Set<number>
): Promise<number[]> {
  const hints = new Set<string>();
  const addHint = (value?: string) => {
    if (!value) return;
    const raw = cleanExecutableName(value).toLowerCase();
    const norm = normalizeAppName(value);
    if (raw.length >= 3) hints.add(raw);
    if (norm.length >= 3) hints.add(norm);
  };

  addHint(query);
  if (app) {
    addHint(app.executable);
    addHint(app.name);
    addHint(app.displayName);
    addHint(app.id.replace(/\.desktop$/i, ""));
    for (const extra of extraProcessHints[app.id] ?? []) {
      addHint(extra);
    }
  }

  // Evita termos excessivamente genéricos que poderiam atingir processos errados
  const genericBlacklist = new Set(["app", "programa", "aplicativo", "janela", "window", "files", "arquivos", "editor", "texto", "sistema", "python", "python3", "node", "electron"]);
  const filteredHints = [...hints].filter((h) => !genericBlacklist.has(h));
  if (filteredHints.length === 0) return [];

  const { stdout } = await execFileAsync("ps", ["-u", String(process.getuid?.() ?? os.userInfo().uid), "-o", "pid=,comm=,args="], {
    timeout: 3000,
    maxBuffer: 1024 * 1024
  });

  const matchedPids: number[] = [];
  for (const line of stdout.trim().split("\n")) {
    const m = /^\s*(\d+)\s+(\S+)\s*(.*)$/.exec(line);
    if (!m) continue;
    const pid = Number(m[1]);
    if (protectedPids.has(pid)) continue;
    const comm = m[2].toLowerCase();
    if (PROTECTED_PROCESS_NAMES.has(comm)) continue;
    const args = m[3].trim();
    const firstArg = args.split(/\s+/)[0] ?? "";
    const firstArgBase = cleanExecutableName(firstArg).toLowerCase();
    const normComm = normalizeAppName(comm);
    const normFirstBase = normalizeAppName(firstArgBase);
    const normArgs = normalizeAppName(args);

    const matches = filteredHints.some((hint) => {
      const h = hint.toLowerCase();
      if (comm === h || firstArgBase === h || normComm === h || normFirstBase === h) return true;
      // Para AppImages / Electron apps com caminho específico no argv[0]
      if (h.length >= 4 && (firstArgBase.includes(h) || (normArgs.includes(h) && firstArg.includes("/")))) {
        return true;
      }
      return false;
    });

    if (matches) matchedPids.push(pid);
  }
  return matchedPids;
}

/**
 * Fecha um aplicativo ou janela aberta de forma graciosa:
 * 1) TaskHub via controle nativo (quando for TaskHub)
 * 2) Janelas correspondentes via AT-SPI / X11
 * 3) Fallback seguro via SIGTERM nos processos do aplicativo (protegendo Null Dot e processos do sistema)
 */
export async function closeDesktopApp(name: string, windowTitle?: string): Promise<string> {
  const cleanedName = name.trim().replace(/^["“'‘]|["”'’]$/gu, "").trim();
  const query = normalizeAppName(cleanedName.replace(/\.desktop$/i, ""));
  if (!query || /^(?:programa|aplicativo|app|janela)$/.test(query)) {
    return "Qual aplicativo ou janela você quer fechar?";
  }
  if (query === "null dot" || query === "nulldot" || query === "eman" || query === "bonsai") {
    return "Não posso encerrar o próprio Null Dot por este comando.";
  }

  // TaskHub tem protocolo de fechamento nativo
  if (/^(?:task\s*hub|taskhub|takhub)$/.test(query) && !windowTitle) {
    const reply = await sendTaskHubClose();
    if (reply) return reply;
  }

  const [catalog, sessionData, protectedPids] = await Promise.all([
    resolveDesktopApp(cleanedName),
    querySessionHelper({ op: "windows" }).catch(() => ({ windows: [] as SessionWindowInfo[] })),
    getProtectedPids()
  ]);

  const app = "app" in catalog ? catalog.app : undefined;
  const label = app?.displayName ?? cleanedName;
  const windows = sessionData.windows ?? [];

  const identityTokens = new Set<string>(
    [
      cleanedName,
      app?.name,
      app?.displayName,
      app?.id.replace(/\.desktop$/i, ""),
      app ? cleanExecutableName(app.executable) : undefined,
      ...(app ? (extraProcessHints[app.id] ?? []) : [])
    ]
      .filter((v): v is string => Boolean(v))
      .map(normalizeAppName)
      .filter(Boolean)
  );

  let matchedWindows = windows.filter((w) => {
    if (w.pid && protectedPids.has(w.pid)) return false;
    const wApp = normalizeAppName(w.app);
    const wExec = normalizeAppName(cleanExecutableName(w.executable));
    const wTitle = normalizeAppName(w.title);
    for (const token of identityTokens) {
      if (wApp === token || wExec === token) return true;
      if (token.length >= 4 && (wApp.includes(token) || wExec.includes(token))) return true;
    }
    return !app && wTitle.includes(query);
  });

  if (windowTitle) {
    const normTitle = normalizeAppName(windowTitle);
    matchedWindows = matchedWindows.filter((w) => normalizeAppName(w.title).includes(normTitle));
  }

  // 1) Tenta fechamento gracioso pelas janelas encontradas no AT-SPI/X11
  if (matchedWindows.length > 0) {
    for (const win of matchedWindows) {
      await querySessionHelper({ op: "close", windowId: win.id }).catch(() => {});
    }
    await delay(320);
    const after = await querySessionHelper({ op: "windows" }).catch(() => ({ windows: [] as SessionWindowInfo[] }));
    const stillOpen = matchedWindows.filter((w) =>
      (after.windows ?? []).some((cand) => cand.id === w.id && cand.visible)
    );
    if (stillOpen.length === 0) {
      return matchedWindows.length === 1
        ? `Fechei “${matchedWindows[0].title}”.`
        : `Fechei ${matchedWindows.length} janela(s) de ${label}.`;
    }

    // Se pediu uma janela específica e ela continuou aberta, não derruba o processo inteiro
    if (windowTitle && matchedWindows.length < windows.filter((w) => w.pid === stillOpen[0].pid).length) {
      return `Solicitei o fechamento da janela “${stillOpen[0].title}”, mas ela continua aberta (pode estar aguardando confirmação do aplicativo).`;
    }
  }

  // 2) Fallback gracioso com SIGTERM (essencial no Wayland para apps GTK4/Electron que não expõem window.close no AT-SPI)
  const pidsFromWindows = matchedWindows
    .map((w) => w.pid)
    .filter((pid): pid is number => typeof pid === "number" && pid > 1 && !protectedPids.has(pid));

  const targetPids =
    pidsFromWindows.length > 0
      ? [...new Set(pidsFromWindows)]
      : await findRunningPidsForApp(query, app, protectedPids);

  if (targetPids.length === 0) {
    return `Não encontrei nenhuma janela ou processo aberto de “${label}”.`;
  }

  let signaled = 0;
  for (const pid of targetPids) {
    try {
      process.kill(pid, "SIGTERM");
      signaled++;
    } catch {
      // processo pode já ter encerrado
    }
  }

  if (signaled === 0) {
    return `Não consegui enviar sinal de fechamento para “${label}”.`;
  }

  await delay(400);
  const remaining = targetPids.filter((pid) => isPidAlive(pid));
  if (remaining.length === 0) {
    return `Fechei ${label}.`;
  }
  return `Enviei o pedido de fechamento para ${label}, mas o aplicativo ainda continua aberto (pode estar aguardando confirmação para salvar alterações).`;
}
