import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, getConfig } from "../db.js";
import { eventBus } from "../events.js";
import type { ChatMessage, LLMResponse, StreamCallback } from "./types.js";

export const BONSAI_DIR = path.join(DATA_DIR, "bonsai");
export const BONSAI_BIN_DIR = path.join(BONSAI_DIR, "bin", "current");
export const BONSAI_SERVER_BIN = path.join(BONSAI_BIN_DIR, "llama-server");
export const BONSAI_MODELS_DIR = path.join(BONSAI_DIR, "models");
export const BONSAI_MODEL_FILE = "Ternary-Bonsai-2-9B-PTQ1_0.gguf";
export const BONSAI_MMPROJ_FILE = "Ternary-Bonsai-2-9B-mmproj-Q8_0.gguf";
export const BONSAI_MODEL_PATH = path.join(BONSAI_MODELS_DIR, BONSAI_MODEL_FILE);
export const BONSAI_MMPROJ_PATH = path.join(BONSAI_MODELS_DIR, BONSAI_MMPROJ_FILE);
export const BONSAI_PORT = 3848;
export const BONSAI_MODEL_ID = "ternary-bonsai-2-9b";

export interface BonsaiRuntimeStatus {
  installed: boolean;
  visionAvailable: boolean;
  state: "sleeping" | "starting" | "awake";
  visionLoaded: boolean;
  pid: number | null;
  port: number;
  idleTimeoutSec: number;
  idleExpiresAt: number | null;
  lastTokPerSec: number | null;
  lastBootMs: number | null;
}

let serverProc: ChildProcess | null = null;
let serverState: "sleeping" | "starting" | "awake" = "sleeping";
let visionLoaded = false;
let idleTimer: NodeJS.Timeout | null = null;
let idleExpiresAt: number | null = null;
let bootPromise: Promise<void> | null = null;
let activeRequests = 0;
let lastTokPerSec: number | null = null;
let lastBootMs: number | null = null;
let recentStderr = "";

function broadcastStatus(): void {
  eventBus.broadcast({ type: "bonsai:status", payload: getBonsaiRuntimeStatus() });
}

export function isBonsaiInstalled(): boolean {
  return fs.existsSync(BONSAI_SERVER_BIN) && fs.existsSync(BONSAI_MODEL_PATH);
}

export function getBonsaiRuntimeStatus(): BonsaiRuntimeStatus {
  const cfg = getConfig();
  return {
    installed: isBonsaiInstalled(),
    visionAvailable: fs.existsSync(BONSAI_MMPROJ_PATH),
    state: serverState,
    visionLoaded,
    pid: serverProc?.pid ?? null,
    port: BONSAI_PORT,
    idleTimeoutSec: cfg.bonsaiIdleSec,
    idleExpiresAt,
    lastTokPerSec,
    lastBootMs
  };
}

function clearIdleTimer(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  idleExpiresAt = null;
}

function scheduleIdleShutdown(): void {
  clearIdleTimer();
  if (!serverProc || serverState !== "awake" || activeRequests > 0) return;

  const idleSec = getConfig().bonsaiIdleSec;
  // Quando configurado para 0s, o turno do agente desliga ao finalizar a resposta
  if (idleSec <= 0) return;

  const ms = idleSec * 1000;
  idleExpiresAt = Date.now() + ms;
  broadcastStatus();

  idleTimer = setTimeout(() => {
    if (activeRequests === 0) {
      void stopBonsaiServer("idle-timeout");
    }
  }, ms);
}

export async function stopBonsaiServer(_reason = "manual"): Promise<void> {
  clearIdleTimer();
  const proc = serverProc;
  serverProc = null;
  serverState = "sleeping";
  visionLoaded = false;
  bootPromise = null;
  broadcastStatus();

  if (!proc) return;

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const killTimer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {
        // processo já encerrado
      }
      finish();
    }, 3500);

    proc.once("close", () => {
      clearTimeout(killTimer);
      finish();
    });

    try {
      proc.kill("SIGTERM");
    } catch {
      clearTimeout(killTimer);
      finish();
    }
  });
}

export async function finishBonsaiTurnIfImmediate(): Promise<void> {
  if (serverProc && activeRequests === 0 && getConfig().bonsaiIdleSec <= 0) {
    await stopBonsaiServer("immediate-after-turn");
  }
}

async function isServerHealthy(): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 900);
    const res = await fetch(`http://127.0.0.1:${BONSAI_PORT}/health`, { signal: ctrl.signal });
    clearTimeout(t);
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureBonsaiAwake(needsVision: boolean): Promise<void> {
  if (!isBonsaiInstalled()) {
    throw new Error(
      `Modelo local Bonsai não encontrado em ${BONSAI_MODEL_PATH}. Verifique ~/.null-dot/bonsai/.`
    );
  }

  const canUseVision = needsVision && fs.existsSync(BONSAI_MMPROJ_PATH);
  clearIdleTimer();

  if (serverProc && serverState === "awake") {
    if (canUseVision && !visionLoaded) {
      // Reinicia com projetor multimodal sob demanda apenas quando chega imagem
      await stopBonsaiServer("reload-with-vision");
    } else if (await isServerHealthy()) {
      return;
    } else {
      await stopBonsaiServer("unhealthy");
    }
  }

  if (bootPromise) {
    await bootPromise;
    if (canUseVision && !visionLoaded) {
      await stopBonsaiServer("reload-with-vision");
    } else {
      return;
    }
  }

  bootPromise = (async () => {
    const t0 = Date.now();
    serverState = "starting";
    recentStderr = "";
    broadcastStatus();
    eventBus.setPetState("running", canUseVision ? "Acordando visão local..." : "Acordando IA local...");

    const isMtpModel = /-mtp-/i.test(path.basename(BONSAI_MODEL_PATH));
    const args = [
      "-m",
      BONSAI_MODEL_PATH,
      ...(canUseVision ? ["--mmproj", BONSAI_MMPROJ_PATH, "--image-min-tokens", "1024"] : []),
      "--host",
      "127.0.0.1",
      "--port",
      String(BONSAI_PORT),
      "-ngl",
      "99",
      "-fa",
      "on",
      "-c",
      "16384",
      "-np",
      "1",
      "--cache-type-k",
      "q8_0",
      "--cache-type-v",
      "q8_0",
      "--reasoning-budget",
      "512",
      ...(isMtpModel
        ? ["--spec-type", "draft-mtp", "--spec-draft-n-max", "2", "--spec-draft-n-min", "0", "--spec-draft-p-min", "0"]
        : [])
    ];

    const env = {
      ...process.env,
      LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH
        ? `${BONSAI_BIN_DIR}:${process.env.LD_LIBRARY_PATH}`
        : BONSAI_BIN_DIR
    };

    const child = spawn(BONSAI_SERVER_BIN, args, {
      cwd: BONSAI_DIR,
      env,
      stdio: ["ignore", "ignore", "pipe"]
    });

    serverProc = child;
    visionLoaded = canUseVision;

    child.stderr?.on("data", (chunk: Buffer) => {
      recentStderr = (recentStderr + chunk.toString("utf-8")).slice(-2500);
    });

    child.once("close", () => {
      if (serverProc === child) {
        serverProc = null;
        serverState = "sleeping";
        visionLoaded = false;
        clearIdleTimer();
        broadcastStatus();
      }
    });

    const deadline = Date.now() + 40_000;
    while (Date.now() < deadline) {
      if (serverProc !== child || child.exitCode !== null) {
        throw new Error(`Falha ao iniciar llama-server local: ${recentStderr.slice(-500) || "processo encerrou"}`);
      }
      if (await isServerHealthy()) {
        lastBootMs = Date.now() - t0;
        serverState = "awake";
        broadcastStatus();
        return;
      }
      await new Promise((r) => setTimeout(r, 200));
    }

    await stopBonsaiServer("boot-timeout");
    throw new Error("Timeout ao carregar o modelo Bonsai na GPU RTX 2050.");
  })();

  try {
    await bootPromise;
  } finally {
    bootPromise = null;
  }
}

function shouldEnableThinking(messages: ChatMessage[], mode: "auto" | "on" | "off"): boolean {
  if (mode === "on") return true;
  if (mode === "off") return false;

  const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
  // Retry interno de sistema deve ser rápido e obediente sem gastar thinking
  if (lastUser.startsWith("[SISTEMA]")) {
    return false;
  }
  // Na consolidação pós-ferramenta, ativa thinking se houve erro, ausência ou ambiguidade para o modelo se recuperar
  if (lastUser.startsWith("[RESULTADO DA FERRAMENTA")) {
    return /(?:\[exit [1-9]\d*\]|\bErro:|N[aã]o encontrei|N[aã]o consegui|Encontrei mais de um)/i.test(lastUser);
  }
  if (lastUser.length > 160) return true;
  return /(bug|consert|arrum|trav|lent|por que|porque|analis|script|código|codigo|crie um|refator|corrig|diagnostic|erro)/i.test(
    lastUser
  );
}

function stripResidualThinkTags(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

async function requestBonsaiCompletion(
  model: string,
  formattedMessages: unknown[],
  enableThinking: boolean,
  maxTokens: number,
  onStream?: StreamCallback
): Promise<{ content: string; reasoning?: string }> {
  // Perfis oficiais de amostragem da PrismML para Qwen3.5 / Ternary-Bonsai-2-9B
  const sampling = enableThinking
    ? {
        temperature: 1.0,
        top_p: 0.95,
        top_k: 20,
        min_p: 0,
        presence_penalty: 1.0,
        repeat_penalty: 1.0,
        repeat_last_n: 64,
        max_tokens: maxTokens
      }
    : {
        temperature: 0.7,
        top_p: 0.8,
        top_k: 20,
        min_p: 0,
        presence_penalty: 1.5,
        repeat_penalty: 1.0,
        repeat_last_n: 64,
        max_tokens: maxTokens
      };

  const useStream = Boolean(onStream);
  const res = await fetch(`http://127.0.0.1:${BONSAI_PORT}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages: formattedMessages,
      ...sampling,
      cache_prompt: true,
      stream: useStream,
      ...(useStream ? { stream_options: { include_usage: true } } : {}),
      chat_template_kwargs: { enable_thinking: enableThinking }
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`[bonsai-local] HTTP ${res.status}: ${errText.slice(0, 400)}`);
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (!useStream || !contentType.includes("text/event-stream") || !res.body) {
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
      timings?: { predicted_per_second?: number };
    };

    if (typeof data.timings?.predicted_per_second === "number" && data.timings.predicted_per_second > 0) {
      lastTokPerSec = Math.round(data.timings.predicted_per_second * 10) / 10;
      broadcastStatus();
    }

    const msg = data.choices?.[0]?.message;
    const content = stripResidualThinkTags(msg?.content ?? "");
    const reasoning = msg?.reasoning_content?.trim() || undefined;
    if (onStream) {
      if (reasoning) onStream({ reasoning });
      if (content) onStream({ content });
    }
    return { content, reasoning };
  }

  // Leitura SSE em tempo real do llama-server
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let rawContent = "";
  let reasoningAcc = "";
  let inInlineThink = false;
  let firstTokenAt: number | null = null;
  let completionTokens = 0;
  let gotOfficialTps = false;

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === "[DONE]") return;

    try {
      const chunk = JSON.parse(payload) as {
        choices?: Array<{ delta?: { content?: string; reasoning_content?: string } }>;
        timings?: { predicted_per_second?: number };
        usage?: { completion_tokens?: number };
      };

      if (typeof chunk.timings?.predicted_per_second === "number" && chunk.timings.predicted_per_second > 0) {
        lastTokPerSec = Math.round(chunk.timings.predicted_per_second * 10) / 10;
        gotOfficialTps = true;
      }
      if (typeof chunk.usage?.completion_tokens === "number" && chunk.usage.completion_tokens > 0) {
        completionTokens = chunk.usage.completion_tokens;
      }

      const delta = chunk.choices?.[0]?.delta;
      if (!delta) return;

      if (typeof delta.reasoning_content === "string" && delta.reasoning_content.length > 0) {
        if (firstTokenAt === null) firstTokenAt = Date.now();
        reasoningAcc += delta.reasoning_content;
        onStream?.({ reasoning: delta.reasoning_content });
      }

      if (typeof delta.content === "string" && delta.content.length > 0) {
        if (firstTokenAt === null) firstTokenAt = Date.now();
        rawContent += delta.content;

        // Trata possível tag <think> inline caso o template não separe em reasoning_content
        let piece = delta.content;
        while (piece.length > 0) {
          if (inInlineThink) {
            const closeIdx = piece.indexOf("</think>");
            if (closeIdx === -1) {
              reasoningAcc += piece;
              onStream?.({ reasoning: piece });
              break;
            }
            const thinkPart = piece.slice(0, closeIdx);
            if (thinkPart) {
              reasoningAcc += thinkPart;
              onStream?.({ reasoning: thinkPart });
            }
            inInlineThink = false;
            piece = piece.slice(closeIdx + "</think>".length);
          } else {
            const openIdx = piece.indexOf("<think>");
            if (openIdx === -1) {
              onStream?.({ content: piece });
              break;
            }
            const before = piece.slice(0, openIdx);
            if (before) onStream?.({ content: before });
            inInlineThink = true;
            piece = piece.slice(openIdx + "<think>".length);
          }
        }
      }
    } catch {
      // ignora chunk JSON incompleto/keepalive
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        processLine(line);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split("\n")) {
        processLine(line);
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (!gotOfficialTps && completionTokens > 4 && firstTokenAt !== null) {
    const elapsedSec = Math.max(0.1, (Date.now() - firstTokenAt) / 1000);
    lastTokPerSec = Math.round((completionTokens / elapsedSec) * 10) / 10;
  }
  if (lastTokPerSec !== null) {
    broadcastStatus();
  }

  const content = stripResidualThinkTags(rawContent);
  const reasoning = reasoningAcc.trim() || undefined;
  return { content, reasoning };
}

function isLocalConnectionError(err: unknown): boolean {
  const msg = (err instanceof Error ? `${err.message} ${String((err as { cause?: unknown }).cause ?? "")}` : String(err)).toLowerCase();
  return /(fetch failed|econnrefused|econnreset|socket|terminated|und_err|networkerror|http 502|http 503)/i.test(msg);
}

export async function callBonsaiLocal(params: {
  model?: string;
  messages: ChatMessage[];
  onStream?: StreamCallback;
  forceThinking?: boolean;
}): Promise<LLMResponse & { reasoning?: string }> {
  const cfg = getConfig();
  const hasImage = params.messages.some((m) => Boolean(m.imageBase64));
  const started = Date.now();

  activeRequests++;
  clearIdleTimer();
  try {
    await ensureBonsaiAwake(hasImage);
    eventBus.setPetState("running", "Pensando offline...");

    const enableThinking =
      params.forceThinking !== undefined
        ? params.forceThinking
        : shouldEnableThinking(params.messages, cfg.bonsaiThinking);

    const formattedMessages = params.messages.map((m) => {
      if (m.imageBase64 && m.role === "user") {
        return {
          role: m.role,
          content: [
            { type: "text", text: m.content },
            {
              type: "image_url",
              image_url: { url: `data:${m.imageMimeType ?? "image/png"};base64,${m.imageBase64}` }
            }
          ]
        };
      }
      return { role: m.role, content: m.content };
    });

    const targetModel = params.model || BONSAI_MODEL_ID;
    const lastUserText = [...params.messages].reverse().find((m) => m.role === "user")?.content ?? "";
    const needsLongOutput = /(apresenta[cç][aã]o|slides?|deck|design|canva|post|story|banner|cartaz|c[oó]digo|script|relat[oó]rio)/i.test(
      lastUserText
    );
    const maxTokens = needsLongOutput ? 3584 : 2048;

    const runWithReconnect = async (thinking: boolean) => {
      try {
        return await requestBonsaiCompletion(targetModel, formattedMessages, thinking, maxTokens, params.onStream);
      } catch (err) {
        if (!isLocalConnectionError(err)) throw err;
        // Recupera automaticamente se o llama-server local caiu ou resetou o socket no meio do turno
        if (!(await isServerHealthy())) {
          await stopBonsaiServer("fetch-failed-recovery");
        }
        await ensureBonsaiAwake(hasImage);
        return await requestBonsaiCompletion(targetModel, formattedMessages, thinking, maxTokens, params.onStream);
      }
    };

    let out = await runWithReconnect(enableThinking);

    // Fallback de segurança caso o orçamento de thinking esgote sem emitir resposta final
    if (!out.content && enableThinking) {
      const retry = await runWithReconnect(false);
      out = { content: retry.content, reasoning: out.reasoning };
    }

    return {
      provider: "bonsai-local",
      model: BONSAI_MODEL_ID,
      content: out.content,
      reasoning: out.reasoning,
      latencyMs: Date.now() - started
    };
  } finally {
    activeRequests = Math.max(0, activeRequests - 1);
    scheduleIdleShutdown();
  }
}

process.once("exit", () => {
  if (serverProc) {
    try {
      serverProc.kill("SIGTERM");
    } catch {
      // ignora no encerramento
    }
  }
});
