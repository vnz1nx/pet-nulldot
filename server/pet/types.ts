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

export type MediaKind = "none" | "music" | "calm-music" | "movie" | "video";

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
  /** Ignora cache TTL de leitura (ainda respeita cooldown mínimo de segurança contra loop). */
  force?: boolean;
  /** Área do próprio personagem em coordenadas globais para excluir da análise visual. */
  excludeRect?: ScreenRect;
  /** Limita/prioriza plataformas dentro de um monitor específico (coordenadas globais). */
  monitorBounds?: ScreenRect;
  /** Máximo de plataformas retornadas (padrão: 64). */
  maxPlatforms?: number;
  /**
   * Legado — ignorado. A detecção de tela do pet usa exclusivamente AT-SPI2
   * (zero screenshots / zero XDG Portal Screenshot).
   */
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

export interface TaskHubSnapshot {
  fetchedAt: number;
  dbPath: string;
  available: boolean;
  reminders: TaskReminder[];
  summary: TaskHubSummary;
}

export interface PetIdentity {
  userName: string;
  petName: string;
}
