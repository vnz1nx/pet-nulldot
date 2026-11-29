export type PetActivity = "walk" | "pc" | "devotional" | "prayer" | "bed" | "study";

export interface StudyTimerState {
  running: boolean;
  startedAt: number | null;
  accumulatedMs: number;
}

export interface InputRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DisplayWorkArea {
  id: number;
  x: number;
  y: number;
  width: number;
  height: number;
  primary: boolean;
}

declare global {
  interface Window {
    nullDot?: {
      isElectron: boolean;
      serverPort: number;
      openPanel: () => void;
      hidePanel: () => void;
      openPetContextMenu: (currentActivity?: PetActivity | string) => void;
      nudgeMouse: (dx: number, dy: number) => void;
      mouseCarry: (payload: { action: "start" } | { action: "step"; dx: number; dy: number } | { action: "stop" }) => void;
      movePetWindow: (x: number, y: number) => void;
      anchorCursor: (x: number, y: number, userMoved?: boolean) => void;
      setInputShape: (rects: InputRect[]) => void;
      getDisplays: () => Promise<{ displays: DisplayWorkArea[]; winBounds: { x: number; y: number; width: number; height: number } }>;
      onDisplaysChanged: (cb: (displays: DisplayWorkArea[]) => void) => () => void;
      onCursorScreenPoint: (cb: (pt: { x: number; y: number; movedAt?: number }) => void) => () => void;
      onMouseEscaped: (cb: (info: { reason: string; at: number }) => void) => () => void;
      onPetCommand: (cb: (cmd: { type: string; activity?: PetActivity; totalMs?: number }) => void) => () => void;
    };
  }
}

export function getTokenFromUrl(): string {
  const p = new URLSearchParams(window.location.search);
  const urlToken = p.get("token");
  if (urlToken) {
    localStorage.setItem("null_dot_token", urlToken);
    return urlToken;
  }
  return localStorage.getItem("null_dot_token") ?? "";
}

export function getApiBase(): string {
  if (window.location.port === "5178") {
    return "http://127.0.0.1:3847";
  }
  return window.location.origin;
}

export async function apiFetch<T>(endpoint: string, init?: RequestInit): Promise<T> {
  const token = getTokenFromUrl();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((init?.headers as Record<string, string>) ?? {})
  };
  if (token) headers["X-Null-Token"] = token;

  const res = await fetch(`${getApiBase()}${endpoint}`, { ...init, headers });
  const json = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(json.error || `HTTP ${res.status}`);
  }
  return json;
}

export function connectWs(onMessage: (evt: { type: string; payload: unknown }) => void): () => void {
  const base = getApiBase().replace(/^http/, "ws");
  const token = getTokenFromUrl();
  const qs = token ? `?token=${encodeURIComponent(token)}` : "";
  let ws: WebSocket | null = null;
  let closed = false;
  let retryTimer: number | null = null;

  const open = () => {
    if (closed) return;
    ws = new WebSocket(`${base}/ws${qs}`);
    ws.onmessage = (e) => {
      try {
        onMessage(JSON.parse(String(e.data)));
      } catch {
        // ignora frame inválido
      }
    };
    ws.onclose = () => {
      if (!closed) {
        retryTimer = window.setTimeout(open, 2000);
      }
    };
  };

  open();
  return () => {
    closed = true;
    if (retryTimer) clearTimeout(retryTimer);
    ws?.close();
  };
}
