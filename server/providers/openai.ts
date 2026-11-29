import type { ChatMessage, LLMResponse } from "./types.js";
import type { ProviderId } from "../db.js";

export async function callOpenAICompatible(params: {
  provider: ProviderId;
  baseUrl: string;
  apiKey?: string;
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  extraHeaders?: Record<string, string>;
}): Promise<LLMResponse> {
  const started = Date.now();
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

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(params.extraHeaders ?? {})
  };
  if (params.apiKey) {
    headers.Authorization = `Bearer ${params.apiKey}`;
  }

  const res = await fetch(`${params.baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: params.model,
      messages: formattedMessages,
      temperature: params.temperature ?? 0.3,
      max_tokens: params.maxTokens ?? 4096
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`[${params.provider}] HTTP ${res.status}: ${errText.slice(0, 400)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content?.trim() ?? "";
  return {
    provider: params.provider,
    model: params.model,
    content,
    latencyMs: Date.now() - started
  };
}
