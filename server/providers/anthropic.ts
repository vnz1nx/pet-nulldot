import type { ChatMessage, LLMResponse } from "./types.js";

export async function callAnthropic(params: {
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
}): Promise<LLMResponse> {
  const started = Date.now();
  const systemText = params.messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");

  const formatted = params.messages
    .filter((m) => m.role !== "system")
    .map((m) => {
      if (m.imageBase64 && m.role === "user") {
        return {
          role: m.role,
          content: [
            {
              type: "image",
              source: {
                type: "base64",
                media_type: m.imageMimeType ?? "image/png",
                data: m.imageBase64
              }
            },
            { type: "text", text: m.content }
          ]
        };
      }
      return { role: m.role, content: m.content };
    });

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": params.apiKey,
      "anthropic-version": "2023-06-01"
    },
    body: JSON.stringify({
      model: params.model,
      system: systemText || undefined,
      messages: formatted,
      temperature: params.temperature ?? 0.3,
      max_tokens: params.maxTokens ?? 4096
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`[anthropic] HTTP ${res.status}: ${errText.slice(0, 400)}`);
  }

  const data = (await res.json()) as {
    content?: Array<{ type: string; text?: string }>;
  };
  const content =
    data.content
      ?.filter((c) => c.type === "text")
      .map((c) => c.text ?? "")
      .join("")
      .trim() ?? "";

  return {
    provider: "anthropic",
    model: params.model,
    content,
    latencyMs: Date.now() - started
  };
}
