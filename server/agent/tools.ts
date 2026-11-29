import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { chromium, type Browser, type Page } from "playwright-core";
import {
  addMemory,
  createSchedule,
  deleteSchedule,
  getConfig,
  listMemories,
  listSchedules,
  SKILLS_DIR
} from "../db.js";
import { requestApproval } from "./approvals.js";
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

function resolveUserPath(inputPath: string): string {
  if (inputPath.startsWith("~")) {
    return path.join(os.homedir(), inputPath.slice(1));
  }
  return path.resolve(inputPath);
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
  const target = resolveUserPath(filePath);
  const content = fs.readFileSync(target, "utf-8");
  if (content.length > maxChars) {
    return `${content.slice(0, maxChars)}\n...[truncado: ${content.length} caracteres totais]`;
  }
  return content;
}

export async function toolFsWrite(filePath: string, content: string): Promise<string> {
  const target = resolveUserPath(filePath);
  const cfg = getConfig();
  if (cfg.requireApprovalDestructive && fs.existsSync(target)) {
    const ok = await requestApproval("Sobrescrever arquivo", target);
    if (!ok) return "Ação cancelada pelo usuário.";
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, "utf-8");
  return `Arquivo salvo em ${target} (${content.length} bytes).`;
}

export function toolFsList(dirPath: string): string {
  const target = resolveUserPath(dirPath);
  const entries = fs.readdirSync(target, { withFileTypes: true }).slice(0, 120);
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
      // Sandbox leve com bubblewrap: /usr, /lib, /bin somente leitura e $HOME montado normalmente
      child = spawn(
        bwrapPath,
        [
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
          "--bind",
          os.homedir(),
          os.homedir(),
          "--tmpfs",
          "/tmp",
          "--dev",
          "/dev",
          "--proc",
          "/proc",
          "--chdir",
          workDir,
          "bash",
          "-lc",
          command
        ],
        { env: process.env }
      );
    } else {
      child = spawn("bash", ["-lc", command], { cwd: workDir, env: process.env });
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
}): Promise<string> {
  const cfg = getConfig();
  if (cfg.requireApprovalDestructive) {
    const ok = await requestApproval("Controlar mouse/teclado (Desktop)", JSON.stringify(action));
    if (!ok) return "Controle de desktop recusado pelo usuário.";
  }

  if (action.op === "move" && action.x !== undefined && action.y !== undefined) {
    await execFileAsync("ydotool", ["mousemove", "--absolute", "-x", String(action.x), "-y", String(action.y)]);
    return `Cursor movido para (${action.x}, ${action.y}).`;
  }
  if (action.op === "click") {
    if (action.x !== undefined && action.y !== undefined) {
      await execFileAsync("ydotool", ["mousemove", "--absolute", "-x", String(action.x), "-y", String(action.y)]);
    }
    await execFileAsync("ydotool", ["click", "0xC0"]);
    return "Clique esquerdo executado via ydotool.";
  }
  if (action.op === "type" && action.text) {
    // Usa wl-copy + Ctrl+V para preservar acentuação ABNT2 perfeitamente no Wayland
    await new Promise<void>((resolve, reject) => {
      const p = spawn("wl-copy", []);
      p.on("error", reject);
      p.on("close", () => resolve());
      p.stdin.write(action.text);
      p.stdin.end();
    });
    await execFileAsync("ydotool", ["key", "29:1", "47:1", "47:0", "29:0"]);
    return `Texto colado via wl-copy + Ctrl+V (${action.text.length} chars).`;
  }
  if (action.op === "key" && action.key) {
    await execFileAsync("ydotool", ["key", action.key]);
    return `Tecla enviada: ${action.key}`;
  }
  return "Parâmetros inválidos para desktop_input.";
}

export function toolSkillList(): string[] {
  if (!fs.existsSync(SKILLS_DIR)) return [];
  return fs.readdirSync(SKILLS_DIR).filter((f) => f.endsWith(".md"));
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
  fsList: toolFsList,
  fsSearch: toolFsSearch,
  shellExec: toolShellExec,
  browser: toolBrowser,
  desktopScreenshot: toolDesktopScreenshot,
  desktopInput: toolDesktopInput,
  memorySave: (content: string, category = "geral", importance = 3) => addMemory(content, category, importance),
  memoryList: () => listMemories(50),
  skillList: toolSkillList,
  skillRead: toolSkillRead,
  skillSave: toolSkillSave,
  scheduleCreate: (name: string, cronExpr: string, prompt: string) => createSchedule(name, cronExpr, prompt),
  scheduleList: () => listSchedules(),
  scheduleDelete: (id: string) => deleteSchedule(id)
};
