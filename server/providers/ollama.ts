import type { ChatMessage, LLMResponse } from "./types.js";
import { callOpenAICompatible } from "./openai.js";

export async function probeOllama(baseUrl: string): Promise<{ online: boolean; models: string[] }> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/api/tags`, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return { online: false, models: [] };
    const data = (await res.json()) as { models?: Array<{ name: string }> };
    return {
      online: true,
      models: (data.models ?? []).map((m) => m.name)
    };
  } catch {
    return { online: false, models: [] };
  }
}

export async function callOllama(params: {
  baseUrl: string;
  model: string;
  messages: ChatMessage[];
  temperature?: number;
}): Promise<LLMResponse> {
  return callOpenAICompatible({
    provider: "ollama",
    baseUrl: `${params.baseUrl.replace(/\/$/, "")}/v1`,
    model: params.model,
    messages: params.messages,
    temperature: params.temperature
  });
}
