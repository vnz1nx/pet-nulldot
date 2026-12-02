export type PetActivity = "walk" | "pc" | "devotional" | "prayer" | "bed" | "study";

export type PetRoutineAction =
  | "drink"
  | "read"
  | "climb"
  | "wardrobe"
  | "yawn"
  | "music"
  | "biceps"
  | "pushup"
  | "watch-movie"
  | "nap";

export type MediaKind = "none" | "music" | "calm-music" | "movie" | "video";

export type ScreenPlatformKind = "word" | "text-line" | "window-top" | "window-side";

export interface ScreenPlatform {
  id: string;
  kind: ScreenPlatformKind;
  x: number;
  y: number;
  w: number;
  h: number;
  label?: string;
  appName?: string;
  confidence: number;
}

export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MonitorBounds {
  x: number;
  y: number;
  w: number;
  h: number;
  scale: number;
  primary: boolean;
  connector?: string;
}

export interface ActiveWindowInfo {
  capturedAt: number;
  activeApp: string;
  activeTitle: string;
  isFullscreen: boolean;
  mediaPlaying: boolean;
  mediaKind?: MediaKind;
  mediaPlayer?: string;
  mediaDurationSec?: number;
  mediaTitle?: string;
  mediaArtist?: string;
  monitors: MonitorBounds[];
  petWindowRect?: ScreenRect;
}

export interface ScreenContextSnapshot {
  capturedAt: number;
  activeApp: string;
  activeTitle: string;
  isFullscreen: boolean;
  platforms: ScreenPlatform[];
  screenHash: string;
  source: string;
  mediaPlaying?: boolean;
  mediaKind?: MediaKind;
  mediaPlayer?: string;
  mediaDurationSec?: number;
  mediaTitle?: string;
  mediaArtist?: string;
}

export interface SenseScreenOptions {
  force?: boolean;
  excludeRect?: ScreenRect;
  monitorBounds?: ScreenRect;
  maxPlatforms?: number;
  allowScreenshot?: boolean;
}

export type TaskReminderKind = "overdue" | "today" | "caverna" | "upcoming";

export interface TaskReminder {
  id: string;
  title: string;
  project?: string;
  dueLabel?: string;
  dueDate?: string;
  dueTime?: string;
  priority?: string;
  starred?: boolean;
  kind: TaskReminderKind;
}

export interface TaskHubDueGroup {
  dueDate: string;
  dueDateLabel: string;
  count: number;
  titles: string[];
}

export interface TaskHubSummary {
  available: boolean;
  totalPending: number;
  overdueCount: number;
  todayCount: number;
  cavernaCount: number;
  upcomingCount: number;
  nextDueDate?: string;
  nextDueDateLabel?: string;
  nextDueCount?: number;
  dueGroups: TaskHubDueGroup[];
  headline?: string;
}

export interface PetIdentity {
  userName: string;
  petName: string;
}

export interface PetContextResponse {
  ok: boolean;
  identity: PetIdentity;
  activeWindow: ActiveWindowInfo;
  activeApp: string;
  activeTitle: string;
  isFullscreen: boolean;
  mediaPlaying: boolean;
  mediaKind?: MediaKind;
  mediaPlayer?: string;
  mediaDurationSec?: number;
  mediaTitle?: string;
  mediaArtist?: string;
  lastScreen: ScreenContextSnapshot | null;
  reminders: TaskReminder[];
  summary: TaskHubSummary;
  taskHubAvailable: boolean;
  ackedIds: string[];
}

export interface PetRemindersResponse {
  ok: boolean;
  fetchedAt: number;
  available: boolean;
  reminders: TaskReminder[];
  summary: TaskHubSummary;
  ackedIds: string[];
}

export interface PetReminderAckRequest {
  id: string;
  action?: "done" | "snooze" | "dismiss";
  snoozeMin?: number;
}

export interface PetReminderAckResponse {
  ok: boolean;
  id: string;
  action: "done" | "snooze" | "dismiss";
  ackedAt: number;
  until: number;
  ackedCount: number;
  taskHubSynced?: boolean;
  taskHubMessage?: string;
}

export interface PetRoutineActionPayload {
  id: string;
  action: PetRoutineAction;
  source?: string;
  requestedAt: number;
}

export type PetScreenEventPayload =
  | ({ mode: "snapshot" } & ScreenContextSnapshot)
  | {
      mode: "active-window";
      capturedAt: number;
      activeApp: string;
      activeTitle: string;
      isFullscreen: boolean;
      mediaPlaying?: boolean;
      mediaKind?: MediaKind;
      mediaPlayer?: string;
      mediaDurationSec?: number;
      mediaTitle?: string;
      mediaArtist?: string;
    };

export interface PetReminderEventPayload {
  reminder: TaskReminder;
  reminders: TaskReminder[];
  summary: TaskHubSummary;
  emittedAt: number;
}

export interface UserIdleInfo {
  idleSec: number;
  at: number;
}

export interface PetConfigPayload {
  petWalking?: boolean;
  petSkin?: "vnz-auto" | "vnz-digital" | "vnz-casual" | "null-signal";
  petActivity?: PetActivity;
  petRoutineEnabled?: boolean;
  petClimbEnabled?: boolean;
  petTaskReminders?: boolean;
}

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
      onCursorScreenPoint: (cb: (pt: { x: number; y: number; movedAt?: number; idleSec?: number }) => void) => () => void;
      onUserIdle: (cb: (info: UserIdleInfo) => void) => () => void;
      onMouseEscaped: (cb: (info: { reason: string; at: number }) => void) => () => void;
      onPetCommand: (
        cb: (cmd: {
          type: string;
          activity?: PetActivity;
          action?: PetRoutineAction;
          id?: string;
          requestedAt?: number;
          totalMs?: number;
        }) => void
      ) => () => void;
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
