import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { chromium, type Browser, type Page } from "playwright-core";
import {
  addMemory,
  createReminder,
  createSchedule,
  deleteMemoryByQuery,
  deleteReminderByQuery,
  deleteSchedule,
  getConfig,
  listMemories,
  listReminders,
  listSchedules,
  saveConfig,
  SKILLS_DIR,
  type PetActivity
} from "../db.js";
import { eventBus, type PetRoutineAction } from "../events.js";
import { requestApproval } from "./approvals.js";
import { createOfflineDesign, type DesignRequest } from "./offlineDesign.js";
import { getYdotoolSocketPath } from "./ydotool.js";
import { BONSAI_SERVER_BIN, isBonsaiInstalled } from "../providers/bonsaiLocal.js";

const execFileAsync = promisify(execFile);

// Padrões de comandos que sempre exigem aprovação humana explícita
const DESTRUCTIVE_PATTERNS = [
  /\brm\s+(-[a-zA-Z]*r|-[a-zA-Z]*f|--recursive|--force)/i,
  /\bsudo\b/i,
  /\bdd\s+if=/i,
  /\bmkfs\b/i,
  /\bshutdown\b|\breboot\b|\bpoweroff\b/i,
  /\bchmod\s+777\b|\bchown\b/i,
  /\bgit\s+(push|reset\s+--hard|clean\s+-fd)/i,
  /\bkillall\b|\bpkill\b/i,
  /\bapt\s+(remove|purge|autoremove)\b/i
];

let browserInstance: Browser | null = null;
let activePage: Page | null = null;

export function resolveUserPath(inputPath: string): string {
  const cleaned = inputPath.trim().replace(/^["“'‘]|["”'’]$/gu, "").trim();
  if (!cleaned || cleaned === "~") {
    return os.homedir();
  }
  if (cleaned.startsWith("~/") || cleaned.startsWith("~\\")) {
    return path.join(os.homedir(), cleaned.slice(2));
  }
  if (cleaned.startsWith("~")) {
    return path.join(os.homedir(), cleaned.slice(1));
  }
  if (path.isAbsolute(cleaned)) {
    return path.normalize(cleaned);
  }
  // Caminhos relativos sem prefixo são resolvidos a partir da pasta pessoal do usuário
  return path.resolve(os.homedir(), cleaned);
}

const SKIP_FIND_DIRS = new Set([
  "node_modules",
  ".git",
  ".cache",
  ".npm",
  ".gradle",
  ".android",
  ".nv",
  ".cargo",
  ".rustup",
  ".vscode",
  ".vscode-shared",
  ".antigravity",
  ".antigravity-ide",
  ".codex",
  ".copilot",
  ".config",
  ".local",
  ".mozilla",
  ".pki",
  ".gnupg",
  ".ssh",
  "snap",
  "dist",
  "dist-electron",
  "build",
  "target",
  "__pycache__",
  ".venv",
  "venv"
]);

function normalizeSearchToken(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export interface FoundPathEntry {
  fullPath: string;
  isDir: boolean;
  score: number;
}

/**
 * Busca arquivos e pastas pelo nome ignorando acentos e maiúsculas/minúsculas.
 */
export function findFilesByName(
  query: string,
  rootDir = os.homedir(),
  maxResults = 25
): FoundPathEntry[] {
  const baseDir = resolveUserPath(rootDir);
  if (!fs.existsSync(baseDir)) return [];

  const tokens = normalizeSearchToken(query)
    .split(/[\s/_.-]+/)
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return [];

  const home = os.homedir();
  const priorityRoots = [
    path.join(home, "Área de trabalho"),
    path.join(home, "Desktop"),
    path.join(home, "Documentos"),
    path.join(home, "Downloads"),
    path.join(home, "Projetos"),
    home
  ];

  const results: FoundPathEntry[] = [];
  const visitedDirs = new Set<string>();
  const queue: Array<{ dir: string; depth: number }> = [{ dir: baseDir, depth: 0 }];
  const maxDepth = baseDir === home ? 5 : 7;
  let scannedDirs = 0;
  const maxDirs = 2500;

  while (queue.length > 0 && scannedDirs < maxDirs) {
    const current = queue.shift()!;
    let realDir = current.dir;
    try {
      realDir = fs.realpathSync(current.dir);
    } catch {
      continue;
    }
    if (visitedDirs.has(realDir)) continue;
    visitedDirs.add(realDir);
    scannedDirs++;

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const name = entry.name;
      const isDir = entry.isDirectory();
      const fullPath = path.join(current.dir, name);

      if (isDir && current.depth > 0 && SKIP_FIND_DIRS.has(name)) {
        continue;
      }
      if (isDir && current.depth === 0 && SKIP_FIND_DIRS.has(name) && !tokens.some((t) => normalizeSearchToken(name).includes(t))) {
        continue;
      }

      const normName = normalizeSearchToken(name);
      const nameMatchesAll = tokens.every((t) => normName.includes(t));
      const queryHasSlash = query.includes("/") || query.includes("\\");
      const pathMatchesAll = nameMatchesAll || (queryHasSlash && tokens.every((t) => normalizeSearchToken(fullPath).includes(t)));

      if (pathMatchesAll) {
        let score = 0;
        const normQuery = normalizeSearchToken(query).trim();
        if (normName === normQuery) score += 100;
        else if (normName.startsWith(normQuery)) score += 60;
        else if (nameMatchesAll) score += 40;
        else score += 15;

        if (!isDir) score += 10;
        const prioIdx = priorityRoots.findIndex((p) => fullPath.startsWith(p + path.sep) || fullPath === p);
        if (prioIdx >= 0) score += (priorityRoots.length - prioIdx) * 5;
        score -= current.depth * 3;
        score -= Math.min(20, Math.floor(name.length / 8));

        results.push({ fullPath, isDir, score });
      }

      if (isDir && current.depth < maxDepth && !entry.isSymbolicLink()) {
        queue.push({ dir: fullPath, depth: current.depth + 1 });
      }
    }
  }

  results.sort((a, b) => b.score - a.score || a.fullPath.length - b.fullPath.length);
  return results.slice(0, maxResults);
}

async function whichBin(name: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("which", [name]);
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

export async function getSystemCapabilities(): Promise<Record<string, { ok: boolean; detail: string }>> {
  const bins = ["rg", "bwrap", "ydotool", "wl-copy", "google-chrome", "codex", "tailscale", "ollama"];
  const results = await Promise.all(bins.map(async (b) => [b, await whichBin(b)] as const));
  const out: Record<string, { ok: boolean; detail: string }> = {
    "bonsai-9b-cuda": {
      ok: isBonsaiInstalled(),
      detail: isBonsaiInstalled() ? BONSAI_SERVER_BIN : "Não instalado"
    }
  };
  for (const [b, p] of results) {
    out[b] = { ok: Boolean(p), detail: p ?? "Não encontrado" };
  }
  return out;
}

export async function getTailscaleIp(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("tailscale", ["ip", "-4"], { timeout: 2500 });
    return stdout.trim().split("\n")[0] || null;
  } catch {
    return null;
  }
}

export function toolFsRead(filePath: string, maxChars = 16000): string {
  if (!filePath.trim()) {
    return "Erro: informe o caminho do arquivo em 'path'.";
  }
  const target = resolveUserPath(filePath);
  if (!fs.existsSync(target)) {
    const suggestions = findFilesByName(path.basename(filePath), os.homedir(), 5)
      .filter((entry) => !entry.isDir)
      .map((entry) => entry.fullPath);
    if (suggestions.length > 0) {
      return `Erro: arquivo não encontrado em ${target}. Arquivos parecidos encontrados:\n${suggestions.map((s) => `- ${s}`).join("\n")}`;
    }
    return `Erro: arquivo não encontrado em ${target}. Use fs_find para procurar pelo nome.`;
  }
  const stat = fs.statSync(target);
  if (stat.isDirectory()) {
    return `Erro: ${target} é uma pasta, não um arquivo. Use fs_list para listar o conteúdo.`;
  }
  const content = fs.readFileSync(target, "utf-8");
  if (content.length > maxChars) {
    return `${content.slice(0, maxChars)}\n...[truncado: ${content.length} caracteres totais]`;
  }
  return content;
}

function isProtectedOutsideHome(target: string): boolean {
  const home = os.homedir();
  const normalized = path.resolve(target);
  return !(normalized === home || normalized.startsWith(home + path.sep) || normalized.startsWith("/tmp/"));
}

export async function toolFsWrite(filePath: string, content: string): Promise<string> {
  if (!filePath.trim()) {
    return "Erro: informe o caminho do arquivo em 'path'.";
  }
  const target = resolveUserPath(filePath);
  const cfg = getConfig();
  if (cfg.requireApprovalDestructive && isProtectedOutsideHome(target)) {
    const ok = await requestApproval("Escrever arquivo fora da pasta pessoal", target);
    if (!ok) return "Ação cancelada pelo usuário.";
  }
  const existed = fs.existsSync(target);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, "utf-8");
  const bytes = Buffer.byteLength(content, "utf-8");
  return existed
    ? `Arquivo atualizado em ${target} (${bytes} bytes).`
    : `Arquivo criado em ${target} (${bytes} bytes).`;
}

export async function toolFsEdit(
  filePath: string,
  oldText: string,
  newText: string,
  replaceAll = false
): Promise<string> {
  if (!filePath.trim()) {
    return "Erro: informe o caminho do arquivo em 'path'.";
  }
  if (!oldText) {
    return "Erro: informe o trecho original em 'old_text' para editar o arquivo (ou use fs_write / fs_append).";
  }
  const target = resolveUserPath(filePath);
  if (!fs.existsSync(target)) {
    const suggestions = findFilesByName(path.basename(filePath), os.homedir(), 5)
      .filter((entry) => !entry.isDir)
      .map((entry) => entry.fullPath);
    const hint = suggestions.length > 0 ? ` Arquivos parecidos:\n${suggestions.map((s) => `- ${s}`).join("\n")}` : "";
    return `Erro: arquivo não encontrado em ${target}.${hint}`;
  }
  const cfg = getConfig();
  if (cfg.requireApprovalDestructive && isProtectedOutsideHome(target)) {
    const ok = await requestApproval("Editar arquivo fora da pasta pessoal", target);
    if (!ok) return "Ação cancelada pelo usuário.";
  }
  const current = fs.readFileSync(target, "utf-8");
  if (!current.includes(oldText)) {
    return `Erro: trecho não encontrado em ${target}. Leia o arquivo com fs_read antes de editar.`;
  }
  const occurrences = current.split(oldText).length - 1;
  if (occurrences > 1 && !replaceAll) {
    return `Erro: o trecho aparece ${occurrences} vezes em ${target}. Informe um trecho mais específico ou passe replace_all: true.`;
  }
  const updated = replaceAll ? current.split(oldText).join(newText) : current.replace(oldText, newText);
  fs.writeFileSync(target, updated, "utf-8");
  return `Arquivo editado em ${target} (${replaceAll ? occurrences : 1} substituição(ões)).`;
}

export async function toolFsAppend(filePath: string, content: string, newline = true): Promise<string> {
  if (!filePath.trim()) {
    return "Erro: informe o caminho do arquivo em 'path'.";
  }
  const target = resolveUserPath(filePath);
  const cfg = getConfig();
  if (cfg.requireApprovalDestructive && isProtectedOutsideHome(target)) {
    const ok = await requestApproval("Alterar arquivo fora da pasta pessoal", target);
    if (!ok) return "Ação cancelada pelo usuário.";
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  let prefix = "";
  if (fs.existsSync(target) && newline && !content.startsWith("\n")) {
    const existing = fs.readFileSync(target, "utf-8");
    if (existing.length > 0 && !existing.endsWith("\n")) {
      prefix = "\n";
    }
  }
  fs.appendFileSync(target, `${prefix}${content}`, "utf-8");
  return `Conteúdo adicionado ao final de ${target} (+${Buffer.byteLength(content, "utf-8")} bytes).`;
}

export function toolFsFind(query: string, dirPath = os.homedir()): string {
  const cleaned = query.trim();
  if (!cleaned) {
    return "Erro: informe o nome ou parte do nome em 'query'.";
  }
  const found = findFilesByName(cleaned, dirPath, 25);
  if (found.length === 0) {
    return `Nenhum arquivo ou pasta encontrado com "${cleaned}" em ${resolveUserPath(dirPath)}.`;
  }
  return found.map((e) => `${e.isDir ? "[DIR]" : "[FILE]"} ${e.fullPath}`).join("\n");
}

export function toolFsList(dirPath: string): string {
  const target = resolveUserPath(dirPath || "~");
  if (!fs.existsSync(target)) {
    return `Erro: pasta não encontrada em ${target}.`;
  }
  const stat = fs.statSync(target);
  if (!stat.isDirectory()) {
    return `Erro: ${target} é um arquivo, não uma pasta.`;
  }
  const entries = fs.readdirSync(target, { withFileTypes: true }).slice(0, 120);
  if (entries.length === 0) return `(pasta vazia: ${target})`;
  return entries.map((e) => `${e.isDirectory() ? "[DIR]" : "[FILE]"} ${e.name}`).join("\n");
}

export async function toolFsSearch(pattern: string, dirPath = os.homedir()): Promise<string> {
  const target = resolveUserPath(dirPath);
  try {
    const { stdout } = await execFileAsync(
      "rg",
      ["--line-number", "--max-count", "4", "--max-filesize", "2M", pattern, target],
      { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 }
    );
    return stdout.slice(0, 12000) || "Nenhum resultado encontrado.";
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    if (e.code === 1) return "Nenhum resultado encontrado.";
    return `Erro na busca: ${e.stderr || e.stdout || String(err)}`;
  }
}

export async function toolShellExec(command: string, cwd = os.homedir(), useSandbox?: boolean): Promise<string> {
  const cfg = getConfig();
  const isDestructive = DESTRUCTIVE_PATTERNS.some((re) => re.test(command));
  if (cfg.requireApprovalDestructive && isDestructive) {
    const ok = await requestApproval("Executar comando sensível", `${command}\n(cwd: ${cwd})`);
    if (!ok) return "Comando recusado pelo usuário.";
  }

  const workDir = resolveUserPath(cwd);
  const wantSandbox = useSandbox ?? cfg.sandboxShell;
  const bwrapPath = wantSandbox ? await whichBin("bwrap") : null;

  return new Promise<string>((resolve) => {
    let child;
    if (bwrapPath) {
      // Sandbox leve com bubblewrap: /usr, /lib, /bin, /etc e /sys somente leitura,
      // $HOME e $XDG_RUNTIME_DIR montados (para DBus/dconf/gsettings) e GPUs NVIDIA acessíveis
      const runtimeDir = process.env.XDG_RUNTIME_DIR?.trim();
      const bwrapArgs = [
        "--ro-bind",
        "/usr",
        "/usr",
        "--ro-bind",
        "/bin",
        "/bin",
        "--ro-bind",
        "/lib",
        "/lib",
        "--ro-bind-try",
        "/lib64",
        "/lib64",
        "--ro-bind",
        "/etc",
        "/etc",
        "--ro-bind-try",
        "/sys",
        "/sys",
        "--ro-bind-try",
        "/run/systemd/resolve",
        "/run/systemd/resolve",
        "--bind",
        os.homedir(),
        os.homedir(),
        ...(runtimeDir && fs.existsSync(runtimeDir) ? ["--bind-try", runtimeDir, runtimeDir] : []),
        "--tmpfs",
        "/tmp",
        "--dev",
        "/dev",
        "--dev-bind-try",
        "/dev/nvidiactl",
        "/dev/nvidiactl",
        "--dev-bind-try",
        "/dev/nvidia0",
        "/dev/nvidia0",
        "--dev-bind-try",
        "/dev/nvidia-modeset",
        "/dev/nvidia-modeset",
        "--dev-bind-try",
        "/dev/nvidia-uvm",
        "/dev/nvidia-uvm",
        "--dev-bind-try",
        "/dev/nvidia-uvm-tools",
        "/dev/nvidia-uvm-tools",
        "--proc",
        "/proc",
        "--chdir",
        workDir,
        "bash",
        "-c",
        command
      ];
      child = spawn(bwrapPath, bwrapArgs, { env: process.env });
    } else {
      child = spawn("bash", ["-c", command], { cwd: workDir, env: process.env });
    }

    let out = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      resolve(`${out.slice(0, 10000)}\n[timeout após 30s]`);
    }, 30_000);

    child.stdout.on("data", (d) => {
      if (out.length < 16000) out += d.toString("utf-8");
    });
    child.stderr.on("data", (d) => {
      if (out.length < 16000) out += d.toString("utf-8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve(`Erro ao executar comando: ${err.message}`);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(`[exit ${code}] ${out.trim() || "(sem saída)"}`.slice(0, 14000));
    });
  });
}

async function ensureBrowserPage(): Promise<Page> {
  if (!browserInstance || !browserInstance.isConnected()) {
    const chromePath = (await whichBin("google-chrome")) ?? "/usr/bin/google-chrome";
    browserInstance = await chromium.launch({
      executablePath: chromePath,
      headless: false,
      args: ["--no-first-run", "--no-default-browser-check"]
    });
  }
  if (!activePage || activePage.isClosed()) {
    const ctx = browserInstance.contexts()[0] ?? (await browserInstance.newContext({ viewport: { width: 1280, height: 800 } }));
    activePage = await ctx.newPage();
  }
  return activePage;
}

export async function toolBrowser(action: {
  op: "goto" | "snapshot" | "click" | "fill" | "eval" | "close";
  url?: string;
  selector?: string;
  text?: string;
  script?: string;
}): Promise<string> {
  if (action.op === "close") {
    await browserInstance?.close();
    browserInstance = null;
    activePage = null;
    return "Navegador controlado fechado.";
  }

  const page = await ensureBrowserPage();
  if (action.op === "goto" && action.url) {
    await page.goto(action.url, { waitUntil: "domcontentloaded", timeout: 25_000 });
    return `Página aberta: ${await page.title()} (${page.url()})`;
  }
  if (action.op === "click" && action.selector) {
    await page.click(action.selector, { timeout: 10_000 });
    return `Clicado em ${action.selector} (URL atual: ${page.url()})`;
  }
  if (action.op === "fill" && action.selector) {
    await page.fill(action.selector, action.text ?? "", { timeout: 10_000 });
    return `Campo ${action.selector} preenchido.`;
  }
  if (action.op === "eval" && action.script) {
    const val = await page.evaluate(action.script);
    return JSON.stringify(val, null, 2)?.slice(0, 8000) ?? "undefined";
  }

  // snapshot estruturado leve (título, URL, texto principal e elementos clicáveis)
  const snap = await page.evaluate(() => {
    const title = document.title;
    const url = location.href;
    const text = (document.body?.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 4000);
    const interactive = Array.from(document.querySelectorAll("a, button, input, textarea, select"))
      .slice(0, 40)
      .map((el) => ({
        tag: el.tagName.toLowerCase(),
        text: (el.textContent ?? (el as HTMLInputElement).placeholder ?? "").trim().slice(0, 60),
        id: el.id || undefined,
        name: (el as HTMLInputElement).name || undefined
      }));
    return { title, url, text, interactive };
  });
  return JSON.stringify(snap, null, 2);
}

/**
 * Captura de tela nativa no Ubuntu GNOME Wayland usando XDG Desktop Portal.
 */
export async function toolDesktopScreenshot(): Promise<{ path: string; base64: string }> {
  const pyScript = `
import gi, os, urllib.parse
gi.require_version('Gio', '2.0')
from gi.repository import Gio, GLib

loop = GLib.MainLoop()
result = {"path": None, "err": None}
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
proxy = Gio.DBusProxy.new_sync(
    bus, Gio.DBusProxyFlags.NONE, None,
    "org.freedesktop.portal.Desktop",
    "/org/freedesktop/portal/desktop",
    "org.freedesktop.portal.Screenshot", None
)
token = f"nulldot_{os.getpid()}"
sender = bus.get_unique_name().lstrip(":").replace(".", "_")
req_path = f"/org/freedesktop/portal/desktop/request/{sender}/{token}"

def on_resp(conn, sender_name, obj_path, iface, sig, params):
    code, res = params.unpack()
    if code == 0 and "uri" in res:
        result["path"] = urllib.parse.unquote(urllib.parse.urlparse(res["uri"]).path)
    else:
        result["err"] = f"Portal retornou código {code}"
    loop.quit()

sub = bus.signal_subscribe(
    "org.freedesktop.portal.Desktop", "org.freedesktop.portal.Request",
    "Response", req_path, None, Gio.DBusSignalFlags.NONE, on_resp
)
proxy.call_sync(
    "Screenshot",
    GLib.Variant("(sa{sv})", ("", {"handle_token": GLib.Variant("s", token), "interactive": GLib.Variant("b", False)})),
    Gio.DBusCallFlags.NONE, 10000, None
)
GLib.timeout_add_seconds(12, loop.quit)
loop.run()
bus.signal_unsubscribe(sub)
if result["path"]:
    print(result["path"])
else:
    raise SystemExit(result["err"] or "Timeout na captura via XDG Portal")
`;
  const { stdout } = await execFileAsync("python3", ["-c", pyScript], { timeout: 15_000 });
  const shotPath = stdout.trim();
  const base64 = fs.readFileSync(shotPath).toString("base64");
  return { path: shotPath, base64 };
}

/**
 * Controle de entrada no Ubuntu Wayland via ydotool + wl-copy (suporte completo a acentos ABNT2).
 */
export async function toolDesktopInput(action: {
  op: "move" | "click" | "type" | "key";
  x?: number;
  y?: number;
  text?: string;
  key?: string;
}, target?: { title: string; verify: () => Promise<boolean> }): Promise<string> {
  const cfg = getConfig();
  if (cfg.requireApprovalDestructive) {
    const ok = await requestApproval(target?.title ?? "Controlar mouse/teclado (Desktop)", JSON.stringify(action));
    if (!ok) return "Controle de desktop recusado pelo usuário.";
  }
  if (target && !await target.verify()) return "A janela indicada não está em foco para receber a ação.";

  const options = { env: { ...process.env, YDOTOOL_SOCKET: getYdotoolSocketPath() }, timeout: 5000 };

  if (action.op === "move" && action.x !== undefined && action.y !== undefined) {
    await execFileAsync("ydotool", ["mousemove", "--absolute", "-x", String(action.x), "-y", String(action.y)], options);
    return `Cursor movido para (${action.x}, ${action.y}).`;
  }
  if (action.op === "click") {
    if (action.x !== undefined && action.y !== undefined) {
      await execFileAsync("ydotool", ["mousemove", "--absolute", "-x", String(action.x), "-y", String(action.y)], options);
    }
    await execFileAsync("ydotool", ["click", "0xC0"], options);
    return "Clique esquerdo executado via ydotool.";
  }
  if (action.op === "type" && action.text) {
    // Usa wl-copy + Ctrl+V para preservar acentuação ABNT2 perfeitamente no Wayland
    await new Promise<void>((resolve, reject) => {
      const p = spawn("wl-copy", [], { stdio: ["pipe", "ignore", "ignore"], timeout: 5000 });
      p.on("error", reject);
      p.on("close", code => code === 0 ? resolve() : reject(new Error("Não consegui copiar o texto na sessão Wayland.")));
      p.stdin.on("error", reject);
      p.stdin.end(action.text);
    });
    if (target && !await target.verify()) return "A janela indicada saiu do foco antes de receber o texto.";
    await execFileAsync("ydotool", ["key", "29:1", "47:1", "47:0", "29:0"], options);
    return `Texto colado via wl-copy + Ctrl+V (${action.text.length} chars).`;
  }
  if (action.op === "key" && action.key) {
    const keys = target ? action.key.split(" ") : [action.key];
    await execFileAsync("ydotool", ["key", ...keys], options);
    return `Tecla enviada: ${action.key}`;
  }
  return "Parâmetros inválidos para desktop_input.";
}

export function toolSkillList(): string[] {
  if (!fs.existsSync(SKILLS_DIR)) return [];
  return fs.readdirSync(SKILLS_DIR).filter((f) => f.endsWith(".md")).sort();
}

export function toolSkillSummaries(): Array<{ name: string; summary: string }> {
  return toolSkillList().map((file) => {
    try {
      const content = fs.readFileSync(path.join(SKILLS_DIR, file), "utf-8");
      const lines = content
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !l.startsWith("---"));
      const titleLine = lines.find((l) => l.startsWith("#"))?.replace(/^#+\s*/, "") ?? file.replace(/\.md$/, "");
      const descLine = lines.find((l) => !l.startsWith("#") && !l.startsWith("```")) ?? "";
      const summary = descLine ? `${titleLine} — ${descLine.slice(0, 190)}` : titleLine;
      return { name: file, summary };
    } catch {
      return { name: file, summary: file.replace(/\.md$/, "") };
    }
  });
}

export function parseReminderDueAt(input: {
  due_at?: string | number;
  datetime?: string;
  date?: string;
  time?: string;
  in_minutes?: number;
  delay_minutes?: number;
}): number | null {
  const relMin = Number(input.in_minutes ?? input.delay_minutes);
  if (Number.isFinite(relMin) && relMin > 0) {
    return Date.now() + Math.round(relMin * 60_000);
  }

  if (typeof input.due_at === "number" && Number.isFinite(input.due_at) && input.due_at > 1_000_000_000_000) {
    return input.due_at;
  }

  const combined =
    typeof input.due_at === "string" && input.due_at.trim()
      ? input.due_at.trim()
      : typeof input.datetime === "string" && input.datetime.trim()
        ? input.datetime.trim()
        : input.date && input.time
          ? `${input.date.trim()} ${input.time.trim()}`
          : input.time
            ? input.time.trim()
            : "";

  if (!combined) return null;

  // Formato BR: DD/MM/YYYY HH:mm ou DD/MM HH:mm
  const brMatch = combined.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?:\s+|T)(\d{1,2}):(\d{2})$/);
  if (brMatch) {
    const now = new Date();
    const day = Number(brMatch[1]);
    const month = Number(brMatch[2]) - 1;
    let year = brMatch[3] ? Number(brMatch[3]) : now.getFullYear();
    if (year < 100) year += 2000;
    const hour = Number(brMatch[4]);
    const minute = Number(brMatch[5]);
    if (month < 0 || month > 11 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
    const d = new Date(year, month, day, hour, minute, 0, 0);
    if (!Number.isNaN(d.getTime()) && d.getDate() === day && d.getMonth() === month) return d.getTime();
    return null;
  }

  // Apenas horário hoje (ou amanhã se já passou): HH:mm
  const timeOnly = combined.match(/^(\d{1,2}):(\d{2})$/);
  if (timeOnly) {
    const hour = Number(timeOnly[1]);
    const minute = Number(timeOnly[2]);
    if (hour > 23 || minute > 59) return null;
    const now = new Date();
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0, 0);
    if (d.getTime() <= Date.now()) {
      d.setDate(d.getDate() + 1);
    }
    return d.getTime();
  }

  // ISO / YYYY-MM-DD HH:mm (valida hora 00..23 e minuto 00..59 para evitar rollover de 24:00)
  const isoMatch = combined.match(/^(\d{4})-(\d{2})-(\d{2})(?:\s+|T)(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]) - 1;
    const day = Number(isoMatch[3]);
    const hour = Number(isoMatch[4]);
    const minute = Number(isoMatch[5]);
    const sec = isoMatch[6] ? Number(isoMatch[6]) : 0;
    if (month < 0 || month > 11 || day < 1 || day > 31 || hour > 23 || minute > 59 || sec > 59) return null;
    const d = new Date(year, month, day, hour, minute, sec, 0);
    if (!Number.isNaN(d.getTime()) && d.getDate() === day && d.getMonth() === month) return d.getTime();
    return null;
  }

  // Fallback para outros formatos ISO completos com timezone
  const isoNorm = combined.replace(" ", "T");
  const parsed = new Date(isoNorm);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.getTime();
  }

  return null;
}

const PET_ACTIVITY_LABELS: Record<PetActivity, string> = {
  walk: "Andando livre (walk)",
  pc: "Modo Computador (pc)",
  devotional: "Modo Devocional (devotional)",
  prayer: "Modo Oração (prayer)",
  bed: "Modo Dormir/Cama (bed)",
  study: "Modo Estudo (study)"
};

const PET_ACTIVITY_ALIASES: Record<string, PetActivity> = {
  walk: "walk",
  andar: "walk",
  andando: "walk",
  livre: "walk",
  passear: "walk",
  normal: "walk",
  padrao: "walk",
  pc: "pc",
  computador: "pc",
  notebook: "pc",
  trabalhar: "pc",
  trabalho: "pc",
  programar: "pc",
  codar: "pc",
  devotional: "devotional",
  devocional: "devotional",
  biblia: "devotional",
  prayer: "prayer",
  oracao: "prayer",
  orar: "prayer",
  orando: "prayer",
  reza: "prayer",
  rezar: "prayer",
  bed: "bed",
  cama: "bed",
  dormir: "bed",
  dormindo: "bed",
  sono: "bed",
  descansar: "bed",
  study: "study",
  estudo: "study",
  estudar: "study",
  estudando: "study",
  foco: "study"
};

const PET_ROUTINE_ALIASES: Record<string, PetRoutineAction> = {
  drink: "drink",
  beber: "drink",
  agua: "drink",
  cafe: "drink",
  read: "read",
  ler: "read",
  leitura: "read",
  climb: "climb",
  escalar: "climb",
  subir: "climb",
  wardrobe: "wardrobe",
  roupa: "wardrobe",
  trocar: "wardrobe",
  yawn: "yawn",
  bocejar: "yawn",
  music: "music",
  musica: "music",
  fone: "music",
  biceps: "biceps",
  haltere: "biceps",
  treino: "biceps",
  pushup: "pushup",
  flexao: "pushup",
  "watch-movie": "watch-movie",
  filme: "watch-movie",
  pipoca: "watch-movie",
  nap: "nap",
  cochilo: "nap",
  cochilar: "nap",
  soneca: "nap"
};

let agentRoutineActionSeq = 0;

/**
 * Controla o modo de atividade (walk/pc/devotional/prayer/bed/study), cronômetro de estudo
 * ou ação de rotina viva do mascote Null Dot.
 */
export function toolPetControl(input: {
  activity?: string;
  action?: string;
  study_action?: string;
}): string {
  const rawStudy = typeof input.study_action === "string" ? normalizeSearchToken(input.study_action).trim() : "";
  if (rawStudy) {
    if (rawStudy === "start" || rawStudy === "iniciar") {
      saveConfig({ petActivity: "study" });
      eventBus.startStudyTimer(false);
      eventBus.broadcast({ type: "pet:activity", payload: { activity: "study" } });
      return "Null Dot colocado em Modo Estudo (study) e cronômetro iniciado.";
    }
    if (rawStudy === "pause" || rawStudy === "pausar") {
      eventBus.pauseStudyTimer();
      return "Cronômetro de estudo do Null Dot pausado.";
    }
    if (rawStudy === "reset" || rawStudy === "zerar") {
      saveConfig({ petActivity: "study" });
      eventBus.resetStudyTimer(true);
      eventBus.broadcast({ type: "pet:activity", payload: { activity: "study" } });
      return "Cronômetro de estudo do Null Dot zerado e reiniciado.";
    }
    if (rawStudy === "stop" || rawStudy === "parar") {
      eventBus.stopStudyTimer();
      saveConfig({ petActivity: "walk" });
      eventBus.broadcast({ type: "pet:activity", payload: { activity: "walk" } });
      return "Estudo encerrado e Null Dot retornou ao modo Andando livre (walk).";
    }
  }

  const rawActivity = typeof input.activity === "string" ? normalizeSearchToken(input.activity).trim() : "";
  if (rawActivity) {
    const cleanedKey = rawActivity.replace(/^modo\s+/, "").trim();
    const resolved = PET_ACTIVITY_ALIASES[cleanedKey];
    if (!resolved) {
      return `Erro: modo do Null Dot desconhecido ("${input.activity}"). Modos válidos: walk (andar), pc (computador), devotional (devocional), prayer (oração), bed (dormir/cama), study (estudo).`;
    }
    const prevActivity = getConfig().petActivity;
    saveConfig({ petActivity: resolved });
    if (resolved === "study") {
      eventBus.startStudyTimer(prevActivity !== "study" && eventBus.getStudyElapsedMs() === 0);
    } else if (prevActivity === "study") {
      eventBus.pauseStudyTimer();
    }
    eventBus.broadcast({ type: "pet:activity", payload: { activity: resolved } });
    return `Mascote Null Dot atualizado para ${PET_ACTIVITY_LABELS[resolved]}.`;
  }

  const rawAction = typeof input.action === "string" ? normalizeSearchToken(input.action).trim() : "";
  if (rawAction) {
    const resolvedAction = PET_ROUTINE_ALIASES[rawAction];
    if (!resolvedAction) {
      return `Erro: ação de rotina desconhecida ("${input.action}"). Use: drink, read, climb, wardrobe, yawn, music, biceps, pushup, watch-movie ou nap.`;
    }
    const currentSkin = getConfig().petSkin;
    if (currentSkin === "null-signal") {
      return "Ações da rotina viva são exclusivas da skin Mini-vnz1nxz (a skin atual Null Signal permanece no modo clássico).";
    }
    const requestedAt = Date.now();
    const id = `ra_agent_${requestedAt}_${++agentRoutineActionSeq}`;
    eventBus.broadcast({
      type: "pet:routine-action",
      payload: { id, action: resolvedAction, source: "agent", requestedAt }
    });
    return `Ação "${resolvedAction}" disparada no mascote Null Dot.`;
  }

  const cur = getConfig().petActivity;
  return `Estado atual do mascote Null Dot: ${PET_ACTIVITY_LABELS[cur]}.`;
}

/**
 * Controla o Modo Não Perturbe nativo do Ubuntu GNOME (show-banners via gsettings/dconf).
 */
export async function toolSystemDnd(action: "on" | "off" | "status" | "toggle" = "status"): Promise<string> {
  const readBanners = async (): Promise<boolean> => {
    const { stdout } = await execFileAsync("gsettings", ["get", "org.gnome.desktop.notifications", "show-banners"], {
      env: process.env,
      timeout: 5000
    });
    return stdout.trim() === "true";
  };

  try {
    const currentBanners = await readBanners();
    if (action === "status") {
      return currentBanners
        ? "Modo Não Perturbe do Ubuntu GNOME está DESATIVADO (notificações visíveis, show-banners=true)."
        : "Modo Não Perturbe do Ubuntu GNOME está ATIVADO (notificações silenciadas, show-banners=false).";
    }

    const targetBanners = action === "on" ? false : action === "off" ? true : !currentBanners;
    await execFileAsync(
      "gsettings",
      ["set", "org.gnome.desktop.notifications", "show-banners", targetBanners ? "true" : "false"],
      { env: process.env, timeout: 5000 }
    );

    const confirmedBanners = await readBanners();
    if (confirmedBanners !== targetBanners) {
      return `Erro: gsettings executou, mas show-banners permaneceu ${confirmedBanners}. Verifique o serviço dconf da sessão GNOME.`;
    }

    return confirmedBanners
      ? "Modo Não Perturbe do Ubuntu GNOME DESATIVADO com sucesso (show-banners=true confirmado)."
      : "Modo Não Perturbe do Ubuntu GNOME ATIVADO com sucesso (show-banners=false confirmado).";
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return `Erro ao controlar Modo Não Perturbe via gsettings: ${msg}`;
  }
}

export function toolSkillRead(name: string): string {
  const safe = path.basename(name.endsWith(".md") ? name : `${name}.md`);
  return fs.readFileSync(path.join(SKILLS_DIR, safe), "utf-8");
}

export function toolSkillSave(name: string, content: string): string {
  const safe = path.basename(name.endsWith(".md") ? name : `${name}.md`);
  const target = path.join(SKILLS_DIR, safe);
  fs.mkdirSync(SKILLS_DIR, { recursive: true });
  fs.writeFileSync(target, content, "utf-8");
  return `Skill salva em ${target}`;
}

export const directTools = {
  fsRead: toolFsRead,
  fsWrite: toolFsWrite,
  fsEdit: toolFsEdit,
  fsAppend: toolFsAppend,
  fsFind: toolFsFind,
  fsList: toolFsList,
  fsSearch: toolFsSearch,
  shellExec: toolShellExec,
  browser: toolBrowser,
  desktopScreenshot: toolDesktopScreenshot,
  desktopInput: toolDesktopInput,
  memorySave: (content: string, category = "geral", importance = 3) => {
    const saved = addMemory(content, category, importance);
    eventBus.broadcast({ type: "memories:updated", payload: { memories: listMemories(80) } });
    return saved;
  },
  memoryDelete: (idOrQuery: string) => {
    const removed = deleteMemoryByQuery(idOrQuery);
    if (removed.length > 0) {
      eventBus.broadcast({ type: "memories:updated", payload: { memories: listMemories(80) } });
    }
    return removed;
  },
  memoryList: () => listMemories(50),
  skillList: toolSkillList,
  skillSummaries: toolSkillSummaries,
  skillRead: toolSkillRead,
  skillSave: toolSkillSave,
  scheduleCreate: (name: string, cronExpr: string, prompt: string) => createSchedule(name, cronExpr, prompt),
  scheduleList: () => listSchedules(),
  scheduleDelete: (id: string) => deleteSchedule(id),
  reminderCreate: (title: string, dueAtMs: number, notes = "") => createReminder(title, dueAtMs, notes),
  reminderList: (includeDone = false) => listReminders(includeDone),
  reminderDelete: (idOrQuery: string) => deleteReminderByQuery(idOrQuery),
  petControl: toolPetControl,
  systemDnd: toolSystemDnd,
  designCreate: (req: DesignRequest) => createOfflineDesign(req)
};
