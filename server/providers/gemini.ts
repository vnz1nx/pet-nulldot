import type { ChatMessage, LLMResponse } from "./types.js";

export async function callGemini(params: {
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  temperature?: number;
}): Promise<LLMResponse> {
  const started = Date.now();
  const systemText = params.messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");

  const contents = params.messages
    .filter((m) => m.role !== "system")
    .map((m) => {
      const parts: Array<Record<string, unknown>> = [{ text: m.content }];
      if (m.imageBase64) {
        parts.push({
          inlineData: {
            mimeType: m.imageMimeType ?? "image/png",
            data: m.imageBase64
          }
        });
      }
      return {
        role: m.role === "assistant" ? "model" : "user",
        parts
      };
    });

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    params.model
  )}:generateContent?key=${encodeURIComponent(params.apiKey)}`;

  const body: Record<string, unknown> = {
    contents,
    generationConfig: {
      temperature: params.temperature ?? 0.3
    }
  };
  if (systemText) {
    body.systemInstruction = { parts: [{ text: systemText }] };
  }

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`[gemini] HTTP ${res.status}: ${errText.slice(0, 400)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const content =
    data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? "")
      .join("")
      .trim() ?? "";

  return {
    provider: "gemini",
    model: params.model,
    content,
    latencyMs: Date.now() - started
  };
}
