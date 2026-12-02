import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  apiFetch,
  connectWs,
  type DisplayWorkArea,
  type InputRect,
  type PetConfigPayload,
  type PetContextResponse,
  type PetIdentity,
  type PetReminderAckRequest,
  type PetReminderAckResponse,
  type PetReminderEventPayload,
  type PetRoutineAction as ApiRoutineAction,
  type PetRoutineActionPayload,
  type PetScreenEventPayload,
  type ScreenContextSnapshot,
  type StudyTimerState,
  type TaskHubSummary,
  type TaskReminder
} from "../api";
import {
  createGazeState,
  drawBedBack,
  drawBedFront,
  drawBicepsScene,
  drawCalmNapScene,
  drawClimbEffects,
  drawDeskAndLaptop,
  drawDeskBack,
  drawDevotionalScene,
  drawDrinkScene,
  drawLedgeSitScene,
  drawMovieWatchScene,
  drawMusicScene,
  drawPetHeart,
  drawPrayerScene,
  drawPushupScene,
  drawReadBack,
  drawReadScene,
  drawStolenMouseAnimation,
  drawStudyScene,
  drawSweatDrops,
  drawWallClimbScene,
  drawWardrobeSparkle,
  drawYawnBubble,
  easeSmoothstep,
  followCriticalSpring,
  formatStudyClock,
  formatStudySummary,
  isRoutineAtlasReady,
  MOV_ATLAS,
  MOV_CELL,
  MOV_OUTFIT_META,
  MOV_POSE,
  MOV_TRACKS,
  paintMovDizzyEyes,
  ROUTINE_ATLAS,
  sampleTrackFrame,
  transitionFrame,
  type ClimbVisualPhase,
  type GazeState,
  type OutfitKind,
  type PetActivity,
  type PetManualRoutineTrigger,
  type PetSkinId
} from "./miniVnzData";
import {
  abortClimb,
  buildTaskHubReminderPrompt,
  cancelRoutineAction,
  createClimbState,
  createRoutineDirector,
  createThrowPhysics,
  findDisplayForWalkX,
  getCombinedBounds,
  pickClimbTarget,
  pickContextualLine,
  pickInteractivePrompt,
  shouldStartThrow,
  startClimbOnPlatform,
  stepClimbMotion,
  stepRoutineDirector,
  stepThrowPhysics,
  triggerRoutineAction,
  type ClimbAbortReason,
  type ClimbState,
  type InteractivePrompt,
  type InteractivePromptCategory,
  type InteractivePromptOption,
  type MediaKind,
  type RoutineActiveKind,
  type RoutineDirectorState,
  type ThrowPhysicsState
} from "./petPhysics";

type AnimState =
  | "idle"
  | "running-right"
  | "running-left"
  | "waving"
  | "jumping"
  | "failed"
  | "waiting"
  | "running"
  | "review";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  color: string;
}

interface FloatingHeart {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

type SpontaneousKind = "hop" | "wave" | "idea" | "sprint";

interface SpontaneousAction {
  kind: SpontaneousKind;
  startedAt: number;
  until: number;
  peakTriggered: boolean;
}

type MouseStealPhase = "notice" | "approach" | "grab" | "carry" | "escaped" | "done";

interface MouseStealState {
  phase: MouseStealPhase;
  startedAt: number;
  startedAtWall: number;
  phaseStartedAt: number;
  carryDir: 1 | -1;
  carryDist: number;
  carryMaxDist: number;
  accumCarryDx: number;
  accumCarryDy: number;
  lastStepSentAt: number;
  carryActiveInMain: boolean;
  grabStarted: boolean;
}

type InputVisualMode =
  | PetActivity
  | "drink"
  | "read"
  | "yawn"
  | "wardrobe"
  | "music"
  | "biceps"
  | "pushup"
  | "watch-movie"
  | "nap"
  | "climb"
  | "ledge-sit"
  | "throwing";

const WIN_W = 148;
const WIN_H = 148;
const FLOOR_Y = 138;
const CENTER_X = 74;
const TAU = Math.PI * 2;

// Escala compacta e fofa do atlas 176x228 -> ~77px de altura na barra inferior
const MOV_SCALE = 0.35;

// Skin clássica Null Signal (1536x2288, células 192x208) também compacta
const NULL_CELL_W = 192;
const NULL_CELL_H = 208;
const NULL_DRAW_W = 72;
const NULL_DRAW_H = 78;
const NULL_OFFSET_X = Math.round((WIN_W - NULL_DRAW_W) / 2);
const NULL_OFFSET_Y = FLOOR_Y - NULL_DRAW_H + 2;

const WALK_MAX_SPEED = 66;
const SPRINT_SPEED = 145;
const CARRY_RUN_SPEED = 160;
const ATTENTION_DURATION_MS = 7000;
const ATTENTION_COOLDOWN_MS = 2400;
const DROP_PAUSE_NORMAL_MS = 950;
const DROP_PAUSE_SHAKEN_MS = 260;

const MOUSE_STEAL_ESCAPE_LINES = [
  "Eita, escapou! 😅",
  "Ei, você pegou de volta! 😆",
  "Quase levei embora! 💨"
];
const MOUSE_STEAL_GRAB_LINES = [
  "Peguei seu mouse! 😈",
  "Meu mouse agora! 🏃💨",
  "Fugindo com o cursor! 😜"
];

// Ajustes de encaixe visual para os modos fixos (calibrados exatamente contra miniVnzData.ts em 148x148)
const PC_SEAT_OFFSET_Y = 0;

const ACTIVITY_BUBBLES: Record<PetActivity, string> = {
  walk: "Voltando a andar!",
  pc: "No PC aqui! 💻",
  devotional: "Hora do devocional 📖",
  prayer: "Momento de oração 🙏",
  bed: "Hora de descansar... 💤",
  study: "Modo Estudo ativado! ⏱️"
};

const NULL_ANIMS: Record<AnimState, { row: number; frames: number; durations: number[] }> = {
  idle: { row: 0, frames: 6, durations: [280, 110, 110, 140, 140, 320] },
  "running-right": { row: 1, frames: 8, durations: [120, 120, 120, 120, 120, 120, 120, 220] },
  "running-left": { row: 2, frames: 8, durations: [120, 120, 120, 120, 120, 120, 120, 220] },
  waving: { row: 3, frames: 4, durations: [140, 140, 140, 280] },
  jumping: { row: 4, frames: 5, durations: [140, 140, 140, 140, 280] },
  failed: { row: 5, frames: 8, durations: [140, 140, 140, 140, 140, 140, 140, 240] },
  waiting: { row: 6, frames: 6, durations: [150, 150, 150, 150, 150, 260] },
  running: { row: 7, frames: 6, durations: [120, 120, 120, 120, 120, 220] },
  review: { row: 8, frames: 6, durations: [150, 150, 150, 150, 150, 280] }
};

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function randRange(lo: number, hi: number): number {
  return lo + Math.random() * (hi - lo);
}

function isValidActivity(val: unknown): val is PetActivity {
  return val === "walk" || val === "pc" || val === "devotional" || val === "prayer" || val === "bed" || val === "study";
}

function isValidRoutineTrigger(val: unknown): val is PetManualRoutineTrigger {
  return (
    val === "drink" ||
    val === "read" ||
    val === "climb" ||
    val === "wardrobe" ||
    val === "yawn" ||
    val === "music" ||
    val === "biceps" ||
    val === "pushup" ||
    val === "watch-movie" ||
    val === "nap"
  );
}

function isNullDotWindow(app?: string, title?: string): boolean {
  const hay = `${app ?? ""} ${title ?? ""}`.toLowerCase();
  return hay.includes("null dot") || hay.includes("null-dot") || hay.includes("nulldot");
}

/**
 * Chave estável de janela/aba: remove contadores dinâmicos do título (ex.: "976 MB", "(3) ", "12:34", "45%")
 * para a escalada não abortar à toa quando o Chrome só atualiza números na mesma aba.
 */
function normalizeWindowKey(app?: string, title?: string): string {
  const cleanTitle = (title ?? "")
    .toLowerCase()
    .replace(/^\(\d+\+?\)\s*/, "")
    .replace(/\d+(?:[.,]\d+)?\s*(?:[kmgt]i?b|bytes?)\b/g, "#")
    .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, "#")
    .replace(/\d+(?:[.,]\d+)?\s*%/g, "#")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim();
  return `${(app ?? "").toLowerCase().trim()}|${cleanTitle}`;
}

function getStudyElapsedSec(timer: StudyTimerState): number {
  const ms = timer.accumulatedMs + (timer.running && timer.startedAt !== null ? Math.max(0, Date.now() - timer.startedAt) : 0);
  return Math.floor(ms / 1000);
}

function computeInputRects(
  visualMode: InputVisualMode,
  hasBubble: boolean,
  bubbleHeightPx: number,
  dragging: boolean
): InputRect[] {
  if (dragging) {
    return [{ x: 0, y: 0, w: WIN_W, h: WIN_H }];
  }
  const rects: InputRect[] = [];
  if (visualMode === "study") {
    rects.push({ x: 8, y: 44, w: 136, h: 102 });
  } else if (visualMode === "pushup" || visualMode === "watch-movie" || visualMode === "nap") {
    // Em poses deitadas/chão (flexão, filme com pipoca, cochilo), mantém a faixa superior 100% click-through!
    rects.push({ x: 24, y: 74, w: 100, h: 72 });
  } else if (visualMode === "pc" || visualMode === "bed") {
    rects.push({ x: 30, y: 44, w: 88, h: 102 });
  } else if (visualMode === "devotional" || visualMode === "prayer") {
    rects.push({ x: 40, y: 44, w: 84, h: 102 });
  } else if (visualMode === "read") {
    rects.push({ x: 34, y: 44, w: 82, h: 102 });
  } else if (visualMode === "biceps") {
    rects.push({ x: 32, y: 44, w: 84, h: 102 });
  } else if (visualMode === "music") {
    rects.push({ x: 38, y: 44, w: 78, h: 102 });
  } else if (visualMode === "drink") {
    rects.push({ x: 40, y: 44, w: 72, h: 102 });
  } else if (visualMode === "ledge-sit") {
    rects.push({ x: 42, y: 44, w: 64, h: 104 });
  } else {
    // Corpo do personagem + margem confortável para carinho/clique, deixando os cantos vazios 100% click-through
    rects.push({ x: 42, y: 44, w: 64, h: 102 });
  }

  if (hasBubble) {
    const safeH = clamp(Math.ceil(bubbleHeightPx) + 6, 36, 86);
    rects.push({ x: 2, y: 0, w: 144, h: safeH });
  }
  return rects;
}

/**
 * Resolve frame e flip do grid 9x9 de olhar para qualquer modo (full no walk/attention,
 * moderado nos modos sentados/rotina para manter a pose natural sem nunca parecer quebrado).
 */
function sampleLook9x9(
  g: GazeState,
  yawLimit: number,
  pitchLimit: number,
  fallbackFrame: number,
  restThreshold = 0.04
): { frameIndex: number; flip: boolean; yaw: number; pitch: number; active: boolean } {
  const rawYaw = 0.76 * g.headX.value + 0.24 * g.torsoX.value;
  const rawPitch = 0.76 * g.headY.value + 0.24 * g.torsoY.value;
  const yaw = clamp(rawYaw, -yawLimit, yawLimit);
  const pitch = clamp(rawPitch, -pitchLimit, pitchLimit);
  const resting = Math.abs(yaw) + Math.abs(pitch) + Math.abs(g.targetX) + Math.abs(g.targetY) < restThreshold;
  if (resting) {
    return { frameIndex: fallbackFrame, flip: false, yaw: 0, pitch: 0, active: false };
  }
  const column = Math.round(Math.abs(yaw) * 8);
  const row = Math.round((pitch + 1) * 4);
  return {
    frameIndex: MOV_ATLAS.look + row * 9 + column,
    flip: yaw < 0 && column > 0,
    yaw,
    pitch,
    active: true
  };
}

/**
 * Desenha um frame do atlas 176x228 eliminando 100% das costuras horizontais:
 * - Quando offsetX e headY são pequenos (<= 0.35), desenha a célula inteira em 1 única chamada.
 * - Quando há defasagem cabeça/quadril, cabeça (0..88) e pernas (190..228) ficam em blocos sólidos
 *   e apenas a zona flexível do tronco (88..190) usa faixas com sobreposição de 2px na origem (~0.7px na tela).
 */
function drawMovFrame(
  ctx: CanvasRenderingContext2D,
  movImg: HTMLImageElement,
  sx: number,
  sy: number,
  offsetX: number,
  headY: number
): void {
  const srcScale = movImg.naturalWidth > 0 ? movImg.naturalWidth / (MOV_CELL.columns * MOV_CELL.width) : 1;
  const useBands = Math.abs(offsetX) > 0.35 || Math.abs(headY) > 0.35;
  if (!useBands) {
    ctx.drawImage(
      movImg,
      sx * srcScale,
      sy * srcScale,
      MOV_CELL.width * srcScale,
      MOV_CELL.height * srcScale,
      -MOV_CELL.width / 2,
      -MOV_CELL.sole,
      MOV_CELL.width,
      MOV_CELL.height
    );
    return;
  }

  const influence = (y: number) => easeSmoothstep(clamp((190 - y) / 102, 0, 1));
  const cuts = [0, 88, 98, 108, 118, 128, 138, 148, 158, 168, 178, 190, MOV_CELL.height];
  for (let i = 0; i < cuts.length - 1; i++) {
    const top = cuts[i];
    const bottom = cuts[i + 1];
    const bandH = bottom - top;
    const extraSrc = bottom < MOV_CELL.height ? Math.min(2, MOV_CELL.height - bottom) : 0;
    const wTop = influence(top);
    const wBot = influence(bottom);
    const wMid = (wTop + wBot) * 0.5;
    const dy = top + headY * wTop;
    const end = bottom + headY * wBot;
    const scaleH = Math.max(1, end - dy) / Math.max(1, bandH);
    const destH = Math.max(1, end - dy) + extraSrc * scaleH;

    ctx.drawImage(
      movImg,
      sx * srcScale,
      (sy + top) * srcScale,
      MOV_CELL.width * srcScale,
      (bandH + extraSrc) * srcScale,
      -MOV_CELL.width / 2 + offsetX * wMid,
      dy - MOV_CELL.sole,
      MOV_CELL.width,
      destH
    );
  }
}

/**
 * Sombra de contato dinâmica no chão com gradiente radial (reage à altura, inclinação e elasticidade).
 */
function drawGroundShadow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  liftPx: number,
  leanRad: number,
  stretchX: number,
  opacityScale = 1,
  radiusScale = 1
): void {
  const heightRatio = clamp(1 - liftPx / 95, 0, 1);
  if (heightRatio <= 0.05 || opacityScale <= 0.02) return;

  const rx = (17 + (stretchX - 1) * 10) * radiusScale * (0.45 + 0.55 * heightRatio);
  const ry = 3.5 * (0.45 + 0.55 * heightRatio);
  const shiftX = Math.sin(leanRad) * 9;

  ctx.save();
  const grad = ctx.createRadialGradient(cx + shiftX, floorY, 2, cx + shiftX, floorY, rx);
  grad.addColorStop(0, `rgba(7, 9, 16, ${(0.44 * heightRatio * opacityScale).toFixed(3)})`);
  grad.addColorStop(0.65, `rgba(7, 9, 16, ${(0.22 * heightRatio * opacityScale).toFixed(3)})`);
  grad.addColorStop(1, "rgba(7, 9, 16, 0)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(cx + shiftX, floorY, rx, ry, 0, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawDizzyOrbitStars(ctx: CanvasRenderingContext2D, cx: number, topY: number, timeSec: number, intensity: number, color: string) {
  if (intensity <= 0.1) return;
  ctx.save();
  for (let i = 0; i < 3; i++) {
    const a = timeSec * 4.6 + (i * TAU) / 3;
    const ox = Math.round(cx + Math.cos(a) * 18);
    const oy = Math.round(topY + Math.sin(a) * 4.2);
    const depthAlpha = 0.55 + 0.45 * ((Math.sin(a) + 1) / 2);
    ctx.fillStyle = color;
    ctx.globalAlpha = Math.min(1, intensity * depthAlpha);
    ctx.fillRect(ox - 1, oy - 2, 2, 4);
    ctx.fillRect(ox - 2, oy - 1, 4, 2);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(ox, oy, 1, 1);
  }
  ctx.restore();
}

function drawNullDizzyEyes(ctx: CanvasRenderingContext2D, spriteX: number, spriteY: number, timeSec: number, intensity: number) {
  const sx = NULL_DRAW_W / NULL_CELL_W;
  const sy = NULL_DRAW_H / NULL_CELL_H;
  const scrX = spriteX + 58 * sx;
  const scrY = spriteY + 80 * sy;
  const scrW = 76 * sx;
  const scrH = 52 * sy;

  ctx.save();
  ctx.fillStyle = "#0e0e13";
  ctx.beginPath();
  ctx.roundRect(scrX, scrY, scrW, scrH, 4);
  ctx.fill();

  const eyeY = scrY + scrH * 0.52;
  const drawSpiral = (cx: number, cy: number, dir: 1 | -1) => {
    ctx.strokeStyle = "#ff3b30";
    ctx.lineWidth = 1.8;
    ctx.lineCap = "round";
    ctx.beginPath();
    const spin = timeSec * 10.5 * dir;
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      const a = t * 2.1 * TAU + spin;
      const r = t * 6.0;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  };
  drawSpiral(scrX + scrW * 0.31, eyeY, 1);
  drawSpiral(scrX + scrW * 0.69, eyeY, -1);

  if (intensity > 0.2) {
    ctx.fillStyle = `rgba(255, 82, 71, ${Math.min(0.95, intensity)})`;
    for (let i = 0; i < 3; i++) {
      const a = timeSec * 4.2 + (i * TAU) / 3;
      ctx.fillRect(
        Math.round(spriteX + NULL_DRAW_W * 0.5 + Math.cos(a) * 26 - 1.5),
        Math.round(spriteY + 14 + Math.sin(a) * 6 - 1.5),
        3,
        3
      );
    }
  }
  ctx.restore();
}

export function PetOverlay() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bubbleBoxRef = useRef<HTMLDivElement | null>(null);
  const [bubble, setBubble] = useState<string>("");
  const [activePrompt, setActivePrompt] = useState<InteractivePrompt | null>(null);
  const [serverState, setServerState] = useState<AnimState>("idle");
  const [walkingEnabled, setWalkingEnabled] = useState<boolean>(true);
  const [petSkin, setPetSkin] = useState<PetSkinId>("vnz-auto");
  const [assetVersion, setAssetVersion] = useState<number>(1);

  const clickTimerRef = useRef<number | null>(null);
  const localBubbleTimerRef = useRef<number | null>(null);
  const promptTimerRef = useRef<number | null>(null);
  const bubbleRef = useRef<string>("");
  const promptRef = useRef<InteractivePrompt | null>(null);

  const clearPromptSynced = () => {
    if (promptTimerRef.current) {
      window.clearTimeout(promptTimerRef.current);
      promptTimerRef.current = null;
    }
    promptRef.current = null;
    setActivePrompt(null);
  };

  const setBubbleSynced = (text: string) => {
    bubbleRef.current = text;
    setBubble(text);
  };

  const showTempBubble = (text: string, ms = 2400, opts?: { replacePrompt?: boolean }) => {
    if (!text) return;
    if (promptRef.current && !opts?.replacePrompt) {
      // Não sobrescreve pergunta interativa ativa esperando resposta do usuário
      return;
    }
    if (opts?.replacePrompt) {
      clearPromptSynced();
    }
    setBubbleSynced(text);
    if (localBubbleTimerRef.current) window.clearTimeout(localBubbleTimerRef.current);
    localBubbleTimerRef.current = window.setTimeout(() => {
      if (bubbleRef.current === text) {
        setBubbleSynced("");
      }
    }, ms);
  };

  const showInteractivePrompt = (prompt: InteractivePrompt) => {
    if (localBubbleTimerRef.current) {
      window.clearTimeout(localBubbleTimerRef.current);
      localBubbleTimerRef.current = null;
    }
    setBubbleSynced("");
    if (promptTimerRef.current) {
      window.clearTimeout(promptTimerRef.current);
      promptTimerRef.current = null;
    }
    promptRef.current = prompt;
    setActivePrompt(prompt);
    const ttl = clamp(prompt.ttlMs || 15000, 9000, 22000);
    promptTimerRef.current = window.setTimeout(() => {
      if (promptRef.current?.id === prompt.id) {
        promptRef.current = null;
        setActivePrompt(null);
      }
    }, ttl);
  };

  const stateRef = useRef<{
    ready: boolean;
    displays: DisplayWorkArea[];
    winX: number;
    winY: number;
    lastSentX: number;
    lastSentY: number;
    dir: 1 | -1;
    walkVx: number;
    walkDist: number;
    lastDustHalfStep: number;
    gaze: GazeState;
    scaleX: number;
    scaleY: number;
    scaleVelX: number;
    scaleVelY: number;
    tilt: number;
    tiltVel: number;
    particles: Particle[];
    hearts: FloatingHeart[];
    lastResolvedOutfit: OutfitKind;
    autoOutfitOverride: OutfitKind | null;
    wardrobeSwapped: boolean;
    wardrobeSparkleUntil: number;
    wardrobeSparkleStart: number;
    wardrobeSparkleOutfit: OutfitKind;
    nullFrame: number;
    nullFrameTimerMs: number;
    skin: PetSkinId;
    serverOverride: AnimState;
    serverStateChangedAt: number;
    walking: boolean;
    activity: PetActivity;
    // Novas flags de comportamento vivo
    routineEnabled: boolean;
    climbEnabled: boolean;
    taskRemindersEnabled: boolean;
    // Identidade da memória + contexto de tela + TaskHub
    identity: PetIdentity;
    activeApp: string;
    activeTitle: string;
    isFullscreen: boolean;
    mediaPlaying: boolean;
    mediaKind: MediaKind;
    mediaTitle: string;
    mediaArtist: string;
    lastScreen: ScreenContextSnapshot | null;
    reminders: TaskReminder[];
    taskSummary: TaskHubSummary | null;
    ackedReminderIds: Set<string>;
    systemIdleSec: number;
    hasSystemIdle: boolean;
    userInputBurstAt: number;
    handledRoutineActionIds: Set<string>;
    // Física de arremesso com inércia & quique
    throwState: ThrowPhysicsState | null;
    lastThrowBounceSpeechAt: number;
    // Motor de escalada de tela
    climb: ClimbState | null;
    climbFetching: boolean;
    climbReqSeq: number;
    climbStartedAt: number;
    climbStartedActiveKey: string;
    climbHashCheckAt: number;
    climbHashCheckInFlight: boolean;
    recentClimbedIds: string[];
    // Diretor de rotina viva
    routine: RoutineDirectorState;
    routinePhaseSec: number;
    routineProgress: number;
    // Atenção / queda / tontura / drag
    attentionUntil: number;
    attentionCooldownUntil: number;
    dropWaitUntil: number;
    returningToBar: boolean;
    fallVy: number;
    pendingDizzyMs: number;
    dizzyUntil: number;
    dizzyTotalMs: number;
    recoverStartAt: number;
    recoverUntil: number;
    recoverAnnounced: boolean;
    dragging: boolean;
    pointerId: number | null;
    dragOffsetX: number;
    dragOffsetY: number;
    dragStartScreenX: number;
    dragStartScreenY: number;
    didDragMove: boolean;
    dragSpeechTier: 0 | 1 | 2 | -1;
    lastDragX: number;
    lastDragY: number;
    lastDragTime: number;
    dragVx: number;
    dragVy: number;
    lastVxSign: number;
    shakeEnergy: number;
    peakShake: number;
    cursorScreen: { x: number; y: number; active: boolean; movedAt: number };
    prevCursorX: number;
    prevCursorY: number;
    prevCursorAt: number;
    cursorSpeedPxSec: number;
    studyTimer: StudyTimerState;
    lastInputShapeKey: string;
    bubbleHeightPx: number;
    // Vida espontânea andando
    spontaneous: SpontaneousAction | null;
    lastSpontaneousKind: SpontaneousKind | null;
    nextSpontaneousAt: number;
    // Conversas espontâneas + perguntas interativas
    nextChatAt: number;
    lastChatLine: string;
    nextPromptAt: number;
    lastPromptCategory: InteractivePromptCategory | null;
    // Brincadeira de roubar o mouse
    mouseHoverAboveMs: number;
    mouseSteal: MouseStealState | null;
    mouseStealCooldownUntil: number;
    // Carinho na cabeça
    petLastX: number;
    petAccumDx: number;
    petLastSign: number;
    petReversals: number;
    petLastStrokeAt: number;
    pettingUntil: number;
    pettingCooldownUntil: number;
  }>({
    ready: false,
    displays: [],
    winX: 200,
    winY: 800,
    lastSentX: -9999,
    lastSentY: -9999,
    dir: 1,
    walkVx: 0,
    walkDist: 0,
    lastDustHalfStep: -1,
    gaze: createGazeState(),
    scaleX: 1,
    scaleY: 1,
    scaleVelX: 0,
    scaleVelY: 0,
    tilt: 0,
    tiltVel: 0,
    particles: [],
    hearts: [],
    lastResolvedOutfit: "casual",
    autoOutfitOverride: null,
    wardrobeSwapped: false,
    wardrobeSparkleUntil: 0,
    wardrobeSparkleStart: 0,
    wardrobeSparkleOutfit: "casual",
    nullFrame: 0,
    nullFrameTimerMs: 0,
    skin: "vnz-auto",
    serverOverride: "idle",
    serverStateChangedAt: performance.now(),
    walking: true,
    activity: "walk",
    routineEnabled: true,
    climbEnabled: true,
    taskRemindersEnabled: true,
    identity: { userName: "vnzinxz", petName: "Null Dot" },
    activeApp: "",
    activeTitle: "",
    isFullscreen: false,
    mediaPlaying: false,
    mediaKind: "none" as MediaKind,
    mediaTitle: "",
    mediaArtist: "",
    lastScreen: null,
    reminders: [],
    taskSummary: null,
    ackedReminderIds: new Set<string>(),
    systemIdleSec: 0,
    hasSystemIdle: false,
    userInputBurstAt: 0,
    handledRoutineActionIds: new Set<string>(),
    throwState: null,
    lastThrowBounceSpeechAt: 0,
    climb: null,
    climbFetching: false,
    climbReqSeq: 0,
    climbStartedAt: 0,
    climbStartedActiveKey: "",
    climbHashCheckAt: 0,
    climbHashCheckInFlight: false,
    recentClimbedIds: [],
    routine: createRoutineDirector(performance.now()),
    routinePhaseSec: 0,
    routineProgress: 0,
    attentionUntil: 0,
    attentionCooldownUntil: 0,
    dropWaitUntil: 0,
    returningToBar: false,
    fallVy: 0,
    pendingDizzyMs: 0,
    dizzyUntil: 0,
    dizzyTotalMs: 3000,
    recoverStartAt: 0,
    recoverUntil: 0,
    recoverAnnounced: true,
    dragging: false,
    pointerId: null,
    dragOffsetX: 0,
    dragOffsetY: 0,
    dragStartScreenX: 0,
    dragStartScreenY: 0,
    didDragMove: false,
    dragSpeechTier: -1,
    lastDragX: 0,
    lastDragY: 0,
    lastDragTime: 0,
    dragVx: 0,
    dragVy: 0,
    lastVxSign: 0,
    shakeEnergy: 0,
    peakShake: 0,
    cursorScreen: { x: 0, y: 0, active: false, movedAt: 0 },
    prevCursorX: 0,
    prevCursorY: 0,
    prevCursorAt: 0,
    cursorSpeedPxSec: 0,
    studyTimer: { running: false, startedAt: null, accumulatedMs: 0 },
    lastInputShapeKey: "",
    bubbleHeightPx: 0,
    spontaneous: null,
    lastSpontaneousKind: null,
    nextSpontaneousAt: performance.now() + randRange(18000, 30000),
    nextChatAt: performance.now() + randRange(36000, 56000),
    lastChatLine: "",
    nextPromptAt: performance.now() + randRange(75000, 125000),
    lastPromptCategory: null,
    mouseHoverAboveMs: 0,
    mouseSteal: null,
    mouseStealCooldownUntil: 0,
    petLastX: 0,
    petAccumDx: 0,
    petLastSign: 0,
    petReversals: 0,
    petLastStrokeAt: 0,
    pettingUntil: 0,
    pettingCooldownUntil: 0
  });

  // Mede a altura real do balão (normal ou pergunta interativa com botões) para click-through preciso
  useLayoutEffect(() => {
    const el = bubbleBoxRef.current;
    if (el && (bubble || activePrompt)) {
      stateRef.current.bubbleHeightPx = el.offsetHeight;
    } else {
      stateRef.current.bubbleHeightPx = 0;
    }
  }, [bubble, activePrompt]);

  const spawnDust = (count: number, spreadVx: number, color = "rgba(215, 224, 240, 0.72)") => {
    const s = stateRef.current;
    for (let i = 0; i < count; i++) {
      s.particles.push({
        x: CENTER_X + (Math.random() - 0.5) * 26,
        y: FLOOR_Y - 2 + (Math.random() - 0.5) * 3,
        vx: spreadVx + (Math.random() - 0.5) * 44,
        vy: -(16 + Math.random() * 32),
        size: Math.random() < 0.5 ? 2 : 3,
        life: 0,
        maxLife: 0.34 + Math.random() * 0.24,
        color
      });
    }
  };

  const spawnOutfitSpark = (outfit: OutfitKind) => {
    const s = stateRef.current;
    const color = outfit === "digital" ? "#22d3ee" : "#fbbf24";
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU + Math.random() * 0.4;
      const spd = 42 + Math.random() * 52;
      s.particles.push({
        x: CENTER_X + Math.cos(a) * 14,
        y: FLOOR_Y - 46 + Math.sin(a) * 18,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 12,
        size: 3,
        life: 0,
        maxLife: 0.42 + Math.random() * 0.2,
        color
      });
    }
  };

  const spawnPetHearts = (count = 3) => {
    const s = stateRef.current;
    for (let i = 0; i < count; i++) {
      s.hearts.push({
        x: CENTER_X + (i - (count - 1) / 2) * 14 + (Math.random() - 0.5) * 6,
        y: FLOOR_Y - 76 - i * 4,
        vx: (Math.random() - 0.5) * 16,
        vy: -(22 + Math.random() * 14),
        life: -i * 0.14,
        maxLife: 1.15 + Math.random() * 0.25
      });
    }
  };

  const triggerSquash = (sx: number, sy: number) => {
    const s = stateRef.current;
    s.scaleX = sx;
    s.scaleY = sy;
    s.scaleVelX = 0;
    s.scaleVelY = 0;
  };

  const resolveCurrentOutfit = (): OutfitKind => {
    const s = stateRef.current;
    if (s.skin === "vnz-digital") return "digital";
    if (s.skin === "vnz-casual") return "casual";
    if (s.autoOutfitOverride) return s.autoOutfitOverride;
    const isWorkingMode =
      s.activity === "pc" ||
      (s.serverOverride === "running" || s.serverOverride === "review" || s.serverOverride === "waiting");
    return isWorkingMode ? "digital" : "casual";
  };

  const abortClimbGracefully = (reason: ClimbAbortReason) => {
    const s = stateRef.current;
    if (!s.climb || s.climb.phase === "descend" || s.climb.phase === "done") return;
    const awayDir: 1 | -1 = s.cursorScreen.x >= s.winX + CENTER_X ? -1 : 1;
    s.climb = abortClimb(s.climb, reason, awayDir);
    triggerSquash(0.92, 1.1);
    if (reason !== "fullscreen" && reason !== "manual") {
      const line = pickContextualLine({
        context: "climb-abort",
        userName: s.identity.userName,
        petName: s.identity.petName,
        lastLine: s.lastChatLine
      });
      s.lastChatLine = line;
      showTempBubble(line, 2400);
    }
  };

  const beginScreenClimb = (manual: boolean) => {
    const s = stateRef.current;
    // Escalada de tela é exclusiva do Mini-vnz1nxz (Null Signal permanece clássico)
    if (s.skin === "null-signal") return;
    if (s.climbFetching || s.climb !== null || s.dragging || s.throwState !== null) return;
    if (!manual && (!s.climbEnabled || s.isFullscreen || s.activity !== "walk")) return;

    s.climbFetching = true;
    const reqId = ++s.climbReqSeq;
    const disp = findDisplayForWalkX(s.displays, s.winX + WIN_W / 2, s.winY + WIN_H / 2);

    void apiFetch<ScreenContextSnapshot>("/api/pet/sense-screen", {
      method: "POST",
      body: JSON.stringify({
        force: manual,
        excludeRect: { x: Math.round(s.winX), y: Math.round(s.winY), w: WIN_W, h: WIN_H },
        monitorBounds: { x: Math.round(disp.x), y: Math.round(disp.y), w: Math.round(disp.width), h: Math.round(disp.height) },
        maxPlatforms: 48
      })
    })
      .then((snap) => {
        s.climbFetching = false;
        if (reqId !== s.climbReqSeq) return;
        s.lastScreen = snap;
        if (snap.activeApp) s.activeApp = snap.activeApp;
        if (typeof snap.activeTitle === "string") s.activeTitle = snap.activeTitle;
        s.isFullscreen = Boolean(snap.isFullscreen);
        if (typeof snap.mediaPlaying === "boolean") s.mediaPlaying = snap.mediaPlaying;
        if (typeof snap.mediaKind === "string") s.mediaKind = snap.mediaKind;
        if (typeof snap.mediaTitle === "string") s.mediaTitle = snap.mediaTitle;
        if (typeof snap.mediaArtist === "string") s.mediaArtist = snap.mediaArtist;

        if (s.dragging || s.throwState !== null || s.activity !== "walk" || s.serverOverride !== "idle") {
          s.routine = cancelRoutineAction(s.routine, performance.now(), 22_000);
          return;
        }
        if (!manual && (snap.isFullscreen || !s.climbEnabled)) {
          s.routine = cancelRoutineAction(s.routine, performance.now(), 28_000);
          return;
        }

        let plan = pickClimbTarget(snap.platforms, {
          displays: s.displays,
          currentWinX: s.winX,
          currentWinY: s.winY,
          excludeIds: s.recentClimbedIds
        });
        if (!plan && s.recentClimbedIds.length > 0) {
          plan = pickClimbTarget(snap.platforms, {
            displays: s.displays,
            currentWinX: s.winX,
            currentWinY: s.winY
          });
        }

        if (!plan) {
          s.routine = cancelRoutineAction(s.routine, performance.now(), 22_000);
          if (manual) {
            showTempBubble("Não achei apoio livre pra escalar agora 👀", 2400);
          }
          return;
        }

        const now = performance.now();
        s.routine = cancelRoutineAction(s.routine, now, 34_000);
        s.attentionUntil = 0;
        s.spontaneous = null;
        s.returningToBar = false;
        s.climb = createClimbState(plan, s.winX, s.winY, snap.screenHash);
        s.climbStartedAt = now;
        s.climbStartedActiveKey = isNullDotWindow(snap.activeApp, snap.activeTitle)
          ? ""
          : normalizeWindowKey(snap.activeApp, snap.activeTitle);
        s.climbHashCheckAt = now;
        s.climbHashCheckInFlight = false;
        s.recentClimbedIds = [...s.recentClimbedIds.slice(-4), plan.target.id];

        triggerSquash(0.94, 1.07);
        const line = pickContextualLine({
          context: "climb-inspect",
          userName: s.identity.userName,
          petName: s.identity.petName,
          activeApp: snap.activeApp,
          activeTitle: snap.activeTitle,
          label: plan.target.label,
          lastLine: s.lastChatLine
        });
        s.lastChatLine = line;
        showTempBubble(line, 2400);
      })
      .catch(() => {
        s.climbFetching = false;
        s.routine = cancelRoutineAction(s.routine, performance.now(), 24_000);
        if (manual) {
          showTempBubble("Ops, não consegui enxergar a tela agora 😅", 2200);
        }
      });
  };

  const applyRoutineCommand = (
    cmd: { type: string; targetOutfit?: OutfitKind },
    opts?: { manual?: boolean; suppressBubble?: boolean }
  ) => {
    const s = stateRef.current;
    const now = performance.now();
    const say = (
      context: Parameters<typeof pickContextualLine>[0]["context"],
      extra?: Partial<Parameters<typeof pickContextualLine>[0]>,
      ms = 2600
    ) => {
      if (opts?.suppressBubble) return;
      const line = pickContextualLine({
        context,
        userName: s.identity.userName,
        petName: s.identity.petName,
        activeApp: s.activeApp,
        activeTitle: s.activeTitle,
        mediaTitle: s.mediaTitle,
        lastLine: s.lastChatLine,
        ...extra
      });
      s.lastChatLine = line;
      showTempBubble(line, ms, { replacePrompt: Boolean(opts?.manual) });
    };

    switch (cmd.type) {
      case "start-drink":
        triggerSquash(1.06, 0.94);
        say("drink", undefined, 2500);
        break;
      case "start-read":
        triggerSquash(1.08, 0.92);
        say("read", undefined, 2800);
        break;
      case "start-yawn":
        triggerSquash(0.97, 1.04);
        say("yawn", undefined, 2600);
        break;
      case "start-wardrobe": {
        const target = cmd.targetOutfit ?? (resolveCurrentOutfit() === "digital" ? "casual" : "digital");
        s.wardrobeSwapped = false;
        s.wardrobeSparkleStart = now;
        s.wardrobeSparkleUntil = now + 1050;
        s.wardrobeSparkleOutfit = target;
        triggerSquash(1.09, 0.91);
        break;
      }
      case "start-music":
        triggerSquash(1.07, 0.93);
        say("music", undefined, 2800);
        break;
      case "start-biceps":
        triggerSquash(1.1, 0.91);
        say("biceps", undefined, 2800);
        break;
      case "start-pushup":
        triggerSquash(1.14, 0.86);
        spawnDust(5, 0);
        say("pushup", undefined, 2800);
        break;
      case "start-watch-movie":
        triggerSquash(1.09, 0.91);
        // Em tela cheia, entra bem discreto (balão curtinho só uma vez, ou silêncio se não for manual)
        say("watch-movie", undefined, s.isFullscreen ? 1900 : 2600);
        break;
      case "start-nap":
        triggerSquash(1.06, 0.94);
        say("nap", undefined, 2600);
        break;
      case "request-climb":
        beginScreenClimb(Boolean(opts?.manual));
        break;
      case "end-action":
        triggerSquash(1.05, 0.95);
        break;
    }
  };

  const handleManualRoutineTrigger = (action: PetManualRoutineTrigger, suppressBubble = false) => {
    const s = stateRef.current;
    const now = performance.now();

    // Rotina viva/escalada são exclusivas do Mini-vnz1nxz (Digital/Casual): Null Signal fica no modo clássico
    if (s.skin === "null-signal") {
      if (!suppressBubble) {
        showTempBubble("Isso é exclusivo do Mini-vnz1nxz! ✨", 2200, { replacePrompt: true });
      }
      return;
    }

    // Troca de roupa manual funciona em qualquer pose!
    if (action === "wardrobe") {
      const curOutfit = resolveCurrentOutfit();
      const targetOutfit: OutfitKind = curOutfit === "digital" ? "casual" : "digital";
      if (s.skin === "vnz-digital" || s.skin === "vnz-casual") {
        const nextSkin: PetSkinId = targetOutfit === "digital" ? "vnz-digital" : "vnz-casual";
        s.skin = nextSkin;
        setPetSkin(nextSkin);
        void apiFetch("/api/config", {
          method: "PUT",
          body: JSON.stringify({ petSkin: nextSkin })
        }).catch(() => {});
      } else if (s.skin === "vnz-auto") {
        s.autoOutfitOverride = targetOutfit;
      }
      s.wardrobeSparkleStart = now;
      s.wardrobeSparkleUntil = now + 1050;
      s.wardrobeSparkleOutfit = targetOutfit;
      spawnOutfitSpark(targetOutfit);
      triggerSquash(1.12, 0.88);
      if (!suppressBubble) {
        const line = pickContextualLine({
          context: "wardrobe",
          userName: s.identity.userName,
          petName: s.identity.petName,
          outfit: targetOutfit,
          lastLine: s.lastChatLine
        });
        s.lastChatLine = line;
        showTempBubble(line, 2400, { replacePrompt: true });
      }
      return;
    }

    // Limpa interações concorrentes para responder imediatamente ao botão manual
    if (s.mouseSteal?.carryActiveInMain) {
      window.nullDot?.mouseCarry?.({ action: "stop" });
    }
    s.mouseSteal = null;
    s.throwState = null;
    s.climb = null;
    s.climbFetching = false;
    s.climbReqSeq += 1;
    s.spontaneous = null;
    s.attentionUntil = 0;
    s.dropWaitUntil = 0;
    s.returningToBar = false;
    s.dizzyUntil = 0;
    s.recoverUntil = 0;

    // Se estava em atividade fixa (ex.: PC), volta para walk para executar a ação na barra
    if (s.activity !== "walk") {
      s.activity = "walk";
      const disp = findDisplayForWalkX(s.displays, s.winX + WIN_W / 2, s.winY + WIN_H / 2);
      s.winY = disp.y + disp.height - WIN_H;
      void apiFetch("/api/pet/activity", {
        method: "POST",
        body: JSON.stringify({ activity: "walk" })
      }).catch(() => {});
    } else {
      const disp = findDisplayForWalkX(s.displays, s.winX + WIN_W / 2, s.winY + WIN_H / 2);
      const groundY = disp.y + disp.height - WIN_H;
      if (Math.abs(s.winY - groundY) > 8 && action !== "climb") {
        s.winY = groundY;
      }
    }

    const res = triggerRoutineAction(s.routine, action, now, resolveCurrentOutfit());
    s.routine = res.state;
    s.routinePhaseSec = 0;
    s.routineProgress = 0;
    applyRoutineCommand(res.command, { manual: true, suppressBubble });
  };

  const applyActivity = (next: PetActivity, opts?: { announce?: boolean; syncServer?: boolean }) => {
    const s = stateRef.current;
    const changed = s.activity !== next;
    s.activity = next;
    if (changed && s.skin === "vnz-auto") {
      s.autoOutfitOverride = null;
    }
    s.attentionUntil = 0;
    s.dropWaitUntil = 0;
    s.dizzyUntil = 0;
    s.recoverUntil = 0;
    s.pendingDizzyMs = 0;
    s.spontaneous = null;
    s.throwState = null;
    s.climb = null;
    s.climbFetching = false;
    s.climbReqSeq += 1;
    s.routine = cancelRoutineAction(s.routine, performance.now(), 26_000);
    if (s.mouseSteal?.carryActiveInMain) {
      window.nullDot?.mouseCarry?.({ action: "stop" });
    }
    s.mouseSteal = null;
    s.mouseHoverAboveMs = 0;
    s.pettingUntil = 0;

    if (next === "walk") {
      const disp = findDisplayForWalkX(s.displays, s.winX + WIN_W / 2, s.winY + WIN_H / 2);
      const groundY = disp.y + disp.height - WIN_H;
      s.returningToBar = Math.abs(s.winY - groundY) > 6;
      if (s.returningToBar) s.fallVy = 80;
    } else {
      s.returningToBar = false;
      s.walkVx = 0;
    }

    if (changed) {
      triggerSquash(1.13, 0.87);
      if (opts?.announce !== false) {
        showTempBubble(ACTIVITY_BUBBLES[next], 2200, { replacePrompt: true });
      }
    }

    if (opts?.syncServer) {
      void apiFetch("/api/pet/activity", {
        method: "POST",
        body: JSON.stringify({ activity: next })
      }).catch(() => {});
    }
  };

  const handlePromptOptionClick = (prompt: InteractivePrompt, opt: InteractivePromptOption) => {
    const s = stateRef.current;
    const now = performance.now();
    clearPromptSynced();
    s.nextPromptAt = now + randRange(95_000, 155_000);

    // Persiste ack/snooze no Null Dot e, quando action === "done", conclui a tarefa no TaskHub via socket oficial
    const ackId = opt.ackReminderId ?? (opt.ackAction ? prompt.reminderId : undefined);
    if (ackId && opt.ackAction) {
      const removedReminder = opt.ackAction === "done" ? s.reminders.find((r) => r.id === ackId) : undefined;
      s.ackedReminderIds.add(ackId);
      if (opt.ackAction === "done") {
        s.reminders = s.reminders.filter((r) => r.id !== ackId);
      }
      const ackBody: PetReminderAckRequest = {
        id: ackId,
        action: opt.ackAction,
        ...(opt.ackAction === "snooze" ? { snoozeMin: 45 } : {})
      };
      const restoreOnSyncFailure = () => {
        if (opt.ackAction !== "done") return;
        s.ackedReminderIds.delete(ackId);
        if (removedReminder && !s.reminders.some((r) => r.id === ackId)) {
          s.reminders = [removedReminder, ...s.reminders];
        }
        showTempBubble("Não consegui concluir no TaskHub agora — confere lá!", 3600, { replacePrompt: true });
      };
      void apiFetch<PetReminderAckResponse>("/api/pet/reminder-ack", {
        method: "POST",
        body: JSON.stringify(ackBody)
      })
        .then((res) => {
          if (opt.ackAction === "done" && res.taskHubSynced === false) {
            restoreOnSyncFailure();
          }
        })
        .catch(() => {
          restoreOnSyncFailure();
        });
    }

    // Reação física expressiva do personagem conforme a resposta clicada!
    switch (opt.reaction) {
      case "celebrate":
        triggerSquash(0.88, 1.14);
        spawnPetHearts(4);
        spawnDust(6, 0, "rgba(34, 211, 238, 0.78)");
        if (s.activity === "walk" && !s.climb && !s.throwState && s.routine.active === "none") {
          s.spontaneous = { kind: "hop", startedAt: now, until: now + 1800, peakTriggered: false };
        }
        break;
      case "encourage":
        triggerSquash(1.1, 0.9);
        spawnDust(4, 0, "rgba(250, 204, 21, 0.75)");
        if (s.activity === "walk" && !s.climb && !s.throwState && s.routine.active === "none") {
          s.spontaneous = { kind: "wave", startedAt: now, until: now + 2100, peakTriggered: false };
        }
        break;
      case "laugh":
        triggerSquash(1.08, 0.92);
        spawnPetHearts(2);
        s.pettingUntil = Math.max(s.pettingUntil, now + 1500);
        break;
      case "start-climb":
        handleManualRoutineTrigger("climb", true);
        break;
      case "start-drink":
        handleManualRoutineTrigger("drink", true);
        break;
      case "start-biceps":
        handleManualRoutineTrigger("biceps", true);
        break;
      case "start-pushup":
        handleManualRoutineTrigger("pushup", true);
        break;
      case "start-music":
        handleManualRoutineTrigger("music", true);
        break;
      case "start-study":
        applyActivity("study", { announce: false, syncServer: true });
        void apiFetch<{ studyTimer: StudyTimerState }>("/api/pet/study", {
          method: "POST",
          body: JSON.stringify({ action: "start" })
        })
          .then((res) => {
            if (res.studyTimer) s.studyTimer = res.studyTimer;
          })
          .catch(() => {});
        break;
      case "open-panel":
        triggerSquash(1.07, 0.93);
        window.nullDot?.openPanel();
        break;
      case "snooze":
      case "dismiss":
        triggerSquash(1.04, 0.96);
        break;
    }

    if (opt.replyText) {
      showTempBubble(opt.replyText, 2900, { replacePrompt: true });
    }
  };

  useEffect(() => {
    document.body.classList.add("pet-mode");
    return () => document.body.classList.remove("pet-mode");
  }, []);

  useEffect(() => {
    stateRef.current.serverOverride = serverState;
    stateRef.current.serverStateChangedAt = performance.now();
    stateRef.current.nullFrame = 0;
    stateRef.current.nullFrameTimerMs = 0;
  }, [serverState]);

  useEffect(() => {
    stateRef.current.walking = walkingEnabled;
  }, [walkingEnabled]);

  useEffect(() => {
    const s = stateRef.current;
    s.skin = petSkin;
    if (petSkin !== "vnz-auto") {
      s.autoOutfitOverride = null;
    }
    if (petSkin === "null-signal") {
      // Volta ao comportamento clássico: encerra rotina viva, escalada e efeitos novos imediatamente
      const now = performance.now();
      if (s.routine.active !== "none") {
        s.routine = cancelRoutineAction(s.routine, now, 30_000);
      }
      s.wardrobeSparkleUntil = 0;
      s.climbFetching = false;
      s.climbReqSeq += 1;
      if (s.climb) {
        s.climb = null;
        if (s.activity === "walk") {
          s.returningToBar = true;
          s.fallVy = 80;
        }
      }
    }
  }, [petSkin]);

  useEffect(() => {
    const setFallbackReady = () => {
      const s = stateRef.current;
      if (s.ready) return;
      s.displays = [{ id: 0, x: 0, y: 0, width: window.screen.width || 1920, height: window.screen.height || 1080, primary: true }];
      s.winX = 200;
      s.winY = Math.max(0, (window.screen.height || 1080) - WIN_H);
      s.lastSentX = s.winX;
      s.lastSentY = s.winY;
      s.ready = true;
    };

    if (window.nullDot?.getDisplays) {
      window.nullDot
        .getDisplays()
        .then(({ displays, winBounds }) => {
          const s = stateRef.current;
          s.displays = displays;
          s.winX = winBounds.x;
          s.winY = winBounds.y;
          s.lastSentX = winBounds.x;
          s.lastSentY = winBounds.y;
          s.ready = true;
        })
        .catch(setFallbackReady);
    } else {
      setFallbackReady();
    }

    apiFetch<{
      config: PetConfigPayload;
      pet?: { state: AnimState; bubble?: string };
      petIdentity?: PetIdentity;
      studyTimer?: StudyTimerState;
    }>("/api/health")
      .then((h) => {
        const s = stateRef.current;
        if (typeof h.config?.petWalking === "boolean") setWalkingEnabled(h.config.petWalking);
        if (h.config?.petSkin) setPetSkin(h.config.petSkin);
        if (typeof h.config?.petRoutineEnabled === "boolean") s.routineEnabled = h.config.petRoutineEnabled;
        if (typeof h.config?.petClimbEnabled === "boolean") s.climbEnabled = h.config.petClimbEnabled;
        if (typeof h.config?.petTaskReminders === "boolean") s.taskRemindersEnabled = h.config.petTaskReminders;
        if (h.petIdentity?.userName) {
          s.identity = {
            userName: h.petIdentity.userName,
            petName: h.petIdentity.petName || "Null Dot"
          };
        }
        if (h.studyTimer) {
          s.studyTimer = h.studyTimer;
        }
        if (isValidActivity(h.config?.petActivity)) {
          applyActivity(h.config.petActivity, { announce: false });
        }
        if (h.pet?.state) {
          setServerState(h.pet.state);
          if (h.pet.bubble) setBubbleSynced(h.pet.bubble);
        }
      })
      .catch(() => {});

    apiFetch<PetContextResponse>("/api/pet/context")
      .then((ctx) => {
        const s = stateRef.current;
        if (ctx.identity?.userName) s.identity = ctx.identity;
        if (ctx.activeApp) s.activeApp = ctx.activeApp;
        if (typeof ctx.activeTitle === "string") s.activeTitle = ctx.activeTitle;
        s.isFullscreen = Boolean(ctx.isFullscreen);
        s.mediaPlaying = Boolean(ctx.mediaPlaying);
        s.mediaKind = ctx.mediaKind ?? (ctx.mediaPlaying ? "music" : "none");
        s.mediaTitle = ctx.mediaTitle ?? "";
        s.mediaArtist = ctx.mediaArtist ?? "";
        if (ctx.lastScreen) s.lastScreen = ctx.lastScreen;
        if (Array.isArray(ctx.reminders)) s.reminders = ctx.reminders;
        if (ctx.summary) s.taskSummary = ctx.summary;
        if (Array.isArray(ctx.ackedIds)) {
          s.ackedReminderIds = new Set(ctx.ackedIds);
        }
      })
      .catch(() => {});

    const unsubDisplays = window.nullDot?.onDisplaysChanged((displays) => {
      stateRef.current.displays = displays;
    });

    const recordRoutineActionId = (id?: string): boolean => {
      if (!id) return true;
      const set = stateRef.current.handledRoutineActionIds;
      if (set.has(id)) return false;
      set.add(id);
      if (set.size > 40) {
        const oldest = set.values().next().value;
        if (oldest) set.delete(oldest);
      }
      return true;
    };

    const unsubWs = connectWs((evt) => {
      const s = stateRef.current;
      if (evt.type === "pet:state") {
        const p = evt.payload as { state: AnimState; bubble?: string };
        setServerState(p.state);
        if (p.bubble) {
          clearPromptSynced();
          setBubbleSynced(p.bubble);
        } else if (p.state === "idle") {
          setBubbleSynced("");
        }
      } else if (evt.type === "pet:study") {
        const p = evt.payload as StudyTimerState;
        if (p && typeof p.running === "boolean") {
          s.studyTimer = p;
        }
      } else if (evt.type === "pet:activity") {
        const p = evt.payload as { activity?: unknown };
        if (isValidActivity(p.activity)) {
          applyActivity(p.activity, { announce: true });
        }
      } else if (evt.type === "pet:config") {
        const p = evt.payload as PetConfigPayload;
        if (typeof p.petWalking === "boolean") setWalkingEnabled(p.petWalking);
        if (typeof p.petRoutineEnabled === "boolean") {
          s.routineEnabled = p.petRoutineEnabled;
          if (!p.petRoutineEnabled && s.routine.active !== "none" && !s.routine.manualOverride) {
            s.routine = cancelRoutineAction(s.routine, performance.now(), 25_000);
          }
        }
        if (typeof p.petClimbEnabled === "boolean") {
          s.climbEnabled = p.petClimbEnabled;
          if (!p.petClimbEnabled && s.climb) {
            abortClimbGracefully("manual");
          }
        }
        if (typeof p.petTaskReminders === "boolean") {
          s.taskRemindersEnabled = p.petTaskReminders;
        }
        if (isValidActivity(p.petActivity)) {
          applyActivity(p.petActivity, { announce: true });
        }
        if (p.petSkin) {
          setPetSkin(p.petSkin);
          triggerSquash(1.12, 0.88);
          showTempBubble(
            p.petSkin === "vnz-digital"
              ? "Modo Digital!"
              : p.petSkin === "vnz-casual"
                ? "Modo Casual!"
                : p.petSkin === "vnz-auto"
                  ? "Roupa Automática!"
                  : "Skin Null Signal!",
            2200,
            { replacePrompt: true }
          );
        }
      } else if (evt.type === "pet:assets-synced") {
        setAssetVersion(Date.now());
        showTempBubble("Atlas atualizado!", 2200, { replacePrompt: true });
      } else if (evt.type === "pet:screen") {
        const p = evt.payload as PetScreenEventPayload;
        if (!p) return;
        if (typeof p.activeApp === "string") s.activeApp = p.activeApp;
        if (typeof p.activeTitle === "string") s.activeTitle = p.activeTitle;
        if (typeof p.isFullscreen === "boolean") s.isFullscreen = p.isFullscreen;
        if (typeof p.mediaPlaying === "boolean") s.mediaPlaying = p.mediaPlaying;
        if (typeof p.mediaKind === "string") s.mediaKind = p.mediaKind;
        else if (typeof p.mediaPlaying === "boolean" && !p.mediaPlaying) s.mediaKind = "none";
        if (typeof p.mediaTitle === "string") s.mediaTitle = p.mediaTitle;
        if (typeof p.mediaArtist === "string") s.mediaArtist = p.mediaArtist;

        if (p.mode === "snapshot") {
          s.lastScreen = p;
        }

        // Segurança UX crítica: se o usuário mudou de janela/aba, entrou em tela cheia ou deu play em filme durante a escalada, desce já!
        // (títulos são normalizados p/ ignorar contadores dinâmicos tipo "976 MB" / "(3)" e o próprio Null Dot)
        if (s.climb && s.climb.phase !== "descend" && s.climb.phase !== "done") {
          if (s.isFullscreen || s.mediaKind === "movie" || s.mediaKind === "video") {
            abortClimbGracefully("fullscreen");
          } else if (!s.climbStartedActiveKey && !isNullDotWindow(s.activeApp, s.activeTitle) && s.activeApp) {
            // Escalada começou com o próprio Null Dot focado: adota a 1ª janela real como referência
            s.climbStartedActiveKey = normalizeWindowKey(s.activeApp, s.activeTitle);
          } else if (
            s.climbStartedActiveKey &&
            s.activeApp &&
            !isNullDotWindow(s.activeApp, s.activeTitle) &&
            normalizeWindowKey(s.activeApp, s.activeTitle) !== s.climbStartedActiveKey
          ) {
            abortClimbGracefully("page-changed");
          }
        }
      } else if (evt.type === "pet:reminder") {
        const p = evt.payload as PetReminderEventPayload;
        if (!p) return;
        if (Array.isArray(p.reminders)) s.reminders = p.reminders;
        if (p.summary) s.taskSummary = p.summary;

        const canShowReminder =
          s.taskRemindersEnabled &&
          !s.isFullscreen &&
          !s.dragging &&
          !s.throwState &&
          s.serverOverride === "idle" &&
          !s.mouseSteal &&
          s.routine.active !== "watch-movie" &&
          s.routine.active !== "nap" &&
          s.activity !== "bed" &&
          s.activity !== "prayer" &&
          s.activity !== "devotional" &&
          !promptRef.current;

        if (canShowReminder) {
          const orderedReminders = p.reminder
            ? [p.reminder, ...(p.reminders ?? []).filter((r) => r.id !== p.reminder.id)]
            : p.reminders ?? [];
          const prompt = buildTaskHubReminderPrompt({
            userName: s.identity.userName,
            petName: s.identity.petName,
            reminders: orderedReminders,
            summary: p.summary,
            ackedIds: s.ackedReminderIds
          });
          if (prompt) {
            s.lastPromptCategory = prompt.category;
            s.nextPromptAt = performance.now() + randRange(120_000, 180_000);
            triggerSquash(1.07, 0.93);
            showInteractivePrompt(prompt);
          }
        }
      } else if (evt.type === "pet:routine-action") {
        const p = evt.payload as PetRoutineActionPayload;
        if (!p || !isValidRoutineTrigger(p.action)) return;
        if (!recordRoutineActionId(p.id)) return;
        handleManualRoutineTrigger(p.action);
      }
    });

    const unsubCursor = window.nullDot?.onCursorScreenPoint((pt) => {
      const s = stateRef.current;
      const nowPerf = performance.now();
      const movedAt =
        typeof pt.movedAt === "number" && pt.movedAt > 0
          ? pt.movedAt
          : pt.x !== s.cursorScreen.x || pt.y !== s.cursorScreen.y
            ? Date.now()
            : s.cursorScreen.movedAt;

      if (s.prevCursorAt > 0) {
        const dtMs = Math.max(8, nowPerf - s.prevCursorAt);
        const speed = (Math.hypot(pt.x - s.prevCursorX, pt.y - s.prevCursorY) / dtMs) * 1000;
        s.cursorSpeedPxSec = s.cursorSpeedPxSec * 0.45 + speed * 0.55;
      }
      s.prevCursorX = pt.x;
      s.prevCursorY = pt.y;
      s.prevCursorAt = nowPerf;
      s.cursorScreen = { x: pt.x, y: pt.y, active: true, movedAt };

      if (typeof pt.idleSec === "number" && Number.isFinite(pt.idleSec)) {
        const nextIdle = Math.max(0, pt.idleSec);
        if (s.systemIdleSec >= 2 && nextIdle === 0) {
          s.userInputBurstAt = nowPerf;
        }
        s.systemIdleSec = nextIdle;
        s.hasSystemIdle = true;
      }
    });

    const unsubUserIdle = window.nullDot?.onUserIdle?.((info) => {
      const s = stateRef.current;
      if (typeof info?.idleSec === "number" && Number.isFinite(info.idleSec)) {
        const nextIdle = Math.max(0, info.idleSec);
        if (s.systemIdleSec >= 2 && nextIdle === 0) {
          s.userInputBurstAt = performance.now();
        }
        s.systemIdleSec = nextIdle;
        s.hasSystemIdle = true;
      }
    });

    const unsubMouseEscaped = window.nullDot?.onMouseEscaped?.(() => {
      const s = stateRef.current;
      const ms = s.mouseSteal;
      if (!ms || ms.phase === "escaped" || ms.phase === "done") return;
      ms.carryActiveInMain = false;
      ms.phase = "escaped";
      ms.phaseStartedAt = performance.now();
      ms.accumCarryDx = 0;
      ms.accumCarryDy = 0;
      s.walkVx = 0;
      triggerSquash(1.18, 0.84);
      spawnDust(6, -ms.carryDir * 34);
      const line = MOUSE_STEAL_ESCAPE_LINES[Math.floor(Math.random() * MOUSE_STEAL_ESCAPE_LINES.length)];
      showTempBubble(line, 2200, { replacePrompt: true });
    });

    const unsubCmd = window.nullDot?.onPetCommand((rawCmd) => {
      const cmd = rawCmd as {
        type: string;
        activity?: PetActivity;
        action?: ApiRoutineAction;
        id?: string;
        totalMs?: number;
      };
      const s = stateRef.current;
      if (cmd.type === "study-stopped") {
        const totalSec = Math.floor((cmd.totalMs ?? 0) / 1000);
        applyActivity("walk", { announce: false, syncServer: false });
        triggerSquash(1.16, 0.84);
        spawnDust(6, 0, "rgba(34, 211, 238, 0.75)");
        showTempBubble(`Mandou bem, ${s.identity.userName}! ${formatStudySummary(totalSec)} de foco! 🔥`, 4500, {
          replacePrompt: true
        });
      } else if (cmd.type === "set-activity" && isValidActivity(cmd.activity)) {
        applyActivity(cmd.activity, { announce: true, syncServer: false });
      } else if (cmd.type === "toggle-seat" || cmd.type === "toggle-walk") {
        applyActivity(s.activity === "walk" ? "pc" : "walk", { announce: true, syncServer: true });
      } else if (cmd.type === "return-bar") {
        applyActivity("walk", { announce: true, syncServer: true });
        s.returningToBar = true;
      } else if (cmd.type === "routine-action" && isValidRoutineTrigger(cmd.action)) {
        if (!recordRoutineActionId(cmd.id)) return;
        handleManualRoutineTrigger(cmd.action);
      }
    });

    return () => {
      if (stateRef.current.mouseSteal?.carryActiveInMain) {
        window.nullDot?.mouseCarry?.({ action: "stop" });
      }
      unsubDisplays?.();
      unsubWs();
      unsubCursor?.();
      unsubUserIdle?.();
      unsubMouseEscaped?.();
      unsubCmd?.();
      if (clickTimerRef.current) window.clearTimeout(clickTimerRef.current);
      if (localBubbleTimerRef.current) window.clearTimeout(localBubbleTimerRef.current);
      if (promptTimerRef.current) window.clearTimeout(promptTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const q = `?v=${assetVersion}`;
    type AtlasKey = "digitalMov" | "casualMov" | "digitalRotina" | "casualRotina" | "nullSheet";
    const atlasUrls: Record<AtlasKey, string> = {
      digitalMov: `${MOV_OUTFIT_META.digital.url}${q}`,
      casualMov: `${MOV_OUTFIT_META.casual.url}${q}`,
      digitalRotina: `${ROUTINE_ATLAS.urls.digital}${q}`,
      casualRotina: `${ROUTINE_ATLAS.urls.casual}${q}`,
      nullSheet: `./assets/null-signal-spritesheet.webp`
    };
    const imgs: Record<AtlasKey, HTMLImageElement> = {
      digitalMov: new Image(),
      casualMov: new Image(),
      digitalRotina: new Image(),
      casualRotina: new Image(),
      nullSheet: new Image()
    };
    const atlasLoaded: Record<AtlasKey, boolean> = {
      digitalMov: false,
      casualMov: false,
      digitalRotina: false,
      casualRotina: false,
      nullSheet: false
    };
    const atlasLastUsed: Record<AtlasKey, number> = {
      digitalMov: 0,
      casualMov: 0,
      digitalRotina: 0,
      casualRotina: 0,
      nullSheet: 0
    };
    const ATLAS_EVICT_MS = 12_000;
    let lastEvictCheck = performance.now();

    const requestAtlas = (key: AtlasKey, nowMs: number): HTMLImageElement => {
      atlasLastUsed[key] = nowMs;
      const img = imgs[key];
      if (!atlasLoaded[key]) {
        atlasLoaded[key] = true;
        img.src = atlasUrls[key];
      }
      return img;
    };

    const evictUnusedAtlases = (nowMs: number, keepKeys: ReadonlySet<AtlasKey>) => {
      if (nowMs - lastEvictCheck < 4_000) return;
      lastEvictCheck = nowMs;
      (Object.keys(imgs) as AtlasKey[]).forEach((key) => {
        if (keepKeys.has(key)) return;
        if (atlasLoaded[key] && nowMs - atlasLastUsed[key] > ATLAS_EVICT_MS) {
          atlasLoaded[key] = false;
          imgs[key].src = "";
        }
      });
    };

    let rafId = 0;
    let last = performance.now();
    let lastDrawAt = 0;

    const tick = (now: number) => {
      const dt = Math.min(50, Math.max(1, now - last));
      const dtSec = dt / 1000;
      last = now;

      const s = stateRef.current;
      const canvas = canvasRef.current;

      if (s.ready) {
        const combined = getCombinedBounds(s.displays);
        const walkMinX = combined.minX + 8;
        const walkMaxX = Math.max(walkMinX + 8, combined.maxX - WIN_W - 8);
        const walkDisplay = findDisplayForWalkX(s.displays, s.winX + WIN_W / 2, s.winY + WIN_H / 2);
        const groundY = walkDisplay.y + walkDisplay.height - WIN_H;
        const timeSec = now / 1000;

        if (s.dragging) {
          if (now - s.lastDragTime > 45) {
            s.dragVx *= Math.pow(0.07, dtSec);
            s.dragVy *= Math.pow(0.07, dtSec);
          }
          s.shakeEnergy = Math.max(0, s.shakeEnergy - dtSec * 26);
        } else {
          s.dragVx *= Math.pow(0.02, dtSec);
          s.dragVy *= Math.pow(0.02, dtSec);
          s.shakeEnergy = Math.max(0, s.shakeEnergy - dtSec * 45);
        }

        // Decai velocidade medida do cursor quando para de mexer
        if (now - s.prevCursorAt > 90) {
          s.cursorSpeedPxSec *= Math.pow(0.04, dtSec);
        }

        // Vetor do cursor em relação ao rosto do personagem (olhar 9x9 vivo + roubar mouse + segurança escalada)
        const faceScreenX = s.winX + CENTER_X + (s.activity === "study" ? -22 : 0);
        const faceScreenY = s.winY + FLOOR_Y - 54;
        const curDx = s.cursorScreen.x - faceScreenX;
        const curDy = s.cursorScreen.y - faceScreenY;
        const curDist = Math.hypot(curDx, curDy);
        const nowWall = Date.now();
        const cursorIdleMs = s.cursorScreen.active ? Math.max(0, nowWall - s.cursorScreen.movedAt) : 0;
        const cursorStationarySec = cursorIdleMs / 1000;
        const effectiveIdleSec = s.hasSystemIdle ? s.systemIdleSec : cursorStationarySec;
        const cursorMovedRecently = s.cursorScreen.active && cursorIdleMs < 450;
        const cursorActiveForGaze = s.cursorScreen.active && (cursorIdleMs < 5500 || curDist < 380);
        const cursorNearPet =
          s.cursorScreen.active && Math.abs(curDx) <= 145 && curDy >= -135 && curDy <= 65;

        // Segurança UX durante escalada: cursor passando rápido em cima dele OU atividade súbita (scroll/teclado)
        if (s.climb && s.climb.phase !== "descend" && s.climb.phase !== "done") {
          if (s.isFullscreen) {
            abortClimbGracefully("fullscreen");
          } else if (now - s.climbStartedAt > 750 && curDist < 68 && s.cursorSpeedPxSec > 320 && cursorMovedRecently) {
            abortClimbGracefully("cursor-near");
          } else if (
            !s.climbHashCheckInFlight &&
            now - s.climbHashCheckAt > 4200 &&
            (s.climb.phase === "walk-word" || s.climb.phase === "ledge-sit") &&
            s.hasSystemIdle &&
            s.userInputBurstAt > s.climbHashCheckAt
          ) {
            // Usuário rolou a página ou interagiu no teclado: verifica leve se a tela mudou (sem loop frenético!)
            s.climbHashCheckAt = now;
            s.climbHashCheckInFlight = true;
            const checkDisp = findDisplayForWalkX(s.displays, s.winX + WIN_W / 2, s.winY + WIN_H / 2);
            void apiFetch<ScreenContextSnapshot>("/api/pet/sense-screen", {
              method: "POST",
              body: JSON.stringify({
                force: true,
                excludeRect: { x: Math.round(s.winX), y: Math.round(s.winY), w: WIN_W, h: WIN_H },
                monitorBounds: {
                  x: Math.round(checkDisp.x),
                  y: Math.round(checkDisp.y),
                  w: Math.round(checkDisp.width),
                  h: Math.round(checkDisp.height)
                },
                maxPlatforms: 24
              })
            })
              .then((snap) => {
                s.climbHashCheckInFlight = false;
                s.lastScreen = snap;
                if (snap.isFullscreen) {
                  abortClimbGracefully("fullscreen");
                }
              })
              .catch(() => {
                s.climbHashCheckInFlight = false;
              });
          }
        }

        // Resolve roupa ativa (Automático: Digital no PC/trabalhando; ou alternância orgânica da rotina!)
        const isWorkingMode =
          s.activity === "pc" ||
          (s.serverOverride !== "idle" &&
            (s.serverOverride === "running" || s.serverOverride === "review" || s.serverOverride === "waiting"));
        const resolvedOutfit: OutfitKind =
          s.skin === "vnz-digital"
            ? "digital"
            : s.skin === "vnz-casual"
              ? "casual"
              : s.autoOutfitOverride ?? (isWorkingMode ? "digital" : "casual");

        if (s.skin !== "null-signal" && resolvedOutfit !== s.lastResolvedOutfit) {
          s.lastResolvedOutfit = resolvedOutfit;
          spawnOutfitSpark(resolvedOutfit);
          triggerSquash(1.11, 0.9);
        }

        // Avança o Diretor de Rotina Viva (água, leitura, música, bíceps, flexão, troca de roupa, escalada, bocejo)
        // — exclusivo do Mini-vnz1nxz: com Null Signal a rotina fica permanentemente bloqueada (modo clássico)
        const routineBlockedByBusy =
          s.skin === "null-signal" ||
          s.dragging ||
          s.throwState !== null ||
          s.climb !== null ||
          s.serverOverride !== "idle" ||
          s.mouseSteal !== null ||
          now < s.pettingUntil ||
          now < s.dizzyUntil ||
          now < s.recoverUntil ||
          s.returningToBar;

        const canStartNewRoutine =
          s.routineEnabled &&
          !s.climbFetching &&
          !promptRef.current &&
          now >= s.attentionUntil &&
          s.spontaneous === null;

        const routineRes = stepRoutineDirector(s.routine, {
          nowMs: now,
          routineEnabled: canStartNewRoutine,
          climbEnabled: s.climbEnabled,
          isFullscreen: s.isFullscreen,
          manualActivity: s.activity,
          isBusy: routineBlockedByBusy,
          idleSec: effectiveIdleSec,
          cursorStationarySec,
          canAutoWardrobe: s.skin === "vnz-auto",
          currentOutfit: resolvedOutfit,
          mediaPlaying: s.mediaPlaying,
          mediaKind: s.mediaKind
        });
        s.routine = routineRes.state;
        s.routinePhaseSec = routineRes.phaseSec;
        s.routineProgress = routineRes.progress;

        for (const cmd of routineRes.commands) {
          applyRoutineCommand(cmd, { manual: false });
        }

        // No ponto médio da troca automática de roupa (`wardrobe`), aplica o novo outfit com sparkle!
        if (
          s.routine.active === "wardrobe" &&
          !s.wardrobeSwapped &&
          s.routineProgress >= 0.48
        ) {
          s.wardrobeSwapped = true;
          const nextOutfit = s.routine.wardrobeTargetOutfit ?? (resolvedOutfit === "digital" ? "casual" : "digital");
          if (s.skin === "vnz-auto") {
            s.autoOutfitOverride = nextOutfit;
          }
          spawnOutfitSpark(nextOutfit);
          triggerSquash(0.9, 1.12);
          const line = pickContextualLine({
            context: "wardrobe",
            userName: s.identity.userName,
            petName: s.identity.petName,
            outfit: nextOutfit,
            lastLine: s.lastChatLine
          });
          s.lastChatLine = line;
          showTempBubble(line, 2400);
        }

        const activeRoutineVisual: Exclude<RoutineActiveKind, "none" | "climb-request"> | null =
          s.routine.active !== "none" && s.routine.active !== "climb-request" ? s.routine.active : null;

        // Desperta atenção por proximidade global quando o usuário move o mouse perto (sem interromper rotina ativa)
        if (
          !s.dragging &&
          !s.throwState &&
          !s.climb &&
          !activeRoutineVisual &&
          s.activity === "walk" &&
          s.serverOverride === "idle" &&
          !s.mouseSteal &&
          now >= s.pettingUntil &&
          now >= s.dizzyUntil &&
          now >= s.recoverUntil &&
          curDist < 125 &&
          (cursorMovedRecently || (now < s.attentionUntil && cursorNearPet))
        ) {
          if (now >= s.attentionUntil && now >= s.attentionCooldownUntil && cursorMovedRecently) {
            s.attentionUntil = now + ATTENTION_DURATION_MS;
            s.returningToBar = false;
            s.spontaneous = null;
            triggerSquash(1.05, 0.95);
          } else if (now < s.attentionUntil && cursorNearPet) {
            s.attentionUntil = Math.max(s.attentionUntil, now + 1500);
          }
        }

        let highMode:
          | "dragging"
          | "server"
          | "throwing"
          | "mouse-steal"
          | "petting"
          | "dizzy"
          | "recover"
          | "pc"
          | "devotional"
          | "prayer"
          | "bed"
          | "study"
          | "climb"
          | "drink"
          | "read"
          | "yawn"
          | "wardrobe"
          | "music"
          | "biceps"
          | "pushup"
          | "watch-movie"
          | "nap"
          | "attention"
          | "spontaneous"
          | "drop-pause"
          | "falling"
          | "walking"
          | "idle" = "idle";

        if (s.dragging) highMode = "dragging";
        else if (s.serverOverride !== "idle") highMode = "server";
        else if (s.throwState !== null && s.throwState.active) highMode = "throwing";
        else if (s.mouseSteal !== null) highMode = "mouse-steal";
        else if (now < s.pettingUntil) highMode = "petting";
        else if (now < s.dizzyUntil) highMode = "dizzy";
        else if (now < s.recoverUntil) highMode = "recover";
        else if (s.activity !== "walk") highMode = s.activity;
        else if (s.climb !== null) highMode = "climb";
        else if (activeRoutineVisual !== null) highMode = activeRoutineVisual;
        else if (now < s.attentionUntil) highMode = "attention";
        else {
          if (s.attentionUntil > 0 && now >= s.attentionUntil) {
            s.attentionUntil = 0;
            s.attentionCooldownUntil = now + ATTENTION_COOLDOWN_MS;
          }
          if (s.spontaneous && now >= s.spontaneous.until) {
            s.spontaneous = null;
            s.nextSpontaneousAt = now + randRange(18000, 32000);
          }

          if (s.returningToBar && Math.abs(s.winY - groundY) > 2) {
            highMode = now < s.dropWaitUntil ? "drop-pause" : "falling";
          } else if (s.spontaneous && now < s.spontaneous.until) {
            highMode = "spontaneous";
          } else if (s.walking) {
            highMode = "walking";
          } else {
            highMode = "idle";
          }
        }

        // Detecta mouse parado perto do personagem OU encontrado durante a caminhada para tentar roubar e fugir!
        if (
          s.activity === "walk" &&
          (highMode === "walking" || highMode === "attention" || highMode === "idle") &&
          !s.isFullscreen &&
          !promptRef.current &&
          cursorNearPet &&
          cursorIdleMs >= 850 &&
          now >= s.mouseStealCooldownUntil
        ) {
          const gainFactor = highMode === "walking" ? 2.4 : 1.0;
          s.mouseHoverAboveMs += dt * gainFactor;
          if (s.mouseHoverAboveMs >= 1150) {
            s.mouseHoverAboveMs = 0;
            s.spontaneous = null;
            const spaceRight = walkMaxX - s.winX;
            const spaceLeft = s.winX - walkMinX;
            let carryDir: 1 | -1 = spaceRight >= spaceLeft ? 1 : -1;
            if (spaceRight > 260 && spaceLeft > 260) {
              carryDir = Math.random() < 0.5 ? 1 : -1;
            }
            const availDist = carryDir === 1 ? spaceRight - 16 : spaceLeft - 16;
            const carryMaxDist = clamp(availDist, 140, randRange(340, 480));
            s.mouseSteal = {
              phase: "notice",
              startedAt: now,
              startedAtWall: nowWall,
              phaseStartedAt: now,
              carryDir,
              carryDist: 0,
              carryMaxDist,
              accumCarryDx: 0,
              accumCarryDy: 0,
              lastStepSentAt: now,
              carryActiveInMain: false,
              grabStarted: false
            };
            highMode = "mouse-steal";
            triggerSquash(1.08, 0.92);
            showTempBubble(Math.random() < 0.5 ? "Opa... mouse dando sopa? 👀" : "Ei... esse mouse é meu! 😈", 1800);
          }
        } else if (highMode !== "mouse-steal") {
          s.mouseHoverAboveMs = Math.max(0, s.mouseHoverAboveMs - dt * 2.5);
        }

        // Perguntas interativas periódicas (TaskHub conversacional + rotina de água/treino/estudo/escalada/música)
        if (
          now >= s.nextPromptAt &&
          !bubbleRef.current &&
          !promptRef.current &&
          !s.isFullscreen &&
          (highMode === "walking" || highMode === "idle" || highMode === "pc" || highMode === "attention")
        ) {
          // Null Signal (clássico): só lembretes do TaskHub, sem perguntas que disparam rotina/escalada
          const prompt: InteractivePrompt | null =
            s.skin === "null-signal"
              ? s.taskRemindersEnabled
                ? buildTaskHubReminderPrompt({
                    userName: s.identity.userName,
                    petName: s.identity.petName,
                    reminders: s.reminders,
                    summary: s.taskSummary,
                    ackedIds: s.ackedReminderIds
                  })
                : null
              : pickInteractivePrompt({
                  userName: s.identity.userName,
                  petName: s.identity.petName,
                  reminders: s.reminders,
                  summary: s.taskSummary,
                  ackedReminderIds: s.ackedReminderIds,
                  taskRemindersEnabled: s.taskRemindersEnabled,
                  climbEnabled: s.climbEnabled,
                  mediaPlaying: s.mediaPlaying,
                  mediaTitle: s.mediaTitle,
                  lastCategory: s.lastPromptCategory
                });
          s.nextPromptAt = now + randRange(105_000, 165_000);
          if (prompt) {
            s.lastPromptCategory = prompt.category;
            s.nextChatAt = Math.max(s.nextChatAt, now + 38_000);
            triggerSquash(1.06, 0.94);
            showInteractivePrompt(prompt);
          }
        }

        // Conversas espontâneas contextuais (usa userName/petName reais + comentários curtos sobre o app ativo!)
        if (
          now >= s.nextChatAt &&
          !bubbleRef.current &&
          !promptRef.current &&
          !s.isFullscreen &&
          highMode !== "dragging" &&
          highMode !== "throwing" &&
          highMode !== "server" &&
          highMode !== "mouse-steal" &&
          highMode !== "dizzy" &&
          highMode !== "falling" &&
          highMode !== "climb"
        ) {
          const hasAppInfo = Boolean(s.activeApp && !s.activeApp.toLowerCase().includes("null"));
          const useAppComment =
            hasAppInfo && (s.activity === "walk" || s.activity === "pc") && Math.random() < 0.36;
          const line = pickContextualLine({
            context: useAppComment ? "app-comment" : s.activity,
            userName: s.identity.userName,
            petName: s.identity.petName,
            activeApp: s.activeApp,
            activeTitle: s.activeTitle,
            mediaTitle: s.mediaTitle,
            lastLine: s.lastChatLine
          });
          s.lastChatLine = line;
          showTempBubble(line, 3600);
          s.nextChatAt = now + randRange(42_000, 74_000);
        }

        // Passo da física de escalada (precisamos do resultado antes do gaze para usar gazeTargetX/Y!)
        let climbVisualPhase: ClimbVisualPhase | null = null;
        let climbLandFlash = 0;
        let climbWallSide: -1 | 1 = 1;
        let climbLabel: string | undefined;
        let climbGazeX = 0;
        let climbGazeY = 0;
        let climbLiftPx = 0;
        let climbTilt = 0;
        let climbDir: 1 | -1 = s.dir;

        if (highMode === "climb" && s.climb) {
          const climbRes = stepClimbMotion(s.climb, dtSec, {
            displays: s.displays,
            platforms: s.lastScreen?.platforms,
            screenHash: s.lastScreen?.screenHash
          });
          s.climb = climbRes.done ? null : climbRes.state;
          s.winX = climbRes.winX;
          s.winY = climbRes.winY;
          s.dir = climbRes.dir;
          s.walkDist += climbRes.walkDistDelta;
          climbVisualPhase = climbRes.visualPhase;
          climbLandFlash = climbRes.landFlash;
          climbWallSide = climbRes.wallSide;
          climbLabel = climbRes.activePlatform?.label;
          climbGazeX = climbRes.gazeTargetX;
          climbGazeY = climbRes.gazeTargetY;
          climbLiftPx = climbRes.liftPx;
          climbTilt = climbRes.tilt;
          climbDir = climbRes.dir;

          for (const ev of climbRes.events) {
            if (ev.squashX && ev.squashY) {
              triggerSquash(ev.squashX, ev.squashY);
            }
            if (ev.type === "hop-takeoff") {
              spawnDust(4, -s.dir * 20, "rgba(34, 211, 238, 0.65)");
              if (ev.phase === "hop-word") {
                const line = pickContextualLine({
                  context: "hop-word",
                  userName: s.identity.userName,
                  petName: s.identity.petName,
                  label: ev.platform?.label,
                  lastLine: s.lastChatLine
                });
                s.lastChatLine = line;
                showTempBubble(line, 2100);
              }
            } else if (ev.type === "land-word") {
              spawnDust(5, 0, "rgba(34, 211, 238, 0.72)");
            } else if (ev.type === "climb-effort") {
              spawnDust(2, -climbRes.wallSide * 18, "rgba(226, 232, 240, 0.55)");
            } else if (ev.type === "phase-changed") {
              if (ev.phase === "walk-word") {
                const line = pickContextualLine({
                  context: "walk-word",
                  userName: s.identity.userName,
                  petName: s.identity.petName,
                  label: ev.platform?.label,
                  lastLine: s.lastChatLine
                });
                s.lastChatLine = line;
                showTempBubble(line, 2400);
              } else if (ev.phase === "ledge-sit") {
                const line = pickContextualLine({
                  context: "ledge-sit",
                  userName: s.identity.userName,
                  petName: s.identity.petName,
                  label: ev.platform?.label,
                  lastLine: s.lastChatLine
                });
                s.lastChatLine = line;
                showTempBubble(line, 2600);
              }
            } else if (ev.type === "aborted-page-change") {
              const line = pickContextualLine({
                context: "climb-abort",
                userName: s.identity.userName,
                petName: s.identity.petName,
                lastLine: s.lastChatLine
              });
              s.lastChatLine = line;
              showTempBubble(line, 2400);
            } else if (ev.type === "finished") {
              spawnDust(7, 0, "rgba(220, 228, 244, 0.78)");
            }
          }
        }

        // Atualiza as molas criticamente amortecidas de olhar 9x9 vivo em TODOS os modos!
        const cursorNormStrength = easeSmoothstep(clamp((curDist - 12) / 140, 0, 1));
        const cursorDirX = (curDx / Math.max(curDist, 1)) * cursorNormStrength;
        const cursorDirY = (curDy / Math.max(curDist, 1)) * cursorNormStrength;

        if ((highMode === "attention" || highMode === "drop-pause" || highMode === "idle") && s.cursorScreen.active) {
          s.gaze.targetX = cursorDirX;
          s.gaze.targetY = cursorDirY;
        } else if (highMode === "climb") {
          if (climbVisualPhase === "ledge-sit" && cursorActiveForGaze) {
            s.gaze.targetX = cursorDirX * 0.82;
            s.gaze.targetY = cursorDirY * 0.76;
          } else {
            s.gaze.targetX = climbGazeX;
            s.gaze.targetY = climbGazeY;
          }
        } else if (highMode === "pc" || highMode === "study") {
          if (cursorActiveForGaze) {
            s.gaze.targetX = cursorDirX * 0.62;
            s.gaze.targetY = cursorDirY * 0.56;
          } else {
            s.gaze.targetX = 0;
            s.gaze.targetY = 0;
          }
        } else if (highMode === "read") {
          if (s.cursorScreen.active && (cursorIdleMs < 4200 || curDist < 260)) {
            s.gaze.targetX = cursorDirX * 0.65;
            s.gaze.targetY = clamp(cursorDirY * 0.55, -0.45, 0.55);
          } else {
            // Olhando naturalmente para as páginas do livro da esquerda para a direita!
            s.gaze.targetX = Math.sin(timeSec * 1.15) * 0.24;
            s.gaze.targetY = 0.44;
          }
        } else if (highMode === "drink" || highMode === "music" || highMode === "biceps") {
          if (cursorActiveForGaze) {
            s.gaze.targetX = cursorDirX * 0.58;
            s.gaze.targetY = cursorDirY * 0.52;
          } else {
            s.gaze.targetX = 0;
            s.gaze.targetY = 0;
          }
        } else if (highMode === "walking" && s.cursorScreen.active && curDist < 320) {
          // Olhar sutil de cabeça enquanto caminha (sem travar a passada das pernas)
          s.gaze.targetX = cursorDirX * 0.42;
          s.gaze.targetY = cursorDirY * 0.35;
        } else {
          s.gaze.targetX = 0;
          s.gaze.targetY = 0;
        }

        followCriticalSpring(s.gaze.headX, s.gaze.targetX, 23, dtSec);
        followCriticalSpring(s.gaze.headY, s.gaze.targetY, 23, dtSec);
        followCriticalSpring(s.gaze.torsoX, s.gaze.headX.value, 12, dtSec);
        followCriticalSpring(s.gaze.torsoY, s.gaze.headY.value, 12, dtSec);

        // Estado visual do quadro atual
        let frameIndex = 0;
        let flip = false;
        let headX = 0;
        let headY = 0;
        let localXShift = 0;
        let localYShift = 0;
        let localLiftPx = 0;
        let targetTilt = 0;
        let targetScaleX = 1;
        let targetScaleY = 1;
        let shadowOpacity = 1;
        let shadowRadiusScale = 1;
        let paintDizzyEyes = false;
        let dizzyIntensity = 0;
        let sweatIntensity = 0;
        let skipStandingSprite = false;

        // Quais cenários desenhar nesta frame
        const showPcScene =
          highMode === "pc" ||
          ((highMode === "petting" || highMode === "dizzy" || highMode === "recover") && s.activity === "pc") ||
          (highMode === "server" && s.serverOverride === "running");
        const showDevotionalScene =
          highMode === "devotional" ||
          ((highMode === "petting" || highMode === "dizzy" || highMode === "recover") && s.activity === "devotional");
        const showPrayerScene =
          highMode === "prayer" ||
          ((highMode === "petting" || highMode === "dizzy" || highMode === "recover") && s.activity === "prayer");
        const showBedScene =
          highMode === "bed" ||
          ((highMode === "petting" || highMode === "dizzy" || highMode === "recover") && s.activity === "bed");
        const showStudyScene =
          highMode === "study" ||
          ((highMode === "petting" || highMode === "dizzy" || highMode === "recover") && s.activity === "study");

        const showReadScene = highMode === "read";
        const showYawnScene = highMode === "yawn";
        const showMusicScene = highMode === "music";
        const showWardrobeSparkle =
          s.skin !== "null-signal" &&
          (highMode === "wardrobe" || (s.wardrobeSparkleUntil > now && s.wardrobeSparkleUntil > s.wardrobeSparkleStart));
        const wardrobeSparkleProgress =
          highMode === "wardrobe"
            ? s.routineProgress
            : clamp((now - s.wardrobeSparkleStart) / Math.max(1, s.wardrobeSparkleUntil - s.wardrobeSparkleStart), 0, 1);
        const wardrobeSparkleOutfit =
          highMode === "wardrobe" ? s.routine.wardrobeTargetOutfit ?? resolvedOutfit : s.wardrobeSparkleOutfit;

        if (highMode === "dragging") {
          s.walkVx = 0;
          shadowOpacity = clamp(1 - Math.max(0, groundY - s.winY) / 140, 0, 1);
          targetTilt = clamp(-s.dragVx * 0.00054, -0.44, 0.44);
          const speed = Math.hypot(s.dragVx, s.dragVy);
          const vStretch = Math.min(0.08, Math.abs(s.dragVy) * 0.00008);
          targetScaleX = 1 - vStretch * 0.5;
          targetScaleY = 1 + vStretch;
          headX = clamp(-s.dragVx * 0.006, -5, 5);
          headY = clamp(-s.dragVy * 0.004, -3, 3);

          if (s.shakeEnergy >= 44) {
            sweatIntensity = clamp((s.shakeEnergy - 40) / 48, 0.25, 1);
            const shakePhase = Math.floor(now / 110) % 3;
            if (s.shakeEnergy >= 72) {
              paintDizzyEyes = true;
              dizzyIntensity = clamp((s.shakeEnergy - 65) / 35, 0.35, 1);
              frameIndex = MOV_POSE.idle;
            } else if (Math.abs(s.dragVx) > 240) {
              frameIndex = MOV_POSE.shock;
            } else if (Math.abs(s.dragVy) > 220 || shakePhase === 2) {
              frameIndex = MOV_POSE.airborne;
            } else {
              frameIndex = shakePhase === 0 ? MOV_POSE.shock : MOV_POSE.grimace;
            }
            flip = s.dragVx < -140;
          } else if (s.shakeEnergy >= 18 || speed >= 220) {
            frameIndex = Math.abs(s.dragVx) > 130 ? MOV_POSE.glance : MOV_POSE.waiting;
            flip = s.dragVx < -110;
          } else {
            frameIndex = MOV_POSE.airborne;
          }
        } else if (highMode === "throwing" && s.throwState) {
          s.walkVx = 0;
          const allowPlatLand =
            s.skin !== "null-signal" &&
            s.climbEnabled &&
            !s.isFullscreen &&
            s.lastScreen !== null &&
            nowWall - s.lastScreen.capturedAt < 120_000;
          const throwRes = stepThrowPhysics(s.throwState, dtSec, {
            displays: s.displays,
            platforms: allowPlatLand ? s.lastScreen?.platforms : undefined,
            allowPlatformLanding: allowPlatLand
          });
          s.throwState = throwRes.done ? null : throwRes.state;
          s.winX = throwRes.state.x;
          s.winY = throwRes.state.y;

          const curDisp = findDisplayForWalkX(s.displays, s.winX + WIN_W / 2, s.winY + WIN_H / 2);
          const curGroundY = curDisp.y + curDisp.height - WIN_H;
          shadowOpacity = clamp(1 - Math.max(0, curGroundY - s.winY) / 165, 0, 1);
          targetTilt = throwRes.tilt;
          targetScaleX = throwRes.scaleX;
          targetScaleY = throwRes.scaleY;
          headX = clamp(-throwRes.state.vx * 0.0045, -5, 5);
          headY = clamp(-throwRes.state.vy * 0.0035, -3, 3);
          frameIndex = Math.hypot(throwRes.state.vx, throwRes.state.vy) > 540 ? MOV_POSE.shock : MOV_POSE.airborne;
          flip = throwRes.state.vx < -40;
          if (Math.abs(throwRes.state.vx) > 35) {
            s.dir = throwRes.state.vx >= 0 ? 1 : -1;
          }

          for (const ev of throwRes.events) {
            triggerSquash(ev.squashX, ev.squashY);
            spawnDust(
              ev.dustCount,
              ev.dustVx,
              ev.type === "land-platform" || ev.type === "bounce-left" || ev.type === "bounce-right" || ev.type === "bounce-top"
                ? "rgba(56, 189, 248, 0.78)"
                : "rgba(220, 228, 244, 0.78)"
            );
            if (
              (ev.type === "bounce-left" || ev.type === "bounce-right" || ev.type === "bounce-top") &&
              now - s.lastThrowBounceSpeechAt > 900
            ) {
              s.lastThrowBounceSpeechAt = now;
              const line = pickContextualLine({
                context: "throw-bounce",
                userName: s.identity.userName,
                petName: s.identity.petName,
                lastLine: s.lastChatLine
              });
              s.lastChatLine = line;
              showTempBubble(line, 1600);
            } else if (ev.type === "land-platform" && ev.platform) {
              s.pendingDizzyMs = 0;
              s.climb = startClimbOnPlatform(
                ev.platform,
                s.lastScreen?.platforms ?? [ev.platform],
                s.winX,
                s.winY,
                s.lastScreen?.screenHash ?? "",
                s.displays
              );
              s.climbStartedAt = now;
              s.climbStartedActiveKey = isNullDotWindow(s.activeApp, s.activeTitle)
                ? ""
                : normalizeWindowKey(s.activeApp, s.activeTitle);
              s.climbHashCheckAt = now;
              const line = pickContextualLine({
                context: "throw-land-platform",
                userName: s.identity.userName,
                petName: s.identity.petName,
                label: ev.platform.label,
                lastLine: s.lastChatLine
              });
              s.lastChatLine = line;
              showTempBubble(line, 2600);
            } else if (ev.type === "land-ground") {
              if (s.pendingDizzyMs > 0 || throwRes.state.bounces >= 2) {
                const dizzyMs = Math.max(s.pendingDizzyMs, 2400);
                s.dizzyTotalMs = dizzyMs;
                s.dizzyUntil = now + dizzyMs;
                s.recoverStartAt = s.dizzyUntil;
                s.recoverUntil = s.dizzyUntil + 1050;
                s.recoverAnnounced = false;
                s.pendingDizzyMs = 0;
                showTempBubble("Tô vendo estrelinhas... 😵‍💫", Math.min(2800, dizzyMs));
              }
            }
          }
        } else if (highMode === "mouse-steal" && s.mouseSteal) {
          const ms = s.mouseSteal;
          const phaseElapsed = (now - ms.phaseStartedAt) / 1000;

          const userMovedBeforeCarry =
            !ms.carryActiveInMain &&
            ms.phase !== "escaped" &&
            ms.phase !== "done" &&
            s.cursorScreen.movedAt > ms.startedAtWall + 60;

          if (userMovedBeforeCarry) {
            ms.phase = "escaped";
            ms.phaseStartedAt = now;
            s.walkVx = 0;
            triggerSquash(1.16, 0.85);
            spawnDust(5, -s.dir * 26);
            showTempBubble("Ops, você mexeu! 😅", 1900);
          }

          if (ms.phase === "notice") {
            s.walkVx *= Math.pow(0.01, dtSec);
            flip = curDx < 0;
            frameIndex = MOV_POSE.smirk;
            headY = -1.6;
            targetScaleY = 0.96 + Math.sin(phaseElapsed * 14) * 0.015;
            if (phaseElapsed >= 0.36) {
              ms.phase = Math.abs(curDx) > 26 ? "approach" : "grab";
              ms.phaseStartedAt = now;
            }
          } else if (ms.phase === "approach") {
            const targetWinX = clamp(s.cursorScreen.x - CENTER_X, walkMinX, walkMaxX);
            const diffX = targetWinX - s.winX;
            const moveDir: 1 | -1 = diffX >= 0 ? 1 : -1;
            s.dir = moveDir;
            const targetVx = moveDir * CARRY_RUN_SPEED;
            s.walkVx += (targetVx - s.walkVx) * Math.min(1, dtSec * 12);
            const stepX = s.walkVx * dtSec;
            if (Math.abs(diffX) <= Math.abs(stepX) + 14 || phaseElapsed >= 1.15) {
              s.winX = Math.abs(diffX) <= 20 ? targetWinX : s.winX + Math.sign(diffX) * Math.min(Math.abs(diffX), Math.abs(stepX));
              s.walkVx = 0;
              ms.phase = "grab";
              ms.phaseStartedAt = now;
            } else {
              s.winX = clamp(s.winX + stepX, walkMinX, walkMaxX);
              s.walkDist += Math.abs(stepX);
            }

            const nextDisp = findDisplayForWalkX(s.displays, s.winX + WIN_W / 2, s.winY + WIN_H / 2);
            const nextGroundY = nextDisp.y + nextDisp.height - WIN_H;
            if (Math.abs(s.winY - nextGroundY) > 0.5) {
              s.winY += (nextGroundY - s.winY) * Math.min(1, dtSec * 10);
            } else {
              s.winY = nextGroundY;
            }

            const stride = (s.walkDist / 52) % 1;
            frameIndex = MOV_ATLAS.run + Math.floor(stride * 32);
            flip = s.dir === -1;
            targetTilt = s.dir * 0.05;
          } else if (ms.phase === "grab") {
            s.walkVx = 0;
            flip = ms.carryDir === -1;
            const u = clamp(phaseElapsed / 0.42, 0, 1);
            if (!ms.grabStarted) {
              ms.grabStarted = true;
              ms.carryActiveInMain = true;
              window.nullDot?.mouseCarry?.({ action: "start" });
              const spaceRight = walkMaxX - s.winX;
              const spaceLeft = s.winX - walkMinX;
              if (ms.carryDir === 1 && spaceRight < 160 && spaceLeft > spaceRight) ms.carryDir = -1;
              else if (ms.carryDir === -1 && spaceLeft < 160 && spaceRight > spaceLeft) ms.carryDir = 1;
              const avail = ms.carryDir === 1 ? walkMaxX - s.winX - 16 : s.winX - walkMinX - 16;
              ms.carryMaxDist = clamp(avail, 130, randRange(340, 480));
              s.dir = ms.carryDir;
              triggerSquash(0.92, 1.1);
              spawnDust(5, -ms.carryDir * 24, "rgba(34, 211, 238, 0.78)");
              const line = MOUSE_STEAL_GRAB_LINES[Math.floor(Math.random() * MOUSE_STEAL_GRAB_LINES.length)];
              showTempBubble(line, 2300);
            }
            localLiftPx = 18 * 4 * u * (1 - u);
            const inWaveGrab = u >= 0.25 && u < 0.72;
            frameIndex = u < 0.25 ? MOV_POSE.anticipation : inWaveGrab ? MOV_POSE.wave : MOV_POSE.smirk;
            flip = inWaveGrab ? ms.carryDir === 1 : ms.carryDir === -1;
            targetScaleY = u < 0.65 ? 1.06 : 0.96;
            targetScaleX = u < 0.65 ? 0.95 : 1.05;
            targetTilt = ms.carryDir * (u < 0.55 ? 0.08 : 0.04);

            const grabHandX = s.winX + CENTER_X + ms.carryDir * (u < 0.52 ? 17 : 8);
            const grabHandY = s.winY + FLOOR_Y - (u < 0.52 ? 39 : 24);
            ms.accumCarryDx += clamp((grabHandX - s.cursorScreen.x) * dtSec * 4.5, -140 * dtSec, 140 * dtSec);
            ms.accumCarryDy += clamp((grabHandY - s.cursorScreen.y) * dtSec * 4.5, -140 * dtSec, 140 * dtSec);
            if (now - ms.lastStepSentAt >= 32) {
              const stepX = Math.trunc(clamp(ms.accumCarryDx, -20, 20));
              const stepY = Math.trunc(clamp(ms.accumCarryDy, -20, 20));
              if (stepX !== 0 || stepY !== 0) {
                ms.accumCarryDx -= stepX;
                ms.accumCarryDy -= stepY;
                ms.lastStepSentAt = now;
                window.nullDot?.mouseCarry?.({ action: "step", dx: stepX, dy: stepY });
              }
            }

            if (phaseElapsed >= 0.42) {
              ms.phase = "carry";
              ms.phaseStartedAt = now;
              ms.lastStepSentAt = now;
              s.walkVx = ms.carryDir * CARRY_RUN_SPEED * 0.75;
            }
          } else if (ms.phase === "carry") {
            s.dir = ms.carryDir;
            const targetVx = ms.carryDir * CARRY_RUN_SPEED;
            s.walkVx += (targetVx - s.walkVx) * Math.min(1, dtSec * 12);
            const prevWinX = s.winX;
            const nextWinX = clamp(s.winX + s.walkVx * dtSec, walkMinX + 12, walkMaxX - 12);
            const actualDx = nextWinX - prevWinX;
            s.winX = nextWinX;
            s.walkDist += Math.abs(actualDx);
            ms.carryDist += Math.abs(actualDx);

            const nextDisp = findDisplayForWalkX(s.displays, s.winX + WIN_W / 2, s.winY + WIN_H / 2);
            const nextGroundY = nextDisp.y + nextDisp.height - WIN_H;
            if (Math.abs(s.winY - nextGroundY) > 0.5) {
              s.winY += (nextGroundY - s.winY) * Math.min(1, dtSec * 10);
            } else {
              s.winY = nextGroundY;
            }

            const armX = s.winX + CENTER_X + ms.carryDir * 10;
            const armY = s.winY + FLOOR_Y - 24;
            const pullX = clamp((armX - s.cursorScreen.x) * dtSec * 2.4, -70 * dtSec, 70 * dtSec);
            const pullY = clamp((armY - s.cursorScreen.y) * dtSec * 3.6, -95 * dtSec, 95 * dtSec);
            ms.accumCarryDx += actualDx + pullX;
            ms.accumCarryDy += pullY;

            if (now - ms.lastStepSentAt >= 30) {
              const stepX = Math.trunc(clamp(ms.accumCarryDx, -24, 24));
              const stepY = Math.trunc(clamp(ms.accumCarryDy, -16, 16));
              if (stepX !== 0 || stepY !== 0) {
                ms.accumCarryDx -= stepX;
                ms.accumCarryDy -= stepY;
                ms.lastStepSentAt = now;
                window.nullDot?.mouseCarry?.({ action: "step", dx: stepX, dy: stepY });
              }
            }

            const stride = (s.walkDist / 52) % 1;
            frameIndex = MOV_ATLAS.run + Math.floor(stride * 32);
            flip = ms.carryDir === -1;
            targetScaleY = 1 - 0.022 * Math.sin(stride * TAU * 2);
            targetScaleX = 1 + 0.016 * Math.sin(stride * TAU * 2);
            targetTilt = ms.carryDir * (0.065 + 0.015 * Math.sin(stride * TAU));

            const halfStep = Math.floor((s.walkDist / 36) * 2);
            if (halfStep !== s.lastDustHalfStep) {
              s.lastDustHalfStep = halfStep;
              spawnDust(3, -ms.carryDir * 42, "rgba(34, 211, 238, 0.58)");
            }

            const hitEdge =
              (ms.carryDir === 1 && s.winX >= walkMaxX - 16) ||
              (ms.carryDir === -1 && s.winX <= walkMinX + 16);

            if (hitEdge || ms.carryDist >= ms.carryMaxDist || phaseElapsed >= 3.6) {
              if (ms.carryActiveInMain) {
                ms.carryActiveInMain = false;
                window.nullDot?.mouseCarry?.({ action: "stop" });
              }
              ms.phase = "done";
              ms.phaseStartedAt = now;
              s.walkVx = 0;
              triggerSquash(1.16, 0.84);
              spawnDust(5, ms.carryDir * 18);
              showTempBubble("Haha, devolvi! 😜", 2100);
            }
          } else if (ms.phase === "escaped") {
            s.walkVx *= Math.pow(0.008, dtSec);
            flip = ms.carryDir === -1;
            if (phaseElapsed < 0.45) {
              frameIndex = MOV_POSE.shock;
              targetTilt = -ms.carryDir * 0.14;
              headY = -1.2;
            } else if (phaseElapsed < 1.15) {
              frameIndex = MOV_POSE.laugh;
              targetScaleY = 1 + Math.sin(timeSec * 14) * 0.014;
            } else {
              s.mouseSteal = null;
              s.attentionUntil = 0;
              s.attentionCooldownUntil = now + 2200;
              s.mouseStealCooldownUntil = now + 14000;
              frameIndex = MOV_POSE.idle;
            }
          } else {
            s.walkVx *= Math.pow(0.01, dtSec);
            frameIndex = MOV_POSE.laugh;
            targetScaleY = 1 + Math.sin(timeSec * 14) * 0.015;
            headY = Math.sin(timeSec * 12) * 1.1;
            if (phaseElapsed >= 1.15) {
              s.mouseSteal = null;
              s.attentionUntil = 0;
              s.attentionCooldownUntil = now + 2400;
              s.mouseStealCooldownUntil = now + 16000;
              frameIndex = MOV_POSE.idle;
            }
          }
        } else if (highMode === "petting") {
          s.walkVx = 0;
          frameIndex = Math.floor(timeSec * 2.2) % 2 === 0 ? MOV_POSE.laugh : MOV_POSE.relief;
          targetTilt = Math.sin(timeSec * 5.2) * 0.055;
          targetScaleY = 0.97 + Math.sin(timeSec * 6.0) * 0.014;
          targetScaleX = 1.03 - Math.sin(timeSec * 6.0) * 0.01;
          headY = 1.3;
          if (showPcScene) localYShift = PC_SEAT_OFFSET_Y;
          if (showStudyScene) localXShift = -22;
        } else if (highMode === "study") {
          s.walkVx = 0;
          localXShift = -22;
          shadowRadiusScale = 1.15;
          // Olhar 9x9 vivo com intensidade moderada quando o cursor está ativo; volta à pose segurando a placa quando ocioso
          const fallbackStudyFrame = s.studyTimer.running
            ? timeSec % 9.2 < 6.8
              ? MOV_POSE.wave
              : timeSec % 9.2 < 8.1
                ? MOV_POSE.greeting
                : MOV_POSE.waveHigh
            : MOV_POSE.wave;
          const look = cursorActiveForGaze
            ? sampleLook9x9(s.gaze, 0.24, 0.45, fallbackStudyFrame, 0.09)
            : { frameIndex: fallbackStudyFrame, flip: true, yaw: 0, pitch: 0, active: false };

          if (look.active) {
            frameIndex = look.frameIndex;
            flip = look.flip;
            localXShift = -22 + 1.1 * s.gaze.torsoX.value;
            headX = 3.2 * (s.gaze.headX.value - s.gaze.torsoX.value) + 1.0 * look.yaw;
            headY = 1.8 * (s.gaze.headY.value - s.gaze.torsoY.value) + 0.8 * look.pitch;
            targetTilt = 0.015 * s.gaze.torsoX.value;
            targetScaleY = 1 + Math.sin(timeSec * (s.studyTimer.running ? 2.4 : 1.5)) * 0.007;
          } else {
            flip = true;
            frameIndex = fallbackStudyFrame;
            targetScaleY = 1 + Math.sin(timeSec * (s.studyTimer.running ? 2.4 : 1.5)) * (s.studyTimer.running ? 0.008 : 0.004);
            headX = s.studyTimer.running ? Math.sin(timeSec * 1.6) * 0.9 : 0;
            headY = s.studyTimer.running ? Math.sin(timeSec * 2.1) * 0.6 : 0.8;
          }
        } else if (highMode === "pc") {
          s.walkVx = 0;
          localYShift = PC_SEAT_OFFSET_Y;
          shadowRadiusScale = 1.35;
          const cycle = timeSec % 8.4;
          const basePcFrame =
            cycle < 6.4 ? sampleTrackFrame(MOV_TRACKS.working, timeSec) : sampleTrackFrame(MOV_TRACKS.review, cycle - 6.4);
          const look = cursorActiveForGaze
            ? sampleLook9x9(s.gaze, 0.16, 0.45, basePcFrame, 0.08)
            : { frameIndex: basePcFrame, flip: false, yaw: 0, pitch: 0, active: false };

          if (look.active) {
            frameIndex = look.frameIndex;
            flip = look.flip;
            localXShift = 1.2 * s.gaze.torsoX.value;
            headX = 3.6 * (s.gaze.headX.value - s.gaze.torsoX.value) + 1.1 * look.yaw;
            headY = 2.0 * (s.gaze.headY.value - s.gaze.torsoY.value) + 0.9 * look.pitch + Math.sin(timeSec * 6.0) * 0.6;
            targetTilt = 0.016 * s.gaze.torsoX.value;
            targetScaleY = 1 + Math.sin(timeSec * 10) * 0.006;
          } else {
            frameIndex = basePcFrame;
            if (cycle < 6.4) {
              headX = Math.sin(timeSec * 7.5) * 1.6;
              headY = Math.sin(timeSec * 6.0) * 1.7;
              targetScaleY = 1 + Math.sin(timeSec * 12) * 0.007;
            } else {
              headX = Math.sin(timeSec * 2.2) * 1.6;
              headY = Math.sin(timeSec * 1.8) * 0.7;
            }
          }
        } else if (highMode === "devotional") {
          s.walkVx = 0;
          shadowRadiusScale = 1.2;
          const cycle = timeSec % 11.4;
          if (cycle < 3.4) {
            frameIndex = MOV_POSE.thinking;
            headX = 1.5 + Math.sin(timeSec * 1.4) * 0.6;
            headY = 1.5 + Math.sin(timeSec * 1.3) * 0.45;
          } else if (cycle < 6.4) {
            frameIndex = sampleTrackFrame(MOV_TRACKS.review, cycle - 3.4);
            headX = 1.2 + Math.sin(timeSec * 1.5) * 0.7;
            headY = 1.1 + Math.sin(timeSec * 1.3) * 0.45;
          } else if (cycle < 8.8) {
            frameIndex = transitionFrame(MOV_POSE.idle, MOV_POSE.relief, cycle - 6.4, 0.25);
            headY = 0.8 + Math.sin(timeSec * 1.4) * 0.45;
          } else {
            frameIndex = transitionFrame(MOV_POSE.relief, MOV_POSE.idle, cycle - 8.8, 0.25);
            headY = 1.0 + Math.sin(timeSec * 1.3) * 0.4;
          }
          targetScaleY = 1 + Math.sin(timeSec * 1.8) * 0.008;
        } else if (highMode === "prayer") {
          s.walkVx = 0;
          frameIndex = MOV_POSE.shut;
          targetTilt = 0.05;
          headY = 2.5 + Math.sin(timeSec * 1.35) * 0.45;
          targetScaleY = 1 + Math.sin(timeSec * 1.35) * 0.009;
        } else if (highMode === "bed") {
          s.walkVx = 0;
          shadowOpacity = 0;
          frameIndex = MOV_POSE.shut;
          targetTilt = -0.03 + Math.sin(timeSec * 0.85) * 0.014;
          targetScaleY = 1 + Math.sin(timeSec * 1.65) * 0.008;
          targetScaleX = 1 - Math.sin(timeSec * 1.65) * 0.004;
          headY = Math.sin(timeSec * 1.65) * 0.65;
        } else if (highMode === "climb" && climbVisualPhase) {
          s.walkVx = 0;
          localLiftPx = climbLiftPx;
          targetTilt = climbTilt;

          if (climbVisualPhase === "inspect") {
            const look = sampleLook9x9(s.gaze, 0.88, 0.9, MOV_POSE.thinking);
            frameIndex = look.frameIndex;
            flip = look.flip;
            headX = 4.2 * (s.gaze.headX.value - s.gaze.torsoX.value) + 1.2 * look.yaw;
            headY = 2.4 * (s.gaze.headY.value - s.gaze.torsoY.value) - 1.4;
          } else if (climbVisualPhase === "move-to-base") {
            const stride = (s.walkDist / 52) % 1;
            frameIndex = MOV_ATLAS.run + Math.floor(stride * 32);
            flip = climbDir === -1;
            targetScaleY = 1 - 0.02 * Math.sin(stride * TAU * 2);
            targetScaleX = 1 + 0.014 * Math.sin(stride * TAU * 2);
          } else if (climbVisualPhase === "climb-up") {
            shadowOpacity = 0;
            const approach = s.climb?.plan.climbApproach ?? "word-ladder";
            if (approach === "wall") {
              frameIndex = Math.floor(timeSec * 7.5) % 2 === 0 ? MOV_POSE.anticipation : MOV_POSE.airborne;
              flip = climbWallSide === -1;
              headY = -1.6;
            } else {
              frameIndex = (s.climb?.hopPauseSec ?? 0) > 0 ? MOV_POSE.anticipation : MOV_POSE.airborne;
              flip = climbDir === -1;
            }
          } else if (climbVisualPhase === "walk-word") {
            shadowOpacity = 0.55;
            shadowRadiusScale = 0.72;
            const stride = (s.walkDist / 44) % 1;
            frameIndex = MOV_ATLAS.walk + Math.floor(stride * 32);
            flip = climbDir === -1;
            targetScaleY = 1 - 0.012 * Math.sin(stride * TAU * 2);
            targetScaleX = 1 + 0.008 * Math.sin(stride * TAU * 2);
          } else if (climbVisualPhase === "ledge-sit") {
            shadowOpacity = 0;
            // drawLedgeSitScene assenta o quadril na borda: yawLimit=0.16 mantém corpo frontal (cols 0..1) alinhado às pernas!
            const look = sampleLook9x9(s.gaze, 0.16, 0.6, sampleTrackFrame(MOV_TRACKS.idle, timeSec), 0.04);
            frameIndex = look.frameIndex;
            flip = look.flip;
            localXShift = 1.1 * s.gaze.torsoX.value;
            headX = 3.2 * (s.gaze.headX.value - s.gaze.torsoX.value) + 1.0 * look.yaw;
            headY = 2.0 * (s.gaze.headY.value - s.gaze.torsoY.value) + 0.9 * look.pitch;
            targetScaleY = 1 + Math.sin(timeSec * 2.2) * 0.008;
          } else if (climbVisualPhase === "hop-word" || climbVisualPhase === "descend") {
            shadowOpacity = 0;
            frameIndex = MOV_POSE.airborne;
            flip = climbDir === -1;
            targetScaleX = 0.94;
            targetScaleY = 1.07;
          }
        } else if (highMode === "drink") {
          s.walkVx = 0;
          const sipCycle = Math.sin(s.routinePhaseSec * 2.4);
          const fallbackDrink = s.routinePhaseSec > 4.8 ? MOV_POSE.relief : MOV_POSE.idle;
          // yawLimit=0.16 mantém corpo 100% frontal (cols 0..1) para o ombro do rig nunca descolar do tronco!
          const look = cursorActiveForGaze
            ? sampleLook9x9(s.gaze, 0.16, 0.42, fallbackDrink, 0.08)
            : { frameIndex: fallbackDrink, flip: false, yaw: 0, pitch: 0, active: false };
          frameIndex = look.active && !look.flip ? look.frameIndex : fallbackDrink;
          flip = false;
          targetTilt = -0.045 * Math.max(0, sipCycle) + 0.012 * s.gaze.torsoX.value;
          targetScaleY = 1 + Math.sin(timeSec * 3.0) * 0.009;
          headX = look.active ? 2.2 * (s.gaze.headX.value - s.gaze.torsoX.value) + (look.flip ? 2.0 : 0.8) * look.yaw : 0.4;
          headY = -1.2 * Math.max(0, sipCycle) + (look.active ? 1.2 * look.pitch : 0);
        } else if (highMode === "read") {
          s.walkVx = 0;
          shadowRadiusScale = 1.22;
          // yawLimit=0.16 mantém ombros e quadril frontais (cols 0..1) alinhados ao livro e às pernas sentadas no pufe!
          const look = cursorActiveForGaze
            ? sampleLook9x9(s.gaze, 0.16, 0.48, MOV_POSE.idle, 0.05)
            : { frameIndex: MOV_POSE.idle, flip: false, yaw: 0, pitch: 0, active: false };
          frameIndex = look.frameIndex;
          flip = look.flip;
          localXShift = 0.8 * s.gaze.torsoX.value;
          headX = 2.4 * (s.gaze.headX.value - s.gaze.torsoX.value) + 0.8 * look.yaw;
          headY = 1.6 * (s.gaze.headY.value - s.gaze.torsoY.value) + 1.0 * look.pitch;
          targetTilt = 0.014 * s.gaze.torsoX.value;
          targetScaleY = 1 + Math.sin(timeSec * 1.9) * 0.007;
        } else if (highMode === "yawn") {
          s.walkVx = 0;
          const p = s.routineProgress;
          if (p < 0.22) {
            frameIndex = transitionFrame(MOV_POSE.idle, MOV_POSE.halfBlink, s.routinePhaseSec, 0.25);
          } else if (p < 0.72) {
            frameIndex = MOV_POSE.shut;
          } else {
            frameIndex = transitionFrame(MOV_POSE.halfBlink, MOV_POSE.relief, (p - 0.72) * 2.5, 0.28);
          }
          const stretch = Math.sin(p * Math.PI);
          targetScaleY = 1 + stretch * 0.045;
          targetScaleX = 1 - stretch * 0.025;
          targetTilt = Math.sin(timeSec * 1.6) * 0.035;
          headY = -1.4 * stretch;
        } else if (highMode === "wardrobe") {
          s.walkVx = 0;
          const p = s.routineProgress;
          if (p < 0.45) {
            frameIndex = MOV_POSE.anticipation;
            targetScaleX = 1.07;
            targetScaleY = 0.93;
            targetTilt = Math.sin(p * Math.PI * 6) * 0.08;
          } else {
            frameIndex = p < 0.78 ? MOV_POSE.greeting : MOV_POSE.laugh;
            localLiftPx = Math.sin(((p - 0.45) / 0.55) * Math.PI) * 10;
            targetScaleX = 0.96;
            targetScaleY = 1.05;
          }
        } else if (highMode === "music") {
          s.walkVx = 0;
          const beat = Math.sin(timeSec * 8.2);
          // Poses estritamente frontais (smirk / relief curtindo o som / idle — nunca laugh nem perfil) para o fone abraçar a cabeça 1:1!
          const musicCycle = Math.floor(timeSec * 0.9) % 3;
          const fallbackMusic = musicCycle === 0 ? MOV_POSE.smirk : musicCycle === 1 ? MOV_POSE.relief : MOV_POSE.idle;
          const look = cursorActiveForGaze
            ? sampleLook9x9(s.gaze, 0.16, 0.36, fallbackMusic, 0.08)
            : { frameIndex: fallbackMusic, flip: false, yaw: 0, pitch: 0, active: false };
          frameIndex = look.frameIndex;
          flip = look.flip;
          targetTilt = Math.sin(timeSec * 4.1) * 0.052;
          targetScaleY = 1 + Math.abs(beat) * 0.016;
          targetScaleX = 1 - Math.abs(beat) * 0.011;
          headX = Math.sin(timeSec * 4.1) * 1.4 + (look.active ? 1.6 * look.yaw : 0);
          headY = beat * 1.9 + (look.active ? 0.9 * look.pitch : 0);
        } else if (highMode === "biceps") {
          s.walkVx = 0;
          const curl = 0.5 - 0.5 * Math.cos((s.routinePhaseSec * TAU) / 1.35);
          const fallbackBiceps = curl > 0.72 ? MOV_POSE.smirk : MOV_POSE.idle;
          // yawLimit=0.16 mantém corpo 100% frontal (cols 0..1) para o braço direito riggado ficar colado no ombro!
          const look = cursorActiveForGaze
            ? sampleLook9x9(s.gaze, 0.16, 0.4, fallbackBiceps, 0.08)
            : { frameIndex: fallbackBiceps, flip: false, yaw: 0, pitch: 0, active: false };
          frameIndex = look.active && !look.flip ? look.frameIndex : fallbackBiceps;
          flip = false;
          targetTilt = -0.036 * curl;
          targetScaleX = 1 + curl * 0.022;
          targetScaleY = 1 - curl * 0.014;
          headX = look.active
            ? 2.0 * (s.gaze.headX.value - s.gaze.torsoX.value) + (look.flip ? 1.8 : 0.8) * look.yaw
            : -0.5 * curl;
          headY = 0.8 * curl + (look.active ? 1.0 * look.pitch : 0);
        } else if (highMode === "pushup") {
          s.walkVx = 0;
          shadowOpacity = 0;
          skipStandingSprite = true;
        } else if (highMode === "watch-movie") {
          // Em filme real (ou tela cheia), desliza rápido até o canto inferior mais próximo e deita virado pro centro!
          const curDisp = findDisplayForWalkX(s.displays, s.winX + CENTER_X, s.winY + FLOOR_Y);
          const leftCornerX = curDisp.x + 10;
          const rightCornerX = curDisp.x + curDisp.width - WIN_W - 10;
          const goLeft = Math.abs(s.winX - leftCornerX) < Math.abs(s.winX - rightCornerX);
          const targetCornerX = goLeft ? leftCornerX : rightCornerX;
          const shouldSeekCorner = s.routine.mediaReactive || s.isFullscreen;
          const distToCorner = targetCornerX - s.winX;

          if (shouldSeekCorner && Math.abs(distToCorner) > 5) {
            const step = Math.sign(distToCorner) * Math.min(Math.abs(distToCorner), 230 * dtSec);
            s.winX += step;
            s.winY = groundY;
            s.dir = distToCorner >= 0 ? 1 : -1;
            s.walkVx = Math.sign(distToCorner) * 230;
            s.walkDist += Math.abs(step);
            const stride = (s.walkDist / 44) % 1;
            frameIndex = MOV_ATLAS.walk + Math.floor(stride * 32);
            flip = s.dir === -1;
          } else {
            if (shouldSeekCorner) s.winX = targetCornerX;
            s.winY = groundY;
            s.walkVx = 0;
            // Virado para dentro da tela (se está no canto esquerdo olha p/ direita; no direito olha p/ esquerda)
            s.dir = shouldSeekCorner ? (goLeft ? 1 : -1) : 1;
            shadowOpacity = 0;
            skipStandingSprite = true;
          }
        } else if (highMode === "nap") {
          s.walkVx = 0;
          s.winY = groundY;
          shadowOpacity = 0;
          skipStandingSprite = true;
        } else if (highMode === "dizzy") {
          s.walkVx = 0;
          const remaining = s.dizzyUntil - now;
          const progress = clamp(remaining / Math.max(1, s.dizzyTotalMs), 0, 1);
          dizzyIntensity = progress;
          paintDizzyEyes = true;
          targetTilt = Math.sin(now * 0.0092) * 0.17 * (0.3 + 0.7 * progress);
          headX = Math.sin(now * 0.011) * 4.2 * progress;
          headY = Math.cos(now * 0.011) * 2.0 * progress;
          targetScaleY = 1 + Math.sin(now * 0.013) * 0.016;
          frameIndex = MOV_POSE.idle;
        } else if (highMode === "recover") {
          s.walkVx = 0;
          if (!s.recoverAnnounced) {
            s.recoverAnnounced = true;
            showTempBubble("Ufa, voltei!", 1800);
          }
          const elapsedRec = (now - s.recoverStartAt) / 1000;
          if (elapsedRec < 0.36) {
            frameIndex = transitionFrame(MOV_POSE.grimace, MOV_POSE.disappointment, elapsedRec, 0.18);
          } else if (elapsedRec < 0.72) {
            frameIndex = transitionFrame(MOV_POSE.disappointment, MOV_POSE.relief, elapsedRec - 0.36, 0.18);
          } else {
            frameIndex = transitionFrame(MOV_POSE.relief, MOV_POSE.idle, elapsedRec - 0.72, 0.18);
          }
        } else if (highMode === "attention" || highMode === "drop-pause") {
          s.walkVx *= Math.pow(0.002, dtSec);
          const g = s.gaze;
          const look = sampleLook9x9(g, 1, 1, sampleTrackFrame(MOV_TRACKS.idle, timeSec), 0.035);
          localXShift = 2.4 * g.torsoX.value;
          frameIndex = look.frameIndex;
          flip = look.flip;
          targetTilt = 0.022 * g.torsoX.value;
          targetScaleY = 1 + 0.008 * Math.sin(timeSec * 2.5);
          headX = 5.5 * (g.headX.value - g.torsoX.value) + 1.4 * look.yaw;
          headY = 2.8 * (g.headY.value - g.torsoY.value) + 1.3 * look.pitch;
        } else if (highMode === "falling") {
          s.walkVx = 0;
          s.fallVy = Math.min(780, s.fallVy + 1250 * dtSec);
          shadowOpacity = clamp(1 - Math.max(0, groundY - s.winY) / 160, 0, 1);
          if (s.winY < groundY) {
            s.winY = Math.min(groundY, s.winY + s.fallVy * dtSec);
            frameIndex = MOV_POSE.airborne;
            const fallStretch = Math.min(0.1, s.fallVy * 0.00013);
            targetScaleX = 1 - fallStretch * 0.55;
            targetScaleY = 1 + fallStretch;
            targetTilt = Math.sin(now * 0.013) * 0.08;
          } else {
            s.winY = Math.max(groundY, s.winY - 320 * dtSec);
            frameIndex = MOV_ATLAS.run + Math.floor((timeSec * 24) % 32);
          }

          if (Math.abs(s.winY - groundY) <= 2) {
            s.winY = groundY;
            s.fallVy = 0;
            s.returningToBar = false;
            triggerSquash(1.18, 0.82);
            spawnDust(7, 0, "rgba(220, 228, 244, 0.78)");
            if (s.pendingDizzyMs > 0) {
              s.dizzyTotalMs = s.pendingDizzyMs;
              s.dizzyUntil = now + s.pendingDizzyMs;
              s.recoverStartAt = s.dizzyUntil;
              s.recoverUntil = s.dizzyUntil + 1050;
              s.recoverAnnounced = false;
              s.pendingDizzyMs = 0;
              showTempBubble("Tô vendo estrelinhas...", Math.min(2800, s.dizzyTotalMs));
            }
          }
        } else if (highMode === "spontaneous" && s.spontaneous) {
          const sp = s.spontaneous;
          const elapsed = (now - sp.startedAt) / 1000;
          if (sp.kind === "hop") {
            s.walkVx *= Math.pow(0.01, dtSec);
            if (elapsed < 0.32) {
              frameIndex = transitionFrame(MOV_POSE.idle, MOV_POSE.anticipation, elapsed, 0.14);
              targetScaleY = 1 - 0.1 * Math.sin((Math.PI * elapsed) / 0.32);
              targetScaleX = 1 + 0.08 * Math.sin((Math.PI * elapsed) / 0.32);
            } else if (elapsed < 1.1) {
              const flight = (elapsed - 0.32) / 0.78;
              localLiftPx = 30 * 4 * flight * (1 - flight);
              frameIndex = transitionFrame(MOV_POSE.anticipation, MOV_POSE.airborne, elapsed - 0.32, 0.18);
              targetScaleY = 1 + 0.05 * Math.sin(TAU * flight);
              targetScaleX = 1 - 0.03 * Math.sin(TAU * flight);
            } else {
              if (!sp.peakTriggered) {
                sp.peakTriggered = true;
                triggerSquash(1.15, 0.85);
                spawnDust(5, 0);
              }
              const landed = elapsed - 1.1;
              frameIndex =
                landed < 0.45
                  ? transitionFrame(MOV_POSE.airborne, MOV_POSE.relief, landed, 0.16)
                  : MOV_POSE.laugh;
            }
          } else if (sp.kind === "wave") {
            s.walkVx *= Math.pow(0.01, dtSec);
            frameIndex = sampleTrackFrame(MOV_TRACKS.wave, elapsed);
            headX = Math.sin(elapsed * 5.2) * 1.6;
            headY = Math.sin(elapsed * 4.2) * 0.7;
          } else if (sp.kind === "idea") {
            s.walkVx *= Math.pow(0.01, dtSec);
            if (elapsed < 1.05) {
              frameIndex = transitionFrame(MOV_POSE.thinking, MOV_POSE.doubt, elapsed, 0.45);
              headX = Math.sin(elapsed * 3) * 1.4;
            } else if (elapsed < 2.35) {
              if (!sp.peakTriggered) {
                sp.peakTriggered = true;
                triggerSquash(0.92, 1.1);
                showTempBubble("Tive uma ideia! 💡", 2100);
              }
              frameIndex = transitionFrame(MOV_POSE.doubt, MOV_POSE.discovery, elapsed - 1.05, 0.18);
              targetScaleY = 1.02;
              headY = -1.2;
            } else {
              frameIndex = transitionFrame(MOV_POSE.discovery, MOV_POSE.thinking, elapsed - 2.35, 0.2);
            }
          } else {
            const targetVx = s.dir * SPRINT_SPEED;
            s.walkVx += (targetVx - s.walkVx) * Math.min(1, dtSec * 10);
            s.winX += s.walkVx * dtSec;
            s.walkDist += Math.abs(s.walkVx) * dtSec;

            if (s.winX <= walkMinX) {
              s.winX = walkMinX;
              s.dir = 1;
              s.walkVx = 40;
              triggerSquash(0.91, 1.08);
              spawnDust(5, -45);
            } else if (s.winX >= walkMaxX) {
              s.winX = walkMaxX;
              s.dir = -1;
              s.walkVx = -40;
              triggerSquash(0.91, 1.08);
              spawnDust(5, 45);
            }

            const nextDisp = findDisplayForWalkX(s.displays, s.winX + WIN_W / 2, s.winY + WIN_H / 2);
            const nextGroundY = nextDisp.y + nextDisp.height - WIN_H;
            if (Math.abs(s.winY - nextGroundY) > 0.5) {
              s.winY += (nextGroundY - s.winY) * Math.min(1, dtSec * 10);
              if (Math.abs(s.winY - nextGroundY) <= 0.6) s.winY = nextGroundY;
            } else {
              s.winY = nextGroundY;
            }

            const stride = (s.walkDist / 56) % 1;
            frameIndex = MOV_ATLAS.run + Math.floor(stride * 32);
            flip = s.dir === -1;
            targetScaleY = 1 - 0.02 * Math.sin(stride * TAU * 2);
            targetScaleX = 1 + 0.014 * Math.sin(stride * TAU * 2);
            targetTilt = s.dir * (0.045 + 0.015 * Math.sin(stride * TAU));

            const halfStep = Math.floor((s.walkDist / 38) * 2);
            if (halfStep !== s.lastDustHalfStep) {
              s.lastDustHalfStep = halfStep;
              spawnDust(3, -s.dir * 38, "rgba(210, 224, 245, 0.65)");
            }
          }
        } else if (highMode === "walking") {
          const marginSlow = 70;
          const distEdge = s.dir === 1 ? walkMaxX - s.winX : s.winX - walkMinX;
          const edgeFactor = clamp(distEdge / marginSlow, 0.35, 1);
          const targetVx = s.dir * WALK_MAX_SPEED * edgeFactor;

          s.walkVx += (targetVx - s.walkVx) * Math.min(1, dtSec * 8.5);
          s.winX += s.walkVx * dtSec;
          s.walkDist += Math.abs(s.walkVx) * dtSec;

          if (s.winX <= walkMinX) {
            s.winX = walkMinX;
            s.dir = 1;
            s.walkVx = 22;
            triggerSquash(0.93, 1.06);
            spawnDust(4, -34);
          } else if (s.winX >= walkMaxX) {
            s.winX = walkMaxX;
            s.dir = -1;
            s.walkVx = -22;
            triggerSquash(0.93, 1.06);
            spawnDust(4, 34);
          }

          const nextDisp = findDisplayForWalkX(s.displays, s.winX + WIN_W / 2, s.winY + WIN_H / 2);
          const targetGroundY = nextDisp.y + nextDisp.height - WIN_H;
          if (Math.abs(s.winY - targetGroundY) > 0.5) {
            s.winY += (targetGroundY - s.winY) * Math.min(1, dtSec * 10);
            if (Math.abs(s.winY - targetGroundY) <= 0.6) s.winY = targetGroundY;
          } else {
            s.winY = targetGroundY;
          }

          if (now >= s.nextSpontaneousAt && distEdge > 90 && !promptRef.current) {
            const kinds: SpontaneousKind[] = ["hop", "wave", "idea", "sprint"];
            const pool = kinds.filter((k) => k !== s.lastSpontaneousKind);
            const kind = pool[Math.floor(Math.random() * pool.length)] ?? "hop";
            const durMs =
              kind === "sprint"
                ? randRange(2900, 3400)
                : kind === "hop"
                  ? randRange(2200, 2500)
                  : randRange(2600, 3200);
            s.lastSpontaneousKind = kind;
            s.spontaneous = { kind, startedAt: now, until: now + durMs, peakTriggered: false };
            if (kind === "wave" && !bubbleRef.current) {
              const greets = [`Opa ${s.identity.userName}, tudo certo?`, "Tô por aqui! 👋", "Bora que bora!"];
              showTempBubble(greets[Math.floor(Math.random() * greets.length)], 2200);
            } else if (kind === "sprint" && !bubbleRef.current && Math.random() < 0.55) {
              showTempBubble("Corridinha! 💨", 1700);
            } else if (kind === "hop" && !bubbleRef.current && Math.random() < 0.45) {
              showTempBubble("Eba!", 1400);
            }
          }

          const stride = (s.walkDist / 48) % 1;
          frameIndex = MOV_ATLAS.walk + Math.floor(stride * 32);
          flip = s.dir === -1;
          targetScaleY = 1 - 0.012 * Math.sin(stride * TAU * 2);
          targetScaleX = 1 + 0.008 * Math.sin(stride * TAU * 2);
          targetTilt = s.dir * 0.014 * Math.sin(stride * TAU) + s.walkVx * 0.00032;
          // Olhar sutil acompanhando o cursor mesmo durante a caminhada!
          headX = 2.6 * s.gaze.headX.value;
          headY = 1.6 * s.gaze.headY.value;

          const halfStep = Math.floor((s.walkDist / 48) * 2);
          if (halfStep !== s.lastDustHalfStep) {
            s.lastDustHalfStep = halfStep;
            if (Math.abs(s.walkVx) > 36) {
              spawnDust(2, -s.dir * 20, "rgba(210, 222, 238, 0.45)");
            }
          }
        } else if (highMode === "server") {
          s.walkVx = 0;
          const stSec = Math.max(0, (now - s.serverStateChangedAt) / 1000);
          switch (s.serverOverride) {
            case "jumping": {
              const p = stSec % 1.85;
              if (p < 0.3) {
                frameIndex = transitionFrame(MOV_POSE.idle, MOV_POSE.anticipation, p, 0.13);
                targetScaleY = 1 - 0.1 * Math.sin((Math.PI * p) / 0.3);
                targetScaleX = 1 + 0.08 * Math.sin((Math.PI * p) / 0.3);
              } else if (p < 1.04) {
                const flight = (p - 0.3) / 0.74;
                localLiftPx = 34 * 4 * flight * (1 - flight);
                frameIndex = transitionFrame(MOV_POSE.anticipation, MOV_POSE.airborne, p - 0.3, 0.18);
                targetScaleY = 1 + 0.05 * Math.sin(TAU * flight);
                targetScaleX = 1 - 0.03 * Math.sin(TAU * flight);
                targetTilt = -0.04 * Math.sin(Math.PI * flight);
              } else {
                const landed = p - 1.04;
                frameIndex =
                  landed < 0.37
                    ? transitionFrame(MOV_POSE.airborne, MOV_POSE.relief, landed, 0.14)
                    : transitionFrame(MOV_POSE.relief, MOV_POSE.idle, landed - 0.37, 0.15);
                const bounce = 0.11 * Math.exp(-landed * 9) * Math.sin(landed * 23);
                targetScaleY = 1 - bounce;
                targetScaleX = 1 + bounce * 0.8;
              }
              break;
            }
            case "running-right":
            case "running-left": {
              const stride = ((stSec * 177) / 111) % 1;
              frameIndex = MOV_ATLAS.run + Math.floor(stride * 32);
              flip = s.serverOverride === "running-left";
              targetScaleY = 1 - 0.02 * Math.sin(stride * TAU * 2);
              targetTilt = (flip ? -1 : 1) * (0.025 + 0.015 * Math.sin(stride * TAU));
              break;
            }
            case "waving":
              frameIndex = sampleTrackFrame(MOV_TRACKS.wave, stSec);
              headX = Math.sin(stSec * 5.5) * 1.9;
              headY = Math.sin(stSec * 4.4) * 0.8;
              break;
            case "running":
              localYShift = PC_SEAT_OFFSET_Y;
              frameIndex = sampleTrackFrame(MOV_TRACKS.working, stSec);
              headX = Math.sin(stSec * 7.5) * 1.7;
              headY = Math.sin(stSec * 6.0) * 1.6;
              break;
            case "waiting":
              frameIndex = sampleTrackFrame(MOV_TRACKS.waiting, stSec);
              headX = Math.sin(stSec * 2.4) * 1.9;
              headY = Math.sin(stSec * 1.9) * 0.8;
              break;
            case "review":
              frameIndex = sampleTrackFrame(MOV_TRACKS.review, stSec);
              headX = Math.sin(stSec * 2.2) * 1.9;
              headY = Math.sin(stSec * 1.7) * 0.8;
              break;
            case "failed": {
              frameIndex = sampleTrackFrame(MOV_TRACKS.failed, stSec);
              const strength = Math.exp(-5 * (stSec % 2.61)) * 4;
              headX = Math.sin(stSec * 19) * strength * 1.9;
              break;
            }
            default:
              frameIndex = sampleTrackFrame(MOV_TRACKS.idle, stSec);
          }
        } else {
          // Idle: olhar 9x9 completo acompanhando o cursor suavemente!
          s.walkVx = 0;
          const g = s.gaze;
          const look = s.cursorScreen.active
            ? sampleLook9x9(g, 0.92, 0.88, sampleTrackFrame(MOV_TRACKS.idle, timeSec), 0.04)
            : { frameIndex: sampleTrackFrame(MOV_TRACKS.idle, timeSec), flip: false, yaw: 0, pitch: 0, active: false };
          frameIndex = look.frameIndex;
          flip = look.flip;
          localXShift = 1.8 * g.torsoX.value;
          targetScaleY = 1 + Math.sin(timeSec * 2.7) * 0.008;
          headX = look.active ? 4.4 * (g.headX.value - g.torsoX.value) + 1.2 * look.yaw : Math.sin(timeSec * 1.8) * 1.4;
          headY = look.active ? 2.4 * (g.headY.value - g.torsoY.value) + 1.1 * look.pitch : Math.sin(timeSec * 1.4) * 0.7;
        }

        // Integra molas de inclinação e squash/stretch
        const tiltK = s.dragging ? 155 : 115;
        const tiltD = s.dragging ? 13 : 12;
        s.tiltVel += ((targetTilt - s.tilt) * tiltK - s.tiltVel * tiltD) * dtSec;
        s.tilt += s.tiltVel * dtSec;

        const scaleK = 210;
        const scaleD = 16;
        s.scaleVelX += ((targetScaleX - s.scaleX) * scaleK - s.scaleVelX * scaleD) * dtSec;
        s.scaleVelY += ((targetScaleY - s.scaleY) * scaleK - s.scaleVelY * scaleD) * dtSec;
        s.scaleX += s.scaleVelX * dtSec;
        s.scaleY += s.scaleVelY * dtSec;

        // Atualiza partículas
        for (let i = s.particles.length - 1; i >= 0; i--) {
          const p = s.particles[i];
          p.life += dtSec;
          if (p.life >= p.maxLife) {
            s.particles.splice(i, 1);
            continue;
          }
          p.x += p.vx * dtSec;
          p.y += p.vy * dtSec;
          p.vy += 85 * dtSec;
          p.vx *= Math.pow(0.18, dtSec);
        }

        // Atualiza coraçõezinhos flutuando (carinho na cabeça / comemoração)
        for (let i = s.hearts.length - 1; i >= 0; i--) {
          const h = s.hearts[i];
          h.life += dtSec;
          if (h.life >= h.maxLife) {
            s.hearts.splice(i, 1);
            continue;
          }
          if (h.life > 0) {
            h.x += (h.vx + Math.sin(timeSec * 5 + i * 2) * 8) * dtSec;
            h.y += h.vy * dtSec;
            h.vy *= Math.pow(0.85, dtSec);
          }
        }

        const rx = Math.round(s.winX);
        const ry = Math.round(s.winY);
        if (rx !== s.lastSentX || ry !== s.lastSentY) {
          s.lastSentX = rx;
          s.lastSentY = ry;
          window.nullDot?.movePetWindow(rx, ry);
        }

        // Sincroniza a máscara X11 ShapeInput apenas quando muda (deixa áreas vazias 100% click-through!)
        const hasBubbleNow = Boolean(bubbleRef.current || promptRef.current);
        const bubbleHNow = hasBubbleNow ? s.bubbleHeightPx || (promptRef.current ? 66 : 36) : 0;
        const inputVisualMode: InputVisualMode =
          highMode === "climb"
            ? climbVisualPhase === "ledge-sit"
              ? "ledge-sit"
              : "climb"
            : highMode === "throwing"
              ? "throwing"
              : highMode === "drink" ||
                  highMode === "read" ||
                  highMode === "yawn" ||
                  highMode === "wardrobe" ||
                  highMode === "music" ||
                  highMode === "biceps" ||
                  highMode === "pushup" ||
                  highMode === "watch-movie" ||
                  highMode === "nap"
                ? highMode
                : s.activity;

        const shapeKey = `${s.dragging ? "D" : "N"}:${inputVisualMode}:${hasBubbleNow ? Math.ceil(bubbleHNow) : "0"}`;
        if (shapeKey !== s.lastInputShapeKey) {
          s.lastInputShapeKey = shapeKey;
          window.nullDot?.setInputShape?.(computeInputRects(inputVisualMode, hasBubbleNow, bubbleHNow, s.dragging));
        }

        // FPS adaptativo: 60fps em física/arraste/escalada/partículas, 30fps caminhando/rotinas, 15fps em poses calmas
        const needs60Fps =
          s.dragging ||
          s.throwState !== null ||
          s.climb !== null ||
          s.mouseSteal !== null ||
          s.returningToBar ||
          s.spontaneous !== null ||
          s.particles.length > 0 ||
          s.hearts.length > 0 ||
          now < s.wardrobeSparkleUntil;
        const needs30Fps =
          highMode === "walking" ||
          highMode === "attention" ||
          s.routine.active !== "none" ||
          highMode === "dizzy" ||
          highMode === "recover";
        const minDrawIntervalMs = needs60Fps ? 0 : needs30Fps ? 32 : 66;
        const shouldDrawNow = lastDrawAt === 0 || now - lastDrawAt >= minDrawIntervalMs;

        // RENDERIZAÇÃO ADAPTATIVA (suporte HiDPI mantendo espaço lógico 148x148)
        if (canvas && shouldDrawNow) {
          lastDrawAt = now;
          const dpr = Math.min(2, window.devicePixelRatio || 1);
          const targetW = Math.round(WIN_W * dpr);
          const targetH = Math.round(WIN_H * dpr);
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, WIN_W, WIN_H);
            ctx.imageSmoothingEnabled = false;

            // 1) Sombra dinâmica de contato no chão
            drawGroundShadow(
              ctx,
              CENTER_X + localXShift,
              FLOOR_Y,
              localLiftPx,
              s.tilt,
              s.scaleX,
              shadowOpacity,
              shadowRadiusScale
            );

            // Carregamento sob demanda + liberação automática dos atlases fora de uso
            const movKey: AtlasKey = resolvedOutfit === "digital" ? "digitalMov" : "casualMov";
            const rutinaKey: AtlasKey = resolvedOutfit === "digital" ? "digitalRotina" : "casualRotina";
            const needsRoutineAtlas =
              s.skin !== "null-signal" &&
              (highMode === "pushup" ||
                highMode === "watch-movie" ||
                highMode === "nap" ||
                highMode === "drink" ||
                highMode === "biceps" ||
                highMode === "read" ||
                highMode === "climb");
            const activeKeys = new Set<AtlasKey>();
            if (s.skin === "null-signal") {
              activeKeys.add("nullSheet");
            } else {
              activeKeys.add(movKey);
              if (needsRoutineAtlas) activeKeys.add(rutinaKey);
            }
            evictUnusedAtlases(now, activeKeys);

            const riggedMovImg = s.skin === "null-signal" ? imgs[movKey] : requestAtlas(movKey, now);
            const rutinaImg = needsRoutineAtlas ? requestAtlas(rutinaKey, now) : imgs[rutinaKey];
            const rutinaReady = needsRoutineAtlas && isRoutineAtlasReady(rutinaImg);

            // 2) Camadas de fundo dos cenários (cadeira, cama-fundo, aura/oração, almofada leitura só se fallback sem atlas rotina)
            if (showPcScene) {
              drawDeskBack(ctx, CENTER_X, FLOOR_Y, resolvedOutfit);
            } else if (showBedScene) {
              drawBedBack(ctx, CENTER_X, FLOOR_Y);
            } else if (showPrayerScene) {
              drawPrayerScene(ctx, CENTER_X, FLOOR_Y, timeSec);
            } else if (showReadScene && !rutinaReady) {
              drawReadBack(ctx, CENTER_X, FLOOR_Y, resolvedOutfit);
            }

            // 3) Partículas nos pés / troca de roupa / quique
            for (const p of s.particles) {
              const alpha = Math.max(0, 1 - p.life / p.maxLife);
              ctx.save();
              ctx.globalAlpha = alpha;
              ctx.fillStyle = p.color;
              ctx.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
              ctx.restore();
            }

            // 4) Personagem: atlas dedicado de rotina (`*-rotina.webp`) com qualidade pixel-art studio,
            //    Null Signal clássico ou Atlas Mini-vnz1nxz 257-quadros sem costuras!
            const riggedReady =
              s.skin !== "null-signal" &&
              !s.dragging &&
              (rutinaReady || (riggedMovImg.complete && riggedMovImg.naturalWidth > 0));
            const riggedKind:
              | "pushup"
              | "drink"
              | "biceps"
              | "read"
              | "ledge-sit"
              | "wall-climb"
              | "watch-movie"
              | "nap"
              | null = !riggedReady
              ? null
              : highMode === "pushup"
                ? "pushup"
                : highMode === "watch-movie" && skipStandingSprite
                  ? "watch-movie"
                  : highMode === "nap"
                    ? "nap"
                    : highMode === "drink"
                      ? "drink"
                      : highMode === "biceps"
                        ? "biceps"
                        : highMode === "read"
                          ? "read"
                          : highMode === "climb" && climbVisualPhase === "ledge-sit"
                            ? "ledge-sit"
                            : highMode === "climb" &&
                                climbVisualPhase === "climb-up" &&
                                s.climb?.plan.climbApproach === "wall"
                              ? "wall-climb"
                              : null;
            const riggedPose = {
              movImg: riggedMovImg,
              rotinaImg: rutinaReady ? rutinaImg : null,
              frameIndex,
              headX,
              headY,
              tilt: s.tilt,
              scaleX: s.scaleX,
              scaleY: s.scaleY
            };

            if (riggedKind === "pushup") {
              drawPushupScene(ctx, CENTER_X, FLOOR_Y, resolvedOutfit, s.routinePhaseSec, timeSec, {
                movImg: riggedMovImg,
                rotinaImg: rutinaReady ? rutinaImg : null,
                dir: s.dir
              });
            } else if (riggedKind === "watch-movie") {
              drawMovieWatchScene(ctx, CENTER_X, FLOOR_Y, resolvedOutfit, s.routinePhaseSec, timeSec, {
                rotinaImg: rutinaReady ? rutinaImg : null,
                dir: s.dir
              });
            } else if (riggedKind === "nap") {
              drawCalmNapScene(ctx, CENTER_X, FLOOR_Y, resolvedOutfit, s.routinePhaseSec, timeSec, {
                rotinaImg: rutinaReady ? rutinaImg : null,
                dir: 1
              });
            } else if (riggedKind === "drink") {
              drawDrinkScene(
                ctx,
                CENTER_X + localXShift,
                FLOOR_Y + localYShift,
                resolvedOutfit,
                s.routinePhaseSec,
                timeSec,
                riggedPose
              );
            } else if (riggedKind === "biceps") {
              drawBicepsScene(
                ctx,
                CENTER_X + localXShift,
                FLOOR_Y + localYShift,
                resolvedOutfit,
                s.routinePhaseSec,
                timeSec,
                { ...riggedPose, dir: 1 }
              );
            } else if (riggedKind === "read") {
              drawReadScene(ctx, CENTER_X + localXShift, FLOOR_Y + localYShift, resolvedOutfit, timeSec, {
                ...riggedPose,
                flip
              });
            } else if (riggedKind === "ledge-sit") {
              drawLedgeSitScene(ctx, CENTER_X + localXShift, FLOOR_Y, resolvedOutfit, timeSec, {
                ...riggedPose,
                flip
              });
            } else if (riggedKind === "wall-climb") {
              drawWallClimbScene(ctx, CENTER_X, FLOOR_Y, resolvedOutfit, timeSec, {
                movImg: riggedMovImg,
                rotinaImg: rutinaReady ? rutinaImg : null,
                wallSide: climbWallSide,
                tilt: s.tilt,
                scaleX: s.scaleX,
                scaleY: s.scaleY
              });
            } else if (skipStandingSprite) {
              // Cena riggada ainda carregando o atlas: não desenha sprite em pé sobreposto
            } else if (s.skin === "null-signal") {
              const sheet = requestAtlas("nullSheet", now);
              if (sheet.complete && sheet.naturalWidth > 0) {
                let row = 0;
                let col = 0;
                // Null Signal mantém o olhar clássico original (apenas atenção/pausa de queda)
                const nullCanGaze =
                  (highMode === "attention" || highMode === "drop-pause") &&
                  s.cursorScreen.active &&
                  curDist > 28;

                if (highMode === "dragging") {
                  if (s.shakeEnergy >= 44) {
                    row = 5;
                    col = s.dragVx > 130 ? 1 : s.dragVx < -130 ? 5 : Math.floor(now / 120) % 2 === 0 ? 0 : 2;
                  } else if (s.shakeEnergy >= 18 || Math.hypot(s.dragVx, s.dragVy) >= 220) {
                    row = 6;
                    col = s.dragVx > 100 ? 2 : s.dragVx < -100 ? 1 : 0;
                  } else {
                    row = 4;
                    col = 2;
                  }
                } else if (highMode === "dizzy") {
                  row = 5;
                  col = Math.floor(now / 260) % 2 === 0 ? 0 : 3;
                } else if (nullCanGaze) {
                  const deg = ((Math.atan2(curDx, -curDy) * 180) / Math.PI + 360) % 360;
                  const idx = Math.round(deg / 22.5) % 16;
                  row = idx < 8 ? 9 : 10;
                  col = idx % 8;
                } else {
                  const animKey: AnimState =
                    highMode === "pc"
                      ? "running"
                      : highMode === "devotional" || highMode === "read"
                        ? "review"
                        : highMode === "walking" ||
                            (highMode === "climb" &&
                              (climbVisualPhase === "move-to-base" || climbVisualPhase === "walk-word")) ||
                            (highMode === "spontaneous" && s.spontaneous?.kind === "sprint") ||
                            (highMode === "mouse-steal" &&
                              (s.mouseSteal?.phase === "approach" || s.mouseSteal?.phase === "carry"))
                          ? s.dir === 1
                            ? "running-right"
                            : "running-left"
                          : highMode === "falling" ||
                              highMode === "throwing" ||
                              (highMode === "climb" &&
                                (climbVisualPhase === "climb-up" ||
                                  climbVisualPhase === "hop-word" ||
                                  climbVisualPhase === "descend")) ||
                              (highMode === "mouse-steal" && s.mouseSteal?.phase === "grab")
                            ? "jumping"
                            : highMode === "mouse-steal" && s.mouseSteal?.phase === "escaped"
                              ? "failed"
                              : highMode === "server"
                                ? s.serverOverride
                                : "idle";
                  const spec = NULL_ANIMS[animKey] ?? NULL_ANIMS.idle;
                  const safeF = s.nullFrame % spec.frames;
                  s.nullFrameTimerMs += dt;
                  if (s.nullFrameTimerMs >= spec.durations[safeF]) {
                    s.nullFrameTimerMs = 0;
                    s.nullFrame = (safeF + 1) % spec.frames;
                  }
                  row = spec.row;
                  col = s.nullFrame % spec.frames;
                }

                ctx.save();
                const pivotX = CENTER_X;
                const pivotY = s.dragging ? NULL_OFFSET_Y + 22 : FLOOR_Y;
                ctx.translate(pivotX + localXShift, pivotY - localLiftPx + localYShift);
                ctx.rotate(s.tilt);
                ctx.scale(s.scaleX, s.scaleY);
                ctx.translate(-pivotX, -pivotY);
                ctx.drawImage(
                  sheet,
                  col * NULL_CELL_W,
                  row * NULL_CELL_H,
                  NULL_CELL_W,
                  NULL_CELL_H,
                  NULL_OFFSET_X,
                  NULL_OFFSET_Y,
                  NULL_DRAW_W,
                  NULL_DRAW_H
                );
                if (paintDizzyEyes) {
                  drawNullDizzyEyes(ctx, NULL_OFFSET_X, NULL_OFFSET_Y, timeSec, dizzyIntensity);
                }
                ctx.restore();
              }
            } else {
              const movImg = riggedMovImg;
              const outfitMeta = MOV_OUTFIT_META[resolvedOutfit];

              if (movImg.complete && movImg.naturalWidth > 0) {
                const sx = (frameIndex % MOV_CELL.columns) * MOV_CELL.width;
                const sy = Math.floor(frameIndex / MOV_CELL.columns) * MOV_CELL.height;

                ctx.save();
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = "high";

                if (s.dragging) {
                  const headPivotY = FLOOR_Y - 68;
                  ctx.translate(CENTER_X, headPivotY);
                  ctx.rotate(s.tilt);
                  ctx.scale((flip ? -1 : 1) * MOV_SCALE * s.scaleX, MOV_SCALE * s.scaleY);
                  ctx.translate(0, 174);
                } else {
                  ctx.translate(CENTER_X + localXShift, FLOOR_Y - localLiftPx + localYShift);
                  ctx.rotate(s.tilt);
                  ctx.scale((flip ? -1 : 1) * MOV_SCALE * s.scaleX, MOV_SCALE * s.scaleY);
                }

                const offsetX = headX * (flip ? -1 : 1);
                const effHeadY = headY;
                const useBands = Math.abs(offsetX) > 0.35 || Math.abs(effHeadY) > 0.35;

                drawMovFrame(ctx, movImg, sx, sy, offsetX, effHeadY);

                if (paintDizzyEyes && frameIndex === MOV_POSE.idle) {
                  paintMovDizzyEyes(ctx, outfitMeta.eyes, timeSec, useBands ? offsetX : 0, useBands ? effHeadY : 0);
                }

                ctx.restore();
              }
            }

            // 5) Camadas frontais dos cenários fixos e da rotina viva (para TODAS as skins!)
            if (showPcScene) {
              drawDeskAndLaptop(ctx, CENTER_X, FLOOR_Y, resolvedOutfit, timeSec);
            } else if (showDevotionalScene) {
              drawDevotionalScene(ctx, CENTER_X, FLOOR_Y, timeSec);
            } else if (showBedScene) {
              drawBedFront(ctx, CENTER_X, FLOOR_Y, resolvedOutfit, timeSec);
            } else if (showStudyScene) {
              drawStudyScene(
                ctx,
                CENTER_X,
                FLOOR_Y,
                resolvedOutfit,
                getStudyElapsedSec(s.studyTimer),
                !s.studyTimer.running,
                timeSec
              );
            } else if (showYawnScene && s.skin !== "null-signal") {
              drawYawnBubble(ctx, CENTER_X, FLOOR_Y, timeSec);
            } else if (showMusicScene) {
              drawMusicScene(ctx, CENTER_X, FLOOR_Y, resolvedOutfit, timeSec, {
                bodyShiftX: localXShift,
                bodyShiftY: localYShift - localLiftPx,
                headOffsetX: headX * MOV_SCALE,
                headOffsetY: headY * MOV_SCALE,
                tilt: s.tilt,
                scaleX: s.scaleX,
                scaleY: s.scaleY,
                isNullSignal: s.skin === "null-signal"
              });
            }
            // (drink / read / biceps / pushup / ledge-sit / wall-climb já foram desenhados completos e riggados no passo 4)

            // 5.5) Efeitos de escalada (palavras/bordas/pezinhos balançando/pulo) e troca de roupa
            if (highMode === "climb" && climbVisualPhase) {
              drawClimbEffects(ctx, {
                cx: CENTER_X + localXShift,
                floorY: FLOOR_Y,
                outfit: resolvedOutfit,
                phase: climbVisualPhase,
                timeSec,
                dir: climbDir,
                wallSide: climbWallSide,
                liftPx: localLiftPx,
                label: climbLabel,
                landFlash: climbLandFlash,
                showDanglingFeet: climbVisualPhase === "ledge-sit" && riggedKind !== "ledge-sit",
                isNullSignal: s.skin === "null-signal"
              });
            }
            if (showWardrobeSparkle) {
              drawWardrobeSparkle(ctx, CENTER_X, FLOOR_Y, wardrobeSparkleOutfit, wardrobeSparkleProgress);
            }

            // 6) Efeitos sobre a cabeça (gotas de suor ao chacoalhar + estrelinhas de tontura)
            if (sweatIntensity > 0.05) {
              drawSweatDrops(ctx, CENTER_X, FLOOR_Y - 76, timeSec, sweatIntensity);
            }
            if (paintDizzyEyes && s.skin !== "null-signal") {
              drawDizzyOrbitStars(
                ctx,
                CENTER_X,
                FLOOR_Y - 84,
                timeSec,
                dizzyIntensity,
                MOV_OUTFIT_META[resolvedOutfit].accentColor
              );
            }

            // 6.5) Animação do mouse roubado na mão / debaixo do braço
            if (
              highMode === "mouse-steal" &&
              s.mouseSteal &&
              (s.mouseSteal.phase === "grab" ||
                s.mouseSteal.phase === "carry" ||
                s.mouseSteal.phase === "escaped" ||
                s.mouseSteal.phase === "done")
            ) {
              drawStolenMouseAnimation(ctx, {
                cx: CENTER_X + localXShift,
                floorY: FLOOR_Y + localYShift,
                liftPx: localLiftPx,
                tilt: s.tilt,
                scaleX: s.scaleX,
                scaleY: s.scaleY,
                dir: s.mouseSteal.carryDir,
                outfit: resolvedOutfit,
                phase: s.mouseSteal.phase,
                phaseElapsedSec: (now - s.mouseSteal.phaseStartedAt) / 1000,
                stride: (s.walkDist / 52) % 1,
                timeSec,
                isNullSignal: s.skin === "null-signal"
              });
            }

            // 7) Coraçõezinhos flutuando do carinho na cabeça / celebrações
            for (const h of s.hearts) {
              if (h.life <= 0) continue;
              const t = h.life / h.maxLife;
              const alpha = t < 0.2 ? t / 0.2 : Math.max(0, 1 - (t - 0.2) / 0.8);
              drawPetHeart(ctx, h.x, h.y, alpha);
            }
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      (Object.keys(imgs) as AtlasKey[]).forEach((key) => {
        imgs[key].src = "";
      });
    };
  }, [assetVersion]);

  const triggerAttention = (screenX: number, screenY: number, userMoved = false) => {
    const s = stateRef.current;
    const now = performance.now();
    if (s.mouseSteal?.carryActiveInMain) {
      s.cursorScreen = { x: screenX, y: screenY, active: true, movedAt: s.cursorScreen.movedAt };
      return;
    }
    const actuallyMoved =
      userMoved &&
      (Math.abs(screenX - s.cursorScreen.x) >= 2 || Math.abs(screenY - s.cursorScreen.y) >= 2);
    s.cursorScreen = {
      x: screenX,
      y: screenY,
      active: true,
      movedAt: actuallyMoved ? Date.now() : s.cursorScreen.movedAt
    };
    window.nullDot?.anchorCursor(screenX, screenY, actuallyMoved);

    if (
      !s.dragging &&
      !s.throwState &&
      !s.climb &&
      s.routine.active === "none" &&
      s.activity === "walk" &&
      s.serverOverride === "idle" &&
      !s.mouseSteal &&
      now >= s.pettingUntil &&
      now >= s.dizzyUntil &&
      now >= s.recoverUntil
    ) {
      if (actuallyMoved && now >= s.attentionCooldownUntil && now >= s.attentionUntil) {
        s.attentionUntil = now + ATTENTION_DURATION_MS;
        s.returningToBar = false;
        s.spontaneous = null;
        triggerSquash(1.05, 0.95);
      }
    }
  };

  const trackHeadPetting = (screenX: number, screenY: number, now: number) => {
    const s = stateRef.current;
    if (
      s.dragging ||
      s.throwState ||
      s.serverOverride !== "idle" ||
      s.mouseSteal ||
      s.activity === "bed" ||
      s.activity === "prayer" ||
      s.routine.active === "pushup" ||
      now < s.dizzyUntil ||
      now < s.recoverUntil ||
      now < s.pettingCooldownUntil
    ) {
      return;
    }

    const headCenterX = s.winX + CENTER_X + (s.activity === "study" ? -22 : 0);
    const inHeadZone =
      Math.abs(screenX - headCenterX) <= 36 &&
      screenY >= s.winY + FLOOR_Y - 94 &&
      screenY <= s.winY + FLOOR_Y - 36;

    if (!inHeadZone) {
      if (now - s.petLastStrokeAt > 750) {
        s.petReversals = 0;
        s.petAccumDx = 0;
        s.petLastSign = 0;
      }
      return;
    }

    if (s.petLastStrokeAt === 0 || now - s.petLastStrokeAt > 1100) {
      s.petLastX = screenX;
      s.petAccumDx = 0;
      s.petLastSign = 0;
      s.petReversals = 0;
      s.petLastStrokeAt = now;
      return;
    }

    const dx = screenX - s.petLastX;
    s.petLastX = screenX;

    if (Math.abs(dx) >= 1.5 && Math.abs(dx) <= 46) {
      s.petAccumDx += dx;
      s.petLastStrokeAt = now;
      if (Math.abs(s.petAccumDx) >= 9) {
        const sign = Math.sign(s.petAccumDx);
        if (s.petLastSign !== 0 && sign !== s.petLastSign) {
          s.petReversals += 1;
          s.mouseHoverAboveMs = 0;
        }
        s.petLastSign = sign;
        s.petAccumDx = 0;

        if (s.petReversals >= 3) {
          s.petReversals = 0;
          s.petLastSign = 0;
          s.pettingUntil = now + 2400;
          s.pettingCooldownUntil = now + 4500;
          s.attentionUntil = 0;
          s.mouseHoverAboveMs = 0;
          triggerSquash(1.09, 0.92);
          spawnPetHearts(3);
          showTempBubble(`Hehe, valeu ${s.identity.userName}!`, 2200);
        }
      }
    }
  };

  const handlePointerEnter = (e: React.PointerEvent<HTMLDivElement>) => {
    triggerAttention(e.screenX, e.screenY, false);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 2) {
      const s = stateRef.current;
      if (window.nullDot?.openPetContextMenu) {
        window.nullDot.openPetContextMenu(s.activity);
      } else {
        window.nullDot?.openPanel();
      }
      return;
    }
    if (e.button !== 0) return;

    const s = stateRef.current;
    const now = performance.now();
    s.dragging = true;
    s.pointerId = e.pointerId;
    s.didDragMove = false;
    s.dragSpeechTier = -1;
    s.dragOffsetX = e.screenX - s.winX;
    s.dragOffsetY = e.screenY - s.winY;
    s.dragStartScreenX = e.screenX;
    s.dragStartScreenY = e.screenY;
    s.lastDragX = e.screenX;
    s.lastDragY = e.screenY;
    s.lastDragTime = now;
    s.dragVx = 0;
    s.dragVy = 0;
    s.lastVxSign = 0;
    s.shakeEnergy = 0;
    s.peakShake = 0;
    s.fallVy = 0;
    s.dizzyUntil = 0;
    s.recoverUntil = 0;
    s.spontaneous = null;
    s.throwState = null;
    s.climb = null;
    s.climbFetching = false;
    s.climbReqSeq += 1;
    if (s.routine.active !== "none") {
      s.routine = cancelRoutineAction(s.routine, now, 28_000);
    }
    if (s.mouseSteal?.carryActiveInMain) {
      window.nullDot?.mouseCarry?.({ action: "stop" });
    }
    s.mouseSteal = null;
    s.mouseHoverAboveMs = 0;
    s.pettingUntil = 0;
    s.cursorScreen = { x: e.screenX, y: e.screenY, active: true, movedAt: Date.now() };
    window.nullDot?.anchorCursor(e.screenX, e.screenY);
    triggerSquash(0.93, 1.08);

    // Refresh leve de plataformas (AT-SPI, zero screenshot) se cache estiver antigo, para pouso pós-arremesso!
    if (
      s.climbEnabled &&
      !s.isFullscreen &&
      s.activity === "walk" &&
      (!s.lastScreen || Date.now() - s.lastScreen.capturedAt > 45_000)
    ) {
      const disp = findDisplayForWalkX(s.displays, s.winX + WIN_W / 2, s.winY + WIN_H / 2);
      void apiFetch<ScreenContextSnapshot>("/api/pet/sense-screen", {
        method: "POST",
        body: JSON.stringify({
          force: false,
          excludeRect: { x: Math.round(s.winX), y: Math.round(s.winY), w: WIN_W, h: WIN_H },
          monitorBounds: { x: Math.round(disp.x), y: Math.round(disp.y), w: Math.round(disp.width), h: Math.round(disp.height) },
          maxPlatforms: 32
        })
      })
        .then((snap) => {
          if (snap.platforms.length > 0) {
            stateRef.current.lastScreen = snap;
          }
        })
        .catch(() => {});
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignora
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = stateRef.current;
    const now = performance.now();
    if (!s.dragging && s.mouseSteal?.carryActiveInMain) {
      s.cursorScreen = { x: e.screenX, y: e.screenY, active: true, movedAt: s.cursorScreen.movedAt };
      return;
    }
    const actuallyMoved =
      s.dragging ||
      Math.abs(e.screenX - s.cursorScreen.x) >= 2 ||
      Math.abs(e.screenY - s.cursorScreen.y) >= 2;
    s.cursorScreen = {
      x: e.screenX,
      y: e.screenY,
      active: true,
      movedAt: actuallyMoved ? Date.now() : s.cursorScreen.movedAt
    };
    window.nullDot?.anchorCursor(e.screenX, e.screenY, actuallyMoved);

    if (!s.dragging) {
      trackHeadPetting(e.screenX, e.screenY, now);
      triggerAttention(e.screenX, e.screenY, actuallyMoved);
      return;
    }

    if (!s.didDragMove && Math.hypot(e.screenX - s.dragStartScreenX, e.screenY - s.dragStartScreenY) > 6) {
      s.didDragMove = true;
      s.dragSpeechTier = 0;
      showTempBubble("Opa!", 1200, { replacePrompt: true });
    }

    const dtMs = Math.max(4, now - s.lastDragTime);
    const dx = e.screenX - s.lastDragX;
    const dy = e.screenY - s.lastDragY;
    const instVx = (dx / dtMs) * 1000;
    const instVy = (dy / dtMs) * 1000;
    s.dragVx = s.dragVx * 0.45 + instVx * 0.55;
    s.dragVy = s.dragVy * 0.45 + instVy * 0.55;

    const sign = Math.abs(dx) > 4 ? Math.sign(dx) : s.lastVxSign;
    const reversed = s.lastVxSign !== 0 && sign !== 0 && sign !== s.lastVxSign;
    s.lastVxSign = sign;

    const instSpeed = Math.hypot(instVx, instVy);
    let gain = 0;
    if (instSpeed > 300) gain += Math.min(18, (instSpeed - 300) / 135);
    if (reversed && instSpeed > 240) gain += 17;
    s.shakeEnergy = Math.min(100, s.shakeEnergy + gain);
    s.peakShake = Math.max(s.peakShake, s.shakeEnergy);

    if (s.shakeEnergy >= 44 && s.dragSpeechTier < 2) {
      s.dragSpeechTier = 2;
      showTempBubble("Eitaa!! Paraa!", 1700, { replacePrompt: true });
    } else if (s.shakeEnergy >= 18 && s.dragSpeechTier < 1) {
      s.dragSpeechTier = 1;
      showTempBubble("Ei, devagar!", 1500, { replacePrompt: true });
    }

    s.lastDragX = e.screenX;
    s.lastDragY = e.screenY;
    s.lastDragTime = now;

    const bounds = getCombinedBounds(s.displays);
    const nextX = clamp(e.screenX - s.dragOffsetX, bounds.minX, bounds.maxX - WIN_W);
    const nextY = clamp(e.screenY - s.dragOffsetY, bounds.minY, bounds.maxY - WIN_H);
    s.winX = nextX;
    s.winY = nextY;

    const rx = Math.round(nextX);
    const ry = Math.round(nextY);
    if (rx !== s.lastSentX || ry !== s.lastSentY) {
      s.lastSentX = rx;
      s.lastSentY = ry;
      window.nullDot?.movePetWindow(rx, ry);
    }
  };

  const finishDragOrClick = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = stateRef.current;
    if (!s.dragging) return;
    s.dragging = false;
    if (s.pointerId !== null) {
      try {
        e.currentTarget.releasePointerCapture(s.pointerId);
      } catch {
        // ignora
      }
      s.pointerId = null;
    }

    if (s.didDragMove) {
      const now = performance.now();
      s.attentionUntil = 0;
      const disp = findDisplayForWalkX(s.displays, s.winX + WIN_W / 2, s.winY + WIN_H / 2);
      const groundY = disp.y + disp.height - WIN_H;
      const liftAboveGround = Math.max(0, groundY - s.winY);
      const wasShakenHard = s.peakShake >= 38;
      const highDrop = liftAboveGround > 65;
      const dizzyMs = Math.round(2500 + Math.min(2500, s.peakShake * 28));

      if (s.activity === "walk") {
        // Física de arremesso com inércia, quique nas bordas/teto e pouso na barra OU em plataformas!
        if (shouldStartThrow(s.dragVx, s.dragVy, liftAboveGround)) {
          s.throwState = createThrowPhysics(s.winX, s.winY, s.dragVx, s.dragVy);
          s.returningToBar = false;
          s.dropWaitUntil = 0;
          s.fallVy = 0;
          s.pendingDizzyMs = s.peakShake >= 26 ? dizzyMs : 0;
          s.lastThrowBounceSpeechAt = 0;
          triggerSquash(0.9, 1.12);
          spawnDust(5, -Math.sign(s.dragVx || 1) * 28, "rgba(56, 189, 248, 0.72)");
          const line = pickContextualLine({
            context: "throw-launch",
            userName: s.identity.userName,
            petName: s.identity.petName,
            lastLine: s.lastChatLine
          });
          s.lastChatLine = line;
          showTempBubble(line, 1800, { replacePrompt: true });
        } else if (Math.abs(s.winY - groundY) > 10) {
          s.dropWaitUntil = now + (wasShakenHard ? DROP_PAUSE_SHAKEN_MS : DROP_PAUSE_NORMAL_MS);
          s.returningToBar = true;
          s.fallVy = 80;
          s.pendingDizzyMs = s.peakShake >= 18 || highDrop ? dizzyMs : 0;
          showTempBubble("Whoa!", 1500, { replacePrompt: true });
        } else {
          s.winY = groundY;
          s.returningToBar = false;
          triggerSquash(1.14, 0.86);
          spawnDust(5, 0);
          if (s.peakShake >= 18) {
            s.dizzyTotalMs = dizzyMs;
            s.dizzyUntil = now + dizzyMs;
            s.recoverStartAt = s.dizzyUntil;
            s.recoverUntil = s.dizzyUntil + 1050;
            s.recoverAnnounced = false;
            showTempBubble("Tô vendo estrelinhas...", Math.min(2800, dizzyMs), { replacePrompt: true });
          }
        }
      } else {
        triggerSquash(1.12, 0.88);
        if (s.peakShake >= 24) {
          s.dizzyTotalMs = dizzyMs;
          s.dizzyUntil = now + dizzyMs;
          s.recoverStartAt = s.dizzyUntil;
          s.recoverUntil = s.dizzyUntil + 1050;
          s.recoverAnnounced = false;
          showTempBubble("Tô vendo estrelinhas...", Math.min(2800, dizzyMs), { replacePrompt: true });
        }
      }
    } else {
      if (clickTimerRef.current) {
        window.clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
        window.nullDot?.openPanel();
      } else {
        clickTimerRef.current = window.setTimeout(() => {
          clickTimerRef.current = null;
          const cur = stateRef.current;
          if (cur.activity === "study") {
            void apiFetch<{ studyTimer: StudyTimerState }>("/api/pet/study", {
              method: "POST",
              body: JSON.stringify({ action: "toggle" })
            })
              .then((res) => {
                cur.studyTimer = res.studyTimer;
                triggerSquash(1.09, 0.91);
                const clock = formatStudyClock(getStudyElapsedSec(res.studyTimer));
                showTempBubble(res.studyTimer.running ? `Foco retomado! (${clock})` : `Pausado em ${clock}`, 2000, {
                  replacePrompt: true
                });
              })
              .catch(() => {});
            return;
          }
          const nextActivity: PetActivity = cur.activity === "walk" ? "pc" : "walk";
          applyActivity(nextActivity, { announce: true, syncServer: true });
        }, 230);
      }
    }
  };

  return (
    <div
      className="relative h-screen w-screen overflow-hidden select-none touch-none"
      onPointerEnter={handlePointerEnter}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDragOrClick}
      onPointerCancel={finishDragOrClick}
      onContextMenu={(e) => e.preventDefault()}
    >
      {activePrompt ? (
        <div
          ref={bubbleBoxRef}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-auto absolute top-0.5 left-1/2 z-20 w-[142px] -translate-x-1/2 rounded-lg border border-cyan-400/75 bg-[#0b0e16]/96 px-1.5 py-1 text-center font-crt text-[9px] leading-[1.15] text-zinc-100 shadow-lg"
        >
          <div className="flex items-start justify-between gap-1">
            <p className="flex-1 whitespace-normal break-words text-left">
              <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-cyan-400 align-middle" />
              {activePrompt.question}
            </p>
            <button
              type="button"
              aria-label="Fechar"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                clearPromptSynced();
              }}
              className="shrink-0 cursor-pointer px-0.5 text-[9px] leading-none text-zinc-400 hover:text-zinc-100"
            >
              ×
            </button>
          </div>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-1">
            {activePrompt.options.map((opt) => {
              const toneCls =
                opt.tone === "positive"
                  ? "border-emerald-400/75 bg-emerald-500/20 text-emerald-100 hover:bg-emerald-500/35"
                  : opt.tone === "primary"
                    ? "border-cyan-400/80 bg-cyan-500/20 text-cyan-100 hover:bg-cyan-500/35"
                    : "border-zinc-500/70 bg-zinc-800/90 text-zinc-200 hover:bg-zinc-700/90";
              return (
                <button
                  key={opt.id}
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    handlePromptOptionClick(activePrompt, opt);
                  }}
                  className={`cursor-pointer rounded border px-1.5 py-[2px] text-[8.5px] leading-none font-medium transition-colors ${toneCls}`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        bubble && (
          <div ref={bubbleBoxRef} className="pointer-events-none absolute top-1 left-1/2 z-10 w-max max-w-[140px] -translate-x-1/2">
            <button
              type="button"
              title="Clique para abrir o chat"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                window.nullDot?.openPanel();
              }}
              className="pointer-events-auto block w-full cursor-pointer rounded-lg border border-cyan-400/65 bg-[#0c0e14]/95 px-2 py-1 text-center font-crt text-[10px] leading-tight whitespace-normal break-words text-zinc-100 shadow-lg transition-colors hover:border-cyan-300 hover:bg-[#141826]"
            >
              <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-cyan-400 align-middle" />
              {bubble}
            </button>
          </div>
        )
      )}
      <canvas
        ref={canvasRef}
        className={`${petSkin === "null-signal" ? "pixel-canvas " : ""}block h-full w-full cursor-grab active:cursor-grabbing`}
      />
    </div>
  );
}
