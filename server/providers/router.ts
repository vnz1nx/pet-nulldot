import fs from "node:fs";
import { getConfig, loadSecrets, type ModelConfig, type ProviderId } from "../db.js";
import type { ChatMessage, LLMResponse, ProviderStatus, StreamCallback } from "./types.js";
import { callOpenAICompatible } from "./openai.js";
import { callGemini } from "./gemini.js";
import { callAnthropic } from "./anthropic.js";
import { callCodexCli, findCodexBinary } from "./codexCli.js";
import { callOllama, probeOllama } from "./ollama.js";
import {
  BONSAI_MODEL_ID,
  callBonsaiLocal,
  getBonsaiRuntimeStatus,
  isBonsaiInstalled
} from "./bonsaiLocal.js";

export interface RoutedResult {
  mode: ModelConfig["mode"];
  finalContent: string;
  reasoning?: string;
  primary: { provider: ProviderId; model: string; latencyMs: number };
  contributions?: Array<{
    roleLabel: string;
    provider: ProviderId;
    model: string;
    content: string;
    latencyMs: number;
    error?: string;
  }>;
}

function hasDefaultIpv4Route(): boolean {
  try {
    const routes = fs.readFileSync("/proc/net/route", "utf-8").trim().split("\n").slice(1);
    return routes.some((line) => {
      const cols = line.trim().split(/\s+/);
      // Destination === 00000000 e rota UP (flag 0x1) sem ser apenas tunel isolado sem saída
      const dest = cols[1];
      const flags = parseInt(cols[3] ?? "0", 16);
      return dest === "00000000" && (flags & 0x1) === 0x1;
    });
  } catch {
    return true;
  }
}

function isNetworkFailure(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return /(fetch failed|enotfound|eai_again|enetunreach|ehostunreach|econnrefused|etimedout|network|offline|internet)/i.test(
    msg
  );
}

export async function getProvidersStatus(): Promise<ProviderStatus[]> {
  const cfg = getConfig();
  const secrets = loadSecrets();
  const ollama = await probeOllama(cfg.ollamaBaseUrl);
  const codexBin = findCodexBinary();
  const bonsai = getBonsaiRuntimeStatus();

  const bonsaiReason = !bonsai.installed
    ? "Pesos não encontrados em ~/.null-dot/bonsai/"
    : bonsai.state === "awake"
      ? `Ativo na RTX 2050${bonsai.visionLoaded ? " + Visão" : ""}${bonsai.lastTokPerSec ? ` · ${bonsai.lastTokPerSec} tok/s` : ""}`
      : bonsai.state === "starting"
        ? "Acordando modelo na RTX 2050..."
        : `Dormindo (0 MB VRAM · acorda sob demanda${bonsai.visionAvailable ? " · c/ Visão" : ""})`;

  return [
    {
      id: "bonsai-local",
      label: "Bonsai 9B (Offline · RTX 2050)",
      available: bonsai.installed,
      reason: bonsaiReason,
      models: [BONSAI_MODEL_ID]
    },
    {
      id: "codex-cli",
      label: "Codex CLI (Local Auth)",
      available: Boolean(codexBin),
      reason: codexBin ? `Pronto (${codexBin})` : "Binário codex não encontrado",
      models: ["codex-default", "gpt-5.3-codex", "gpt-5.2-codex", "o4-mini"]
    },
    {
      id: "openai",
      label: "OpenAI API",
      available: Boolean(secrets.openaiApiKey),
      reason: secrets.openaiApiKey ? "Chave configurada" : "Adicione sua OpenAI API Key",
      models: ["gpt-4.1", "gpt-4.1-mini", "gpt-4o", "o3-mini"]
    },
    {
      id: "gemini",
      label: "Google Gemini",
      available: Boolean(secrets.geminiApiKey),
      reason: secrets.geminiApiKey ? "Chave configurada" : "Adicione sua Gemini API Key",
      models: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"]
    },
    {
      id: "anthropic",
      label: "Anthropic Claude",
      available: Boolean(secrets.anthropicApiKey),
      reason: secrets.anthropicApiKey ? "Chave configurada" : "Adicione sua Anthropic API Key",
      models: ["claude-sonnet-4-5", "claude-opus-4-1", "claude-3-5-haiku-latest"]
    },
    {
      id: "openrouter",
      label: "OpenRouter (Multi-LLM)",
      available: Boolean(secrets.openrouterApiKey),
      reason: secrets.openrouterApiKey ? "Chave configurada" : "Adicione sua OpenRouter API Key",
      models: [
        "deepseek/deepseek-r1",
        "qwen/qwen-2.5-coder-32b-instruct",
        "meta-llama/llama-3.3-70b-instruct",
        "openai/gpt-4.1"
      ]
    },
    {
      id: "ollama",
      label: "Ollama (100% Local)",
      available: ollama.online && ollama.models.length > 0,
      reason: ollama.online
        ? ollama.models.length > 0
          ? `Online (${ollama.models.length} modelo(s))`
          : "Online, mas nenhum modelo baixado (ex.: ollama pull qwen2.5:3b)"
        : `Offline em ${cfg.ollamaBaseUrl}`,
      models: ollama.models.length > 0 ? ollama.models : ["qwen2.5:3b", "llama3.2:3b", "gemma3:4b"]
    }
  ];
}

export function defaultModelFor(provider: ProviderId, cfg: ModelConfig): string {
  switch (provider) {
    case "bonsai-local":
      return BONSAI_MODEL_ID;
    case "codex-cli":
      return "codex-default";
    case "openai":
      return cfg.openaiDefaultModel;
    case "gemini":
      return cfg.geminiDefaultModel;
    case "anthropic":
      return cfg.anthropicDefaultModel;
    case "openrouter":
      return cfg.openrouterDefaultModel;
    case "ollama":
      return cfg.ollamaDefaultModel;
  }
}

export interface ModelCallExtras {
  onStream?: StreamCallback;
  forceThinking?: boolean;
}

export async function callSingleModel(
  provider: ProviderId,
  model: string,
  messages: ChatMessage[],
  temperature = 0.3,
  extras?: ModelCallExtras
): Promise<LLMResponse> {
  const cfg = getConfig();
  const secrets = loadSecrets();
  const targetModel = model || defaultModelFor(provider, cfg);

  switch (provider) {
    case "bonsai-local":
      return callBonsaiLocal({
        model: targetModel,
        messages,
        onStream: extras?.onStream,
        forceThinking: extras?.forceThinking
      });
    case "codex-cli":
      return callCodexCli({ model: targetModel, messages });
    case "openai":
      if (!secrets.openaiApiKey) throw new Error("OpenAI API Key não configurada.");
      return callOpenAICompatible({
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
        apiKey: secrets.openaiApiKey,
        model: targetModel,
        messages,
        temperature
      });
    case "gemini":
      if (!secrets.geminiApiKey) throw new Error("Gemini API Key não configurada.");
      return callGemini({
        apiKey: secrets.geminiApiKey,
        model: targetModel,
        messages,
        temperature
      });
    case "anthropic":
      if (!secrets.anthropicApiKey) throw new Error("Anthropic API Key não configurada.");
      return callAnthropic({
        apiKey: secrets.anthropicApiKey,
        model: targetModel,
        messages,
        temperature
      });
    case "openrouter":
      if (!secrets.openrouterApiKey) throw new Error("OpenRouter API Key não configurada.");
      return callOpenAICompatible({
        provider: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: secrets.openrouterApiKey,
        model: targetModel,
        messages,
        temperature,
        extraHeaders: { "HTTP-Referer": "http://localhost:3847", "X-Title": "Null Dot" }
      });
    case "ollama":
      return callOllama({
        baseUrl: cfg.ollamaBaseUrl,
        model: targetModel,
        messages,
        temperature
      });
  }
}

/**
 * Escolhe o melhor modelo disponível automaticamente com base na tarefa e conectividade.
 */
async function pickAutoModel(messages: ChatMessage[], cfg: ModelConfig): Promise<{ provider: ProviderId; model: string }> {
  const statuses = await getProvidersStatus();
  const avail = new Map(statuses.filter((s) => s.available).map((s) => [s.id, s]));
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const text = (lastUser?.content ?? "").toLowerCase();
  const hasImage = Boolean(lastUser?.imageBase64);

  // Sem rota de internet ativa: prioriza imediatamente o modelo offline local
  if (!hasDefaultIpv4Route()) {
    if (avail.has("bonsai-local")) {
      return { provider: "bonsai-local", model: BONSAI_MODEL_ID };
    }
    if (avail.has("ollama")) {
      const s = avail.get("ollama")!;
      return { provider: "ollama", model: s.models[0] ?? cfg.ollamaDefaultModel };
    }
  }

  const pick = (order: ProviderId[]): { provider: ProviderId; model: string } => {
    for (const id of order) {
      const s = avail.get(id);
      if (s) {
        const preferred = defaultModelFor(id, cfg);
        const model = id === "ollama" && s.models.length > 0 ? s.models[0] : preferred;
        return { provider: id, model };
      }
    }
    return { provider: cfg.activeProvider, model: cfg.activeModel };
  };

  if (hasImage) {
    return pick(["gemini", "openai", "anthropic", "openrouter", "bonsai-local", "codex-cli", "ollama"]);
  }
  if (/(código|codigo|bug|erro|python|typescript|bash|linux|terminal|git|sql|refactor|script|arquivo)/i.test(text)) {
    return pick(["codex-cli", "anthropic", "openai", "openrouter", "gemini", "bonsai-local", "ollama"]);
  }
  if (text.length < 90 && !/(analise|crie|pesquise|navegue|abra|automatize)/i.test(text)) {
    return pick(["ollama", "gemini", "openai", "bonsai-local", "codex-cli", "anthropic", "openrouter"]);
  }
  return pick(["codex-cli", "gemini", "anthropic", "openai", "openrouter", "bonsai-local", "ollama"]);
}

/**
 * Roteador central: suporta Manual, Auto, União (Comitê paralelo) e União (Pipeline encadeado).
 */
export async function routeChat(
  messages: ChatMessage[],
  override?: { mode?: ModelConfig["mode"]; provider?: ProviderId; model?: string },
  extras?: ModelCallExtras
): Promise<RoutedResult> {
  const cfg = getConfig();
  const mode = override?.mode ?? cfg.mode;

  if (mode === "manual") {
    const provider = override?.provider ?? cfg.activeProvider;
    const model = override?.model ?? cfg.activeModel;
    const res = await callSingleModel(provider, model, messages, 0.3, extras);
    return {
      mode,
      finalContent: res.content,
      reasoning: res.reasoning,
      primary: { provider: res.provider, model: res.model, latencyMs: res.latencyMs }
    };
  }

  if (mode === "auto") {
    const chosen = await pickAutoModel(messages, cfg);
    try {
      const res = await callSingleModel(chosen.provider, chosen.model, messages, 0.3, extras);
      return {
        mode,
        finalContent: res.content,
        reasoning: res.reasoning,
        primary: { provider: res.provider, model: res.model, latencyMs: res.latencyMs }
      };
    } catch (err) {
      // Fallback transparente offline: se o provedor de nuvem falhar por falta de rede, assume o Bonsai local
      if (chosen.provider !== "bonsai-local" && isBonsaiInstalled() && isNetworkFailure(err)) {
        const res = await callSingleModel("bonsai-local", BONSAI_MODEL_ID, messages, 0.3, extras);
        return {
          mode,
          finalContent: res.content,
          reasoning: res.reasoning,
          primary: { provider: res.provider, model: res.model, latencyMs: res.latencyMs }
        };
      }
      throw err;
    }
  }

  const statuses = await getProvidersStatus();
  const availableIds = new Set(statuses.filter((s) => s.available).map((s) => s.id));

  if (mode === "council") {
    // Filtra apenas membros configurados que estão realmente disponíveis
    const activeMembers = cfg.councilMembers.filter((m) => availableIds.has(m.provider));
    const members =
      activeMembers.length > 0
        ? activeMembers
        : [{ provider: cfg.activeProvider, model: cfg.activeModel }];

    const settled = await Promise.all(
      members.map(async (m) => {
        try {
          const r = await callSingleModel(m.provider, m.model, messages);
          return {
            roleLabel: `${m.provider}/${r.model}`,
            provider: r.provider,
            model: r.model,
            content: r.content,
            latencyMs: r.latencyMs
          };
        } catch (err) {
          return {
            roleLabel: `${m.provider}/${m.model}`,
            provider: m.provider,
            model: m.model,
            content: "",
            latencyMs: 0,
            error: err instanceof Error ? err.message : String(err)
          };
        }
      })
    );

    const successes = settled.filter((s) => !s.error && s.content);
    if (successes.length === 0) {
      throw new Error(
        `Nenhum modelo do Comitê respondeu: ${settled.map((s) => `${s.roleLabel}: ${s.error}`).join(" | ")}`
      );
    }
    if (successes.length === 1) {
      const only = successes[0];
      return {
        mode,
        finalContent: only.content,
        primary: { provider: only.provider, model: only.model, latencyMs: only.latencyMs },
        contributions: settled
      };
    }

    // Sintetizador une as respostas em uma entrega consolidada
    const synthTarget = availableIds.has(cfg.councilSynthesizer.provider)
      ? cfg.councilSynthesizer
      : { provider: successes[0].provider, model: successes[0].model };

    const userQuestion = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
    const synthPrompt: ChatMessage[] = [
      {
        role: "system",
        content:
          "Você é o Sintetizador do Comitê Multi-Modelos do Null Dot. Receberá respostas de vários modelos de IA para a mesma solicitação. Combine os melhores argumentos, corrija contradições, mantenha precisão técnica e responda em português do Brasil de forma clara e objetiva. Se houver ação/ferramenta em formato JSON ```tool```, preserve apenas a melhor ação."
      },
      {
        role: "user",
        content: `Solicitação original:\n${userQuestion}\n\nRespostas dos modelos:\n${successes
          .map((s, i) => `### Modelo ${i + 1}: ${s.provider} (${s.model})\n${s.content}`)
          .join("\n\n")}\n\nEntregue a melhor síntese final unificada.`
      }
    ];

    const synth = await callSingleModel(synthTarget.provider, synthTarget.model, synthPrompt, 0.2);
    return {
      mode,
      finalContent: synth.content,
      primary: { provider: synth.provider, model: synth.model, latencyMs: synth.latencyMs },
      contributions: [
        ...settled,
        {
          roleLabel: `Sintetizador (${synth.provider}/${synth.model})`,
          provider: synth.provider,
          model: synth.model,
          content: synth.content,
          latencyMs: synth.latencyMs
        }
      ]
    };
  }

  // Modo pipeline: Planejador -> Executor -> Revisor
  const fallback = (target: { provider: ProviderId; model: string }) =>
    availableIds.has(target.provider)
      ? target
      : {
          provider: (statuses.find((s) => s.available)?.id ?? cfg.activeProvider) as ProviderId,
          model: defaultModelFor((statuses.find((s) => s.available)?.id ?? cfg.activeProvider) as ProviderId, cfg)
        };

  const pTarget = fallback(cfg.pipelineStages.planner);
  const eTarget = fallback(cfg.pipelineStages.executor);
  const rTarget = fallback(cfg.pipelineStages.reviewer);

  const userReq = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";

  const planRes = await callSingleModel(pTarget.provider, pTarget.model, [
    {
      role: "system",
      content: "Você é o Planejador do Null Dot. Crie um plano técnico curto e cirúrgico (em tópicos) para resolver a solicitação abaixo."
    },
    { role: "user", content: userReq }
  ]);

  const execRes = await callSingleModel(eTarget.provider, eTarget.model, [
    ...messages.slice(0, -1),
    {
      role: "user",
      content: `${userReq}\n\n---\nPlano elaborado por ${planRes.provider}/${planRes.model}:\n${planRes.content}\n\nExecute agora com máxima precisão.`
    }
  ]);

  const revRes = await callSingleModel(rTarget.provider, rTarget.model, [
    {
      role: "system",
      content:
        "Você é o Revisor final do Null Dot. Revise a resposta do Executor frente à solicitação original, corrija qualquer falha ou omissão e entregue a versão final limpa em português do Brasil."
    },
    {
      role: "user",
      content: `Solicitação:\n${userReq}\n\nPlano:\n${planRes.content}\n\nResposta do Executor (${execRes.provider}/${execRes.model}):\n${execRes.content}`
    }
  ]);

  return {
    mode: "pipeline",
    finalContent: revRes.content,
    primary: { provider: revRes.provider, model: revRes.model, latencyMs: revRes.latencyMs },
    contributions: [
      { roleLabel: `1. Planejador (${planRes.provider}/${planRes.model})`, ...planRes },
      { roleLabel: `2. Executor (${execRes.provider}/${execRes.model})`, ...execRes },
      { roleLabel: `3. Revisor (${revRes.provider}/${revRes.model})`, ...revRes }
    ]
  };
}
