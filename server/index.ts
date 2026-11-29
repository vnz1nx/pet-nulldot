import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import {
  addMemory,
  createSchedule,
  createThread,
  CUSTOM_ASSETS_DIR,
  deleteMemory,
  deleteSchedule,
  deleteThread,
  getConfig,
  getDb,
  listMemories,
  listMessages,
  listSchedules,
  listThreads,
  loadSecrets,
  saveConfig,
  saveSecrets,
  toggleSchedule,
  type PetActivity
} from "./db.js";
import { eventBus, type PetAnimationState } from "./events.js";
import { getProvidersStatus } from "./providers/router.js";
import { getBonsaiRuntimeStatus, stopBonsaiServer } from "./providers/bonsaiLocal.js";
import { listPendingApprovals, resolveApproval } from "./agent/approvals.js";
import { runAgentTurn } from "./agent/loop.js";
import { directTools, getSystemCapabilities, getTailscaleIp } from "./agent/tools.js";
import { reloadSchedules } from "./scheduler.js";

export const SERVER_PORT = 3847;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

function isLocalhostAddress(addr?: string): boolean {
  if (!addr) return false;
  return addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1";
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf-8").trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Null-Token",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS"
  });
  res.end(JSON.stringify(data));
}

export interface StartedServer {
  port: number;
  close: () => Promise<void>;
}

export async function startDotServer(staticDistDir: string): Promise<StartedServer> {
  getDb();
  loadSecrets();
  reloadSchedules();

  const clients = new Set<WebSocket>();

  const server = http.createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      sendJson(res, 204, {});
      return;
    }

    const urlObj = new URL(req.url ?? "/", `http://localhost:${SERVER_PORT}`);
    const pathname = urlObj.pathname;

    // Proteção para acessos remotos (Tailscale / LAN): exige token pareado
    const isLocal = isLocalhostAddress(req.socket.remoteAddress);
    if (!isLocal && pathname.startsWith("/api/")) {
      const secrets = loadSecrets();
      const token =
        req.headers["x-null-token"]?.toString() ||
        req.headers.authorization?.replace(/^Bearer\s+/i, "") ||
        urlObj.searchParams.get("token") ||
        "";
      if (!token || token !== secrets.remoteToken) {
        sendJson(res, 401, { error: "Token remoto inválido. Informe o token exibido no painel desktop." });
        return;
      }
    }

    try {
      if (pathname === "/api/health" && req.method === "GET") {
        const [providers, capabilities, tailscaleIp] = await Promise.all([
          getProvidersStatus(),
          getSystemCapabilities(),
          getTailscaleIp()
        ]);
        const secrets = loadSecrets();
        sendJson(res, 200, {
          ok: true,
          pet: eventBus.getPetState(),
          studyTimer: eventBus.getStudyTimer(),
          bonsai: getBonsaiRuntimeStatus(),
          providers,
          capabilities,
          config: getConfig(),
          remote: {
            tailscaleIp,
            port: SERVER_PORT,
            url: tailscaleIp ? `http://${tailscaleIp}:${SERVER_PORT}/?token=${secrets.remoteToken}` : null,
            token: isLocal ? secrets.remoteToken : "***"
          },
          secretsConfigured: {
            openai: Boolean(secrets.openaiApiKey),
            gemini: Boolean(secrets.geminiApiKey),
            anthropic: Boolean(secrets.anthropicApiKey),
            openrouter: Boolean(secrets.openrouterApiKey)
          },
          approvals: listPendingApprovals()
        });
        return;
      }

      if (pathname === "/api/config" && req.method === "PUT") {
        const body = await readJsonBody(req);
        const updated = saveConfig(body);
        eventBus.broadcast({
          type: "pet:config",
          payload: { petWalking: updated.petWalking, petSkin: updated.petSkin, petActivity: updated.petActivity }
        });
        sendJson(res, 200, { config: updated });
        return;
      }

      if (pathname === "/api/secrets" && req.method === "PUT") {
        if (!isLocal) {
          sendJson(res, 403, { error: "Chaves só podem ser alteradas localmente no notebook." });
          return;
        }
        const body = await readJsonBody(req);
        const next = saveSecrets({
          openaiApiKey: typeof body.openaiApiKey === "string" ? body.openaiApiKey : undefined,
          geminiApiKey: typeof body.geminiApiKey === "string" ? body.geminiApiKey : undefined,
          anthropicApiKey: typeof body.anthropicApiKey === "string" ? body.anthropicApiKey : undefined,
          openrouterApiKey: typeof body.openrouterApiKey === "string" ? body.openrouterApiKey : undefined
        });
        sendJson(res, 200, {
          ok: true,
          secretsConfigured: {
            openai: Boolean(next.openaiApiKey),
            gemini: Boolean(next.geminiApiKey),
            anthropic: Boolean(next.anthropicApiKey),
            openrouter: Boolean(next.openrouterApiKey)
          }
        });
        return;
      }

      if (pathname === "/api/threads" && req.method === "GET") {
        sendJson(res, 200, { threads: listThreads() });
        return;
      }

      if (pathname === "/api/threads" && req.method === "POST") {
        const body = await readJsonBody(req);
        const t = createThread(typeof body.title === "string" ? body.title : "Nova conversa");
        sendJson(res, 201, { thread: t });
        return;
      }

      if (pathname.startsWith("/api/threads/") && req.method === "DELETE") {
        const id = pathname.split("/")[3];
        deleteThread(id);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.startsWith("/api/threads/") && pathname.endsWith("/messages") && req.method === "GET") {
        const id = pathname.split("/")[3];
        sendJson(res, 200, { messages: listMessages(id) });
        return;
      }

      if (pathname === "/api/chat" && req.method === "POST") {
        const body = await readJsonBody(req);
        const threadId = typeof body.threadId === "string" ? body.threadId : createThread().id;
        const message = String(body.message ?? "").trim();
        if (!message) {
          sendJson(res, 400, { error: "Mensagem vazia." });
          return;
        }
        const override = body.override as Parameters<typeof runAgentTurn>[0]["override"];
        const output = await runAgentTurn({
          threadId,
          userText: message,
          override,
          onScheduleChanged: reloadSchedules
        });
        sendJson(res, 200, { threadId, ...output });
        return;
      }

      if (pathname === "/api/pet/state" && req.method === "POST") {
        const body = await readJsonBody(req);
        eventBus.setPetState(
          (body.state as PetAnimationState) ?? "idle",
          typeof body.bubble === "string" ? body.bubble : undefined
        );
        sendJson(res, 200, { pet: eventBus.getPetState() });
        return;
      }

      if (pathname === "/api/pet/activity" && req.method === "POST") {
        const body = await readJsonBody(req);
        const raw = typeof body.activity === "string" ? body.activity : "";
        const validActivities: ReadonlySet<string> = new Set(["walk", "pc", "devotional", "prayer", "bed", "study"]);
        if (!validActivities.has(raw)) {
          sendJson(res, 400, { error: "Atividade inválida. Use: walk, pc, devotional, prayer, bed ou study." });
          return;
        }
        const activity = raw as PetActivity;
        const prevActivity = getConfig().petActivity;
        const updated = saveConfig({ petActivity: activity });
        if (activity === "study") {
          eventBus.startStudyTimer(prevActivity !== "study" && eventBus.getStudyElapsedMs() === 0);
        } else if (prevActivity === "study") {
          eventBus.pauseStudyTimer();
        }
        eventBus.broadcast({ type: "pet:activity", payload: { activity } });
        sendJson(res, 200, { ok: true, activity, config: updated, studyTimer: eventBus.getStudyTimer() });
        return;
      }

      if (pathname === "/api/pet/study" && req.method === "POST") {
        const body = await readJsonBody(req);
        const action = typeof body.action === "string" ? body.action : "toggle";
        if (action === "start") {
          const reset = Boolean(body.reset);
          saveConfig({ petActivity: "study" });
          const timer = eventBus.startStudyTimer(reset);
          eventBus.broadcast({ type: "pet:activity", payload: { activity: "study" } });
          sendJson(res, 200, { ok: true, action, studyTimer: timer, activity: "study" });
          return;
        }
        if (action === "pause") {
          const timer = eventBus.pauseStudyTimer();
          sendJson(res, 200, { ok: true, action, studyTimer: timer });
          return;
        }
        if (action === "toggle") {
          saveConfig({ petActivity: "study" });
          const timer = eventBus.toggleStudyTimer();
          sendJson(res, 200, { ok: true, action, studyTimer: timer });
          return;
        }
        if (action === "reset") {
          saveConfig({ petActivity: "study" });
          const timer = eventBus.resetStudyTimer(true);
          eventBus.broadcast({ type: "pet:activity", payload: { activity: "study" } });
          sendJson(res, 200, { ok: true, action, studyTimer: timer, activity: "study" });
          return;
        }
        if (action === "stop") {
          const { totalMs, timer } = eventBus.stopStudyTimer();
          saveConfig({ petActivity: "walk" });
          eventBus.broadcast({ type: "pet:activity", payload: { activity: "walk" } });
          sendJson(res, 200, { ok: true, action, totalMs, studyTimer: timer, activity: "walk" });
          return;
        }
        sendJson(res, 400, { error: "Ação inválida. Use: start, pause, toggle, reset ou stop." });
        return;
      }

      if (pathname === "/api/pet/sync-copy" && req.method === "POST") {
        // Procura primeiro na pasta organizada dentro do projeto, com fallback para a antiga pasta na Área de Trabalho
        const projectRoot = path.resolve(staticDistDir, "..");
        const candidateSources = [
          path.join(projectRoot, "acervo-personagens", "Mini-vnz1nxz - Comparação"),
          path.join(os.homedir(), "Documentos", "Projetos", "null-dot", "acervo-personagens", "Mini-vnz1nxz - Comparação"),
          path.join(os.homedir(), "Área de trabalho", "Mini-vnz1nxz - Comparação")
        ];
        const srcDir = candidateSources.find((dir) => fs.existsSync(dir));
        if (!srcDir) {
          sendJson(res, 404, { error: `Pasta de origem não encontrada em: ${candidateSources[0]}` });
          return;
        }

        const customMiniDir = path.join(CUSTOM_ASSETS_DIR, "mini-vnz1nxz");
        fs.mkdirSync(customMiniDir, { recursive: true });

        // Quando instalado em /opt/null-dot (somente leitura), atualiza ~/.null-dot/custom-assets sem falhar
        const writableProject = (() => {
          try {
            fs.accessSync(projectRoot, fs.constants.W_OK);
            return true;
          } catch {
            return false;
          }
        })();

        const copyDir = path.join(projectRoot, "assets", "mini-vnz1nxz-copia");
        const pubDir = path.join(projectRoot, "public", "assets", "mini-vnz1nxz");
        const distAssetsDir = path.join(staticDistDir, "assets", "mini-vnz1nxz");
        if (writableProject) {
          fs.mkdirSync(copyDir, { recursive: true });
          fs.mkdirSync(pubDir, { recursive: true });
          fs.mkdirSync(distAssetsDir, { recursive: true });
        }

        const copied: string[] = [];
        for (const name of fs.readdirSync(srcDir)) {
          const srcPath = path.join(srcDir, name);
          if (!fs.statSync(srcPath).isFile()) continue;
          if (name.endsWith(".png") || name.endsWith(".webp")) {
            fs.copyFileSync(srcPath, path.join(customMiniDir, name));
          }
          if (writableProject) {
            fs.copyFileSync(srcPath, path.join(copyDir, name));
            if (name.endsWith(".png") || name.endsWith(".webp")) {
              fs.copyFileSync(srcPath, path.join(pubDir, name));
              fs.copyFileSync(srcPath, path.join(distAssetsDir, name));
            }
          }
          copied.push(name);
        }
        const version = Date.now();
        eventBus.broadcast({ type: "pet:assets-synced", payload: { version, copied } });
        sendJson(res, 200, { ok: true, version, copied });
        return;
      }

      if (pathname === "/api/approvals" && req.method === "GET") {
        sendJson(res, 200, { approvals: listPendingApprovals() });
        return;
      }

      if (pathname.startsWith("/api/approvals/") && req.method === "POST") {
        const id = pathname.split("/")[3];
        const body = await readJsonBody(req);
        const ok = resolveApproval(id, Boolean(body.approved));
        sendJson(res, ok ? 200 : 404, { ok });
        return;
      }

      if (pathname === "/api/memories" && req.method === "GET") {
        sendJson(res, 200, { memories: listMemories(80) });
        return;
      }

      if (pathname === "/api/memories" && req.method === "POST") {
        const body = await readJsonBody(req);
        const m = addMemory(
          String(body.content ?? ""),
          String(body.category ?? "geral"),
          Number(body.importance ?? 3)
        );
        sendJson(res, 201, { memory: m });
        return;
      }

      if (pathname.startsWith("/api/memories/") && req.method === "DELETE") {
        deleteMemory(pathname.split("/")[3]);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/skills" && req.method === "GET") {
        const names = directTools.skillList();
        const skills = names.map((name) => ({ name, content: directTools.skillRead(name) }));
        sendJson(res, 200, { skills });
        return;
      }

      if (pathname === "/api/skills" && req.method === "POST") {
        const body = await readJsonBody(req);
        const msg = directTools.skillSave(String(body.name ?? "nova-skill.md"), String(body.content ?? ""));
        sendJson(res, 201, { ok: true, message: msg });
        return;
      }

      if (pathname === "/api/schedules" && req.method === "GET") {
        sendJson(res, 200, { schedules: listSchedules() });
        return;
      }

      if (pathname === "/api/schedules" && req.method === "POST") {
        const body = await readJsonBody(req);
        const s = createSchedule(String(body.name ?? "Rotina"), String(body.cron_expr ?? "0 9 * * *"), String(body.prompt ?? ""));
        reloadSchedules();
        sendJson(res, 201, { schedule: s });
        return;
      }

      if (pathname.startsWith("/api/schedules/") && req.method === "PATCH") {
        const id = pathname.split("/")[3];
        const body = await readJsonBody(req);
        toggleSchedule(id, Boolean(body.enabled));
        reloadSchedules();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.startsWith("/api/schedules/") && req.method === "DELETE") {
        deleteSchedule(pathname.split("/")[3]);
        reloadSchedules();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === "/api/bonsai/sleep" && req.method === "POST") {
        await stopBonsaiServer("manual-ui");
        sendJson(res, 200, { ok: true, bonsai: getBonsaiRuntimeStatus() });
        return;
      }

      if (pathname === "/api/tools/screenshot" && req.method === "POST") {
        const shot = await directTools.desktopScreenshot();
        sendJson(res, 200, { path: shot.path, dataUrl: `data:image/png;base64,${shot.base64}` });
        return;
      }

      // Servir frontend estático (priorizando assets sincronizados pelo usuário em ~/.null-dot/custom-assets/)
      const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      if (relPath.startsWith("assets/")) {
        const customRel = relPath.slice("assets/".length);
        const customCandidate = path.resolve(CUSTOM_ASSETS_DIR, customRel);
        if (
          customCandidate.startsWith(CUSTOM_ASSETS_DIR) &&
          fs.existsSync(customCandidate) &&
          fs.statSync(customCandidate).isFile()
        ) {
          const ext = path.extname(customCandidate).toLowerCase();
          res.writeHead(200, { "Content-Type": MIME[ext] ?? "application/octet-stream" });
          fs.createReadStream(customCandidate).pipe(res);
          return;
        }
      }
      const candidate = path.resolve(staticDistDir, relPath);
      if (candidate.startsWith(staticDistDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        const ext = path.extname(candidate).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME[ext] ?? "application/octet-stream" });
        fs.createReadStream(candidate).pipe(res);
        return;
      }
      const indexHtml = path.join(staticDistDir, "index.html");
      if (fs.existsSync(indexHtml)) {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        fs.createReadStream(indexHtml).pipe(res);
        return;
      }
      sendJson(res, 404, { error: "Não encontrado" });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  const wss = new WebSocketServer({ server, path: "/ws" });
  wss.on("connection", (ws, req) => {
    const isLocal = isLocalhostAddress(req.socket.remoteAddress);
    if (!isLocal) {
      const urlObj = new URL(req.url ?? "/ws", `http://localhost:${SERVER_PORT}`);
      const token = urlObj.searchParams.get("token") ?? "";
      if (token !== loadSecrets().remoteToken) {
        ws.close(1008, "Unauthorized");
        return;
      }
    }
    clients.add(ws);
    ws.send(JSON.stringify({ type: "pet:state", payload: eventBus.getPetState() }));
    ws.send(JSON.stringify({ type: "pet:study", payload: eventBus.getStudyTimer() }));
    ws.send(JSON.stringify({ type: "bonsai:status", payload: getBonsaiRuntimeStatus() }));
    ws.on("close", () => clients.delete(ws));
  });

  const onEvent = (evt: unknown) => {
    const raw = JSON.stringify(evt);
    for (const c of clients) {
      if (c.readyState === 1) c.send(raw);
    }
  };
  eventBus.on("event", onEvent);

  const cfg = getConfig();
  const bindHost = cfg.remoteEnabled ? "0.0.0.0" : "127.0.0.1";
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(SERVER_PORT, bindHost, () => resolve());
  });

  return {
    port: SERVER_PORT,
    close: async () => {
      eventBus.off("event", onEvent);
      await stopBonsaiServer("server-shutdown");
      wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  };
}
