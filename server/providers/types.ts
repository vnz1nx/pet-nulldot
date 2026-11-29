import type { ProviderId } from "../db.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
  imageBase64?: string;
  imageMimeType?: string;
}

export interface StreamDelta {
  content?: string;
  reasoning?: string;
}

export type StreamCallback = (delta: StreamDelta) => void;

export interface LLMCallOptions {
  provider: ProviderId;
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  onStream?: StreamCallback;
  forceThinking?: boolean;
}

export interface LLMResponse {
  provider: ProviderId;
  model: string;
  content: string;
  reasoning?: string;
  latencyMs: number;
}

export interface ProviderStatus {
  id: ProviderId;
  label: string;
  available: boolean;
  reason: string;
  models: string[];
}
