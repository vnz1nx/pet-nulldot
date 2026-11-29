import { useEffect, useRef, useState } from "react";
import { apiFetch, connectWs, type DisplayWorkArea, type InputRect, type StudyTimerState } from "../api";
import {
  createGazeState,
  drawBedBack,
  drawBedFront,
  drawDeskAndLaptop,
  drawDeskBack,
  drawDevotionalScene,
  drawPetHeart,
  drawPrayerScene,
  drawStolenMouseAnimation,
  drawStudyScene,
  drawSweatDrops,
  easeSmoothstep,
  followCriticalSpring,
  formatStudyClock,
  formatStudySummary,
  MOV_ATLAS,
  MOV_CELL,
  MOV_OUTFIT_META,
  MOV_POSE,
  MOV_TRACKS,
  paintMovDizzyEyes,
  sampleTrackFrame,
  transitionFrame,
  type GazeState,
  type OutfitKind,
  type PetActivity,
  type PetSkinId
} from "./miniVnzData";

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

const CHAT_LINES: Record<PetActivity, string[]> = {
  walk: [
    "E aí vnzinxz, bora codar?",
    "Tô de olho nesse projeto 👀",
    "Já bebeu água?",
    "Se precisar, tô no topo!",
    "Qual a missão de hoje?",
    "1 clique e eu sento no PC!"
  ],
  pc: [
    "Codando firme aqui 💻",
    "Tô de olho nesse projeto 👀",
    "Já bebeu água, vnzinxz?",
    "Se precisar, clica aqui!",
    "Café + código, combo perfeito!"
  ],
  devotional: [
    "Que paz no devocional 📖",
    "Palavra boa demais hoje!",
    "Recarregando a alma ✨"
  ],
  prayer: [
    "Em oração silenciosa 🙏",
    "Paz que excede tudo ✨"
  ],
  bed: [
    "Zzz... descansando um pouco",
    "Só mais 5 minutinhos... 💤"
  ],
  study: [
    "Foco total nos estudos! 📚",
    "Bora garantir essa aprovação! 🔥",
    "1 clique pausa o cronômetro ⏱️",
    "Sem distrações, você consegue! 💪"
  ]
};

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

function findDisplayForPoint(displays: DisplayWorkArea[], cx: number, cy: number): DisplayWorkArea {
  for (const d of displays) {
    if (cx >= d.x && cx <= d.x + d.width && cy >= d.y && cy <= d.y + d.height) {
      return d;
    }
  }
  let best: DisplayWorkArea | null = null;
  let bestDist = Infinity;
  for (const d of displays) {
    const dx = cx < d.x ? d.x - cx : cx > d.x + d.width ? cx - (d.x + d.width) : 0;
    const dy = cy < d.y ? d.y - cy : cy > d.y + d.height ? cy - (d.y + d.height) : 0;
    const dist = Math.hypot(dx, dy);
    if (dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  }
  return best ?? displays.find((d) => d.primary) ?? displays[0] ?? { id: 0, x: 0, y: 0, width: 1920, height: 1080, primary: true };
}

/**
 * Seleciona o monitor correspondente à coordenada X atual durante a caminhada multi-monitor,
 * permitindo cruzar suavemente entre monitores de alturas diferentes.
 */
function findDisplayForWalkX(displays: DisplayWorkArea[], cx: number, cy: number): DisplayWorkArea {
  const horizMatches = displays.filter((d) => cx >= d.x && cx <= d.x + d.width);
  if (horizMatches.length === 1) return horizMatches[0];
  if (horizMatches.length > 1) {
    let best = horizMatches[0];
    let bestDy = Infinity;
    for (const d of horizMatches) {
      const dy = cy < d.y ? d.y - cy : cy > d.y + d.height ? cy - (d.y + d.height) : 0;
      if (dy < bestDy) {
        bestDy = dy;
        best = d;
      }
    }
    return best;
  }
  return findDisplayForPoint(displays, cx, cy);
}

function getCombinedBounds(displays: DisplayWorkArea[]) {
  if (displays.length === 0) return { minX: 0, minY: 0, maxX: 1920, maxY: 1080 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const d of displays) {
    minX = Math.min(minX, d.x);
    minY = Math.min(minY, d.y);
    maxX = Math.max(maxX, d.x + d.width);
    maxY = Math.max(maxY, d.y + d.height);
  }
  return { minX, minY, maxX, maxY };
}

function isValidActivity(val: unknown): val is PetActivity {
  return val === "walk" || val === "pc" || val === "devotional" || val === "prayer" || val === "bed" || val === "study";
}

function getStudyElapsedSec(timer: StudyTimerState): number {
  const ms = timer.accumulatedMs + (timer.running && timer.startedAt !== null ? Math.max(0, Date.now() - timer.startedAt) : 0);
  return Math.floor(ms / 1000);
}

function computeInputRects(activity: PetActivity, hasBubble: boolean, dragging: boolean): InputRect[] {
  if (dragging) {
    return [{ x: 0, y: 0, w: WIN_W, h: WIN_H }];
  }
  const rects: InputRect[] = [];
  if (activity === "study") {
    rects.push({ x: 8, y: 44, w: 136, h: 102 });
  } else if (activity === "pc" || activity === "bed") {
    rects.push({ x: 30, y: 44, w: 88, h: 102 });
  } else if (activity === "devotional" || activity === "prayer") {
    rects.push({ x: 40, y: 44, w: 84, h: 102 });
  } else {
    // Corpo do personagem + margem confortável para carinho/clique, deixando os cantos vazios click-through
    rects.push({ x: 42, y: 44, w: 64, h: 102 });
  }
  if (hasBubble) {
    rects.push({ x: 4, y: 0, w: 140, h: 40 });
  }
  return rects;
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
  const useBands = Math.abs(offsetX) > 0.35 || Math.abs(headY) > 0.35;
  if (!useBands) {
    ctx.drawImage(
      movImg,
      sx,
      sy,
      MOV_CELL.width,
      MOV_CELL.height,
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
      sx,
      sy + top,
      MOV_CELL.width,
      bandH + extraSrc,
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
  const [bubble, setBubble] = useState<string>("");
  const [serverState, setServerState] = useState<AnimState>("idle");
  const [walkingEnabled, setWalkingEnabled] = useState<boolean>(true);
  const [petSkin, setPetSkin] = useState<PetSkinId>("vnz-auto");
  const [assetVersion, setAssetVersion] = useState<number>(1);

  const clickTimerRef = useRef<number | null>(null);
  const localBubbleTimerRef = useRef<number | null>(null);
  const bubbleRef = useRef<string>("");

  const setBubbleSynced = (text: string) => {
    bubbleRef.current = text;
    setBubble(text);
  };

  const showTempBubble = (text: string, ms = 2200) => {
    setBubbleSynced(text);
    if (localBubbleTimerRef.current) window.clearTimeout(localBubbleTimerRef.current);
    localBubbleTimerRef.current = window.setTimeout(() => {
      if (bubbleRef.current === text) {
        setBubbleSynced("");
      }
    }, ms);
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
    nullFrame: number;
    nullFrameTimerMs: number;
    skin: PetSkinId;
    serverOverride: AnimState;
    serverStateChangedAt: number;
    walking: boolean;
    activity: PetActivity;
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
    studyTimer: StudyTimerState;
    lastInputShapeKey: string;
    // Vida espontânea andando
    spontaneous: SpontaneousAction | null;
    lastSpontaneousKind: SpontaneousKind | null;
    nextSpontaneousAt: number;
    // Conversas espontâneas
    nextChatAt: number;
    lastChatLine: string;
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
    nullFrame: 0,
    nullFrameTimerMs: 0,
    skin: "vnz-auto",
    serverOverride: "idle",
    serverStateChangedAt: performance.now(),
    walking: true,
    activity: "walk",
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
    studyTimer: { running: false, startedAt: null, accumulatedMs: 0 },
    lastInputShapeKey: "",
    spontaneous: null,
    lastSpontaneousKind: null,
    nextSpontaneousAt: performance.now() + randRange(18000, 30000),
    nextChatAt: performance.now() + randRange(36000, 56000),
    lastChatLine: "",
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

  const applyActivity = (next: PetActivity, opts?: { announce?: boolean; syncServer?: boolean }) => {
    const s = stateRef.current;
    const changed = s.activity !== next;
    s.activity = next;
    s.attentionUntil = 0;
    s.dropWaitUntil = 0;
    s.dizzyUntil = 0;
    s.recoverUntil = 0;
    s.pendingDizzyMs = 0;
    s.spontaneous = null;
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
        showTempBubble(ACTIVITY_BUBBLES[next], 2200);
      }
    }

    if (opts?.syncServer) {
      void apiFetch("/api/pet/activity", {
        method: "POST",
        body: JSON.stringify({ activity: next })
      }).catch(() => {});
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
    stateRef.current.skin = petSkin;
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
      config: { petWalking?: boolean; petSkin?: PetSkinId; petActivity?: PetActivity };
      pet?: { state: AnimState; bubble?: string };
      studyTimer?: StudyTimerState;
    }>("/api/health")
      .then((h) => {
        if (typeof h.config?.petWalking === "boolean") setWalkingEnabled(h.config.petWalking);
        if (h.config?.petSkin) setPetSkin(h.config.petSkin);
        if (h.studyTimer) {
          stateRef.current.studyTimer = h.studyTimer;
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

    const unsubDisplays = window.nullDot?.onDisplaysChanged((displays) => {
      stateRef.current.displays = displays;
    });

    const unsubWs = connectWs((evt) => {
      if (evt.type === "pet:state") {
        const p = evt.payload as { state: AnimState; bubble?: string };
        setServerState(p.state);
        if (p.bubble) {
          setBubbleSynced(p.bubble);
        } else if (p.state === "idle") {
          setBubbleSynced("");
        }
      } else if (evt.type === "pet:study") {
        const p = evt.payload as StudyTimerState;
        if (p && typeof p.running === "boolean") {
          stateRef.current.studyTimer = p;
        }
      } else if (evt.type === "pet:activity") {
        const p = evt.payload as { activity?: unknown };
        if (isValidActivity(p.activity)) {
          applyActivity(p.activity, { announce: true });
        }
      } else if (evt.type === "pet:config") {
        const p = evt.payload as { petWalking?: boolean; petSkin?: PetSkinId; petActivity?: PetActivity };
        if (typeof p.petWalking === "boolean") setWalkingEnabled(p.petWalking);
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
                  : "Skin Null Signal!"
          );
        }
      } else if (evt.type === "pet:assets-synced") {
        setAssetVersion(Date.now());
        showTempBubble("Atlas atualizado!");
      }
    });

    const unsubCursor = window.nullDot?.onCursorScreenPoint((pt) => {
      const s = stateRef.current;
      const movedAt =
        typeof pt.movedAt === "number" && pt.movedAt > 0
          ? pt.movedAt
          : pt.x !== s.cursorScreen.x || pt.y !== s.cursorScreen.y
            ? Date.now()
            : s.cursorScreen.movedAt;
      s.cursorScreen = { x: pt.x, y: pt.y, active: true, movedAt };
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
      showTempBubble(line, 2200);
    });

    const unsubCmd = window.nullDot?.onPetCommand((rawCmd) => {
      const cmd = rawCmd as { type: string; activity?: PetActivity; totalMs?: number };
      const s = stateRef.current;
      if (cmd.type === "study-stopped") {
        const totalSec = Math.floor((cmd.totalMs ?? 0) / 1000);
        applyActivity("walk", { announce: false, syncServer: false });
        triggerSquash(1.16, 0.84);
        spawnDust(6, 0, "rgba(34, 211, 238, 0.75)");
        showTempBubble(`Mandou bem! ${formatStudySummary(totalSec)} de foco! 🔥`, 4500);
      } else if (cmd.type === "set-activity" && isValidActivity(cmd.activity)) {
        // Tray/Menu já persistem config e fazem broadcast pet:activity no backend
        applyActivity(cmd.activity, { announce: true, syncServer: false });
      } else if (cmd.type === "toggle-seat" || cmd.type === "toggle-walk") {
        applyActivity(s.activity === "walk" ? "pc" : "walk", { announce: true, syncServer: true });
      } else if (cmd.type === "return-bar") {
        applyActivity("walk", { announce: true, syncServer: true });
        s.returningToBar = true;
      }
    });

    return () => {
      if (stateRef.current.mouseSteal?.carryActiveInMain) {
        window.nullDot?.mouseCarry?.({ action: "stop" });
      }
      unsubDisplays?.();
      unsubWs();
      unsubCursor?.();
      unsubMouseEscaped?.();
      unsubCmd?.();
      if (clickTimerRef.current) window.clearTimeout(clickTimerRef.current);
      if (localBubbleTimerRef.current) window.clearTimeout(localBubbleTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const q = `?v=${assetVersion}`;
    const imgs = {
      digitalMov: new Image(),
      casualMov: new Image(),
      nullSheet: new Image()
    };
    imgs.digitalMov.src = `${MOV_OUTFIT_META.digital.url}${q}`;
    imgs.casualMov.src = `${MOV_OUTFIT_META.casual.url}${q}`;
    imgs.nullSheet.src = `./assets/null-signal-spritesheet.webp`;

    let rafId = 0;
    let last = performance.now();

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

        // Vetor do cursor em relação ao rosto do personagem (para o olhar 81-quadros 9x9 + roubar mouse!)
        const faceScreenX = s.winX + CENTER_X + (s.activity === "study" ? -22 : 0);
        const faceScreenY = s.winY + FLOOR_Y - 54;
        const curDx = s.cursorScreen.x - faceScreenX;
        const curDy = s.cursorScreen.y - faceScreenY;
        const curDist = Math.hypot(curDx, curDy);
        const nowWall = Date.now();
        const cursorIdleMs = s.cursorScreen.active ? Math.max(0, nowWall - s.cursorScreen.movedAt) : 0;
        const cursorMovedRecently = s.cursorScreen.active && cursorIdleMs < 450;
        const cursorNearPet =
          s.cursorScreen.active && Math.abs(curDx) <= 145 && curDy >= -135 && curDy <= 65;

        // Desperta atenção por proximidade global quando o usuário move o mouse perto
        if (
          !s.dragging &&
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
            // Mantém a atenção viva enquanto o mouse estiver por perto
            s.attentionUntil = Math.max(s.attentionUntil, now + 1500);
          }
        }

        let highMode:
          | "dragging"
          | "server"
          | "mouse-steal"
          | "petting"
          | "dizzy"
          | "recover"
          | "pc"
          | "devotional"
          | "prayer"
          | "bed"
          | "study"
          | "attention"
          | "spontaneous"
          | "drop-pause"
          | "falling"
          | "walking"
          | "idle" = "idle";

        if (s.dragging) highMode = "dragging";
        else if (s.serverOverride !== "idle") highMode = "server";
        else if (s.mouseSteal !== null) highMode = "mouse-steal";
        else if (now < s.pettingUntil) highMode = "petting";
        else if (now < s.dizzyUntil) highMode = "dizzy";
        else if (now < s.recoverUntil) highMode = "recover";
        else if (s.activity !== "walk") highMode = s.activity;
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
          cursorNearPet &&
          cursorIdleMs >= 850 &&
          now >= s.mouseStealCooldownUntil
        ) {
          // Se veio andando e esbarrou num mouse já parado, nota mais rápido!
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

        // Conversas espontâneas simpáticas com o vnzinxz (a cada 40-70s sem exagerar)
        if (
          now >= s.nextChatAt &&
          !bubbleRef.current &&
          highMode !== "dragging" &&
          highMode !== "server" &&
          highMode !== "mouse-steal" &&
          highMode !== "dizzy" &&
          highMode !== "falling"
        ) {
          const pool = CHAT_LINES[s.activity] ?? CHAT_LINES.walk;
          const candidates = pool.filter((line) => line !== s.lastChatLine);
          const picked = candidates[Math.floor(Math.random() * candidates.length)] ?? pool[0];
          s.lastChatLine = picked;
          showTempBubble(picked, 3600);
          s.nextChatAt = now + randRange(40000, 70000);
        }

        // Resolve roupa ativa (Automático: Digital no PC/trabalhando; Casual andando/devocional/oração/cama)
        const isWorkingMode =
          s.activity === "pc" ||
          (highMode === "server" &&
            (s.serverOverride === "running" || s.serverOverride === "review" || s.serverOverride === "waiting"));
        const resolvedOutfit: OutfitKind =
          s.skin === "vnz-digital"
            ? "digital"
            : s.skin === "vnz-casual"
              ? "casual"
              : isWorkingMode
                ? "digital"
                : "casual";

        if (s.skin !== "null-signal" && resolvedOutfit !== s.lastResolvedOutfit) {
          s.lastResolvedOutfit = resolvedOutfit;
          spawnOutfitSpark(resolvedOutfit);
          triggerSquash(1.11, 0.9);
        }

        // Atualiza as molas criticamente amortecidas de olhar (cabeça + tronco separados)
        if ((highMode === "attention" || highMode === "drop-pause") && s.cursorScreen.active) {
          const strength = easeSmoothstep(clamp((curDist - 12) / 140, 0, 1));
          s.gaze.targetX = (curDx / Math.max(curDist, 1)) * strength;
          s.gaze.targetY = (curDy / Math.max(curDist, 1)) * strength;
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

        // Quais cenários desenhar nesta frame
        const showPcScene =
          highMode === "pc" ||
          (highMode === "petting" && s.activity === "pc") ||
          (highMode === "dizzy" && s.activity === "pc") ||
          (highMode === "recover" && s.activity === "pc") ||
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
        } else if (highMode === "mouse-steal" && s.mouseSteal) {
          const ms = s.mouseSteal;
          const phaseElapsed = (now - ms.phaseStartedAt) / 1000;

          // Antes do carry (notice/approach/grab), qualquer movimento real do usuário faz escapar na hora!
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
              // Recalcula direção de fuga com mais espaço livre a partir do ponto de captura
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
            // Pose de mão estendida agarrando o mouse no ar -> recolhendo para arrancar correndo
            // (em MOV_POSE.wave o braço erguido aponta para a esquerda no sprite original, então espelhamos para alinhar ao lado do bote!)
            const inWaveGrab = u >= 0.25 && u < 0.72;
            frameIndex = u < 0.25 ? MOV_POSE.anticipation : inWaveGrab ? MOV_POSE.wave : MOV_POSE.smirk;
            flip = inWaveGrab ? ms.carryDir === 1 : ms.carryDir === -1;
            targetScaleY = u < 0.65 ? 1.06 : 0.96;
            targetScaleX = u < 0.65 ? 0.95 : 1.05;
            targetTilt = ms.carryDir * (u < 0.55 ? 0.08 : 0.04);

            // Já começa a puxar o cursor real do SO em direção à mãozinha enquanto agarra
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
            // Corre pela barra levando o cursor grudado embaixo do braço via ydotool (solta no ato se o usuário mexer!)
            s.dir = ms.carryDir;
            const targetVx = ms.carryDir * CARRY_RUN_SPEED;
            s.walkVx += (targetVx - s.walkVx) * Math.min(1, dtSec * 12);
            const prevWinX = s.winX;
            const nextWinX = clamp(s.winX + s.walkVx * dtSec, walkMinX + 12, walkMaxX - 12);
            const actualDx = nextWinX - prevWinX;
            s.winX = nextWinX;
            s.walkDist += Math.abs(actualDx);
            ms.carryDist += Math.abs(actualDx);

            // Acompanha desnível entre monitores
            const nextDisp = findDisplayForWalkX(s.displays, s.winX + WIN_W / 2, s.winY + WIN_H / 2);
            const nextGroundY = nextDisp.y + nextDisp.height - WIN_H;
            if (Math.abs(s.winY - nextGroundY) > 0.5) {
              s.winY += (nextGroundY - s.winY) * Math.min(1, dtSec * 10);
            } else {
              s.winY = nextGroundY;
            }

            // Mantém o ponteiro real alinhado ao mouse debaixo do braço enquanto corre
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
            // Fase "done": devolveu sozinho rindo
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
          flip = true; // Espelha o braço erguido para o lado direito, segurando a haste da plaquinha!
          shadowRadiusScale = 1.15;
          if (s.studyTimer.running) {
            const cycle = timeSec % 9.2;
            if (cycle < 6.8) {
              frameIndex = MOV_POSE.wave;
            } else if (cycle < 8.1) {
              frameIndex = MOV_POSE.greeting;
            } else {
              frameIndex = MOV_POSE.waveHigh;
            }
            targetScaleY = 1 + Math.sin(timeSec * 2.4) * 0.008;
            headX = Math.sin(timeSec * 1.6) * 0.9;
            headY = Math.sin(timeSec * 2.1) * 0.6;
          } else {
            frameIndex = MOV_POSE.wave;
            targetScaleY = 1 + Math.sin(timeSec * 1.5) * 0.004;
            headY = 0.8;
          }
        } else if (highMode === "pc") {
          s.walkVx = 0;
          localYShift = PC_SEAT_OFFSET_Y;
          shadowRadiusScale = 1.35;
          const cycle = timeSec % 8.4;
          if (cycle < 6.4) {
            frameIndex = sampleTrackFrame(MOV_TRACKS.working, timeSec);
            headX = Math.sin(timeSec * 7.5) * 1.6;
            headY = Math.sin(timeSec * 6.0) * 1.7;
            targetScaleY = 1 + Math.sin(timeSec * 12) * 0.007;
          } else {
            frameIndex = sampleTrackFrame(MOV_TRACKS.review, cycle - 6.4);
            headX = Math.sin(timeSec * 2.2) * 1.6;
            headY = Math.sin(timeSec * 1.8) * 0.7;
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
          // Cabeça centrada no travesseiro (floorY - 69..37), queixo na dobra do cobertor (floorY - 38)
          targetTilt = -0.03 + Math.sin(timeSec * 0.85) * 0.014;
          targetScaleY = 1 + Math.sin(timeSec * 1.65) * 0.008;
          targetScaleX = 1 - Math.sin(timeSec * 1.65) * 0.004;
          headY = Math.sin(timeSec * 1.65) * 0.65;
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
          const yaw = clamp(0.76 * g.headX.value + 0.24 * g.torsoX.value, -1, 1);
          const pitch = clamp(0.76 * g.headY.value + 0.24 * g.torsoY.value, -1, 1);
          const resting = Math.abs(yaw) + Math.abs(pitch) + Math.abs(g.targetX) + Math.abs(g.targetY) < 0.035;
          const column = Math.round(Math.abs(yaw) * 8);
          const row = Math.round((pitch + 1) * 4);

          localXShift = 2.4 * g.torsoX.value;
          frameIndex = resting ? sampleTrackFrame(MOV_TRACKS.idle, timeSec) : MOV_ATLAS.look + row * 9 + column;
          flip = yaw < 0 && column > 0;
          targetTilt = 0.022 * g.torsoX.value;
          targetScaleY = 1 + 0.008 * Math.sin(timeSec * 2.5);
          headX = 5.5 * (g.headX.value - g.torsoX.value) + 1.4 * yaw;
          headY = 2.8 * (g.headY.value - g.torsoY.value) + 1.3 * pitch;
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
            // Corridinha animada entre todas as telas (145 px/s + poeirinha extra!)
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

            // Interpolação suave do eixo Y ao cruzar entre monitores de alturas diferentes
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
          // Caminhada fluida multi-monitor usando bounds combinados de TODAS as telas!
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

          // Interpola suavemente s.winY até o targetGroundY do monitor atual ao cruzar entre telas
          const nextDisp = findDisplayForWalkX(s.displays, s.winX + WIN_W / 2, s.winY + WIN_H / 2);
          const targetGroundY = nextDisp.y + nextDisp.height - WIN_H;
          if (Math.abs(s.winY - targetGroundY) > 0.5) {
            s.winY += (targetGroundY - s.winY) * Math.min(1, dtSec * 10);
            if (Math.abs(s.winY - targetGroundY) <= 0.6) s.winY = targetGroundY;
          } else {
            s.winY = targetGroundY;
          }

          // Sorteia mini-ação espontânea a cada 18..32s sem travar
          if (now >= s.nextSpontaneousAt && distEdge > 90) {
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
              const greets = ["Opa, tudo certo?", "Tô por aqui! 👋", "Bora que bora!"];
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
          s.walkVx = 0;
          frameIndex = sampleTrackFrame(MOV_TRACKS.idle, timeSec);
          targetScaleY = 1 + Math.sin(timeSec * 2.7) * 0.008;
          headX = Math.sin(timeSec * 1.8) * 1.4;
          headY = Math.sin(timeSec * 1.4) * 0.7;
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

        // Atualiza coraçõezinhos flutuando (carinho na cabeça)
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

        // Sincroniza a máscara X11 ShapeInput apenas quando muda (deixa cantos vazios 100% click-through!)
        const hasBubbleNow = Boolean(bubbleRef.current);
        const shapeKey = `${s.dragging ? "D" : "N"}:${s.activity}:${hasBubbleNow ? "B" : "0"}`;
        if (shapeKey !== s.lastInputShapeKey) {
          s.lastInputShapeKey = shapeKey;
          window.nullDot?.setInputShape?.(computeInputRects(s.activity, hasBubbleNow, s.dragging));
        }

        // RENDERIZAÇÃO 60FPS (suporte HiDPI mantendo espaço lógico 148x148)
        if (canvas) {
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

            // 2) Camadas de fundo dos cenários (cadeira, cama-fundo, aura/oração)
            if (showPcScene) {
              drawDeskBack(ctx, CENTER_X, FLOOR_Y, resolvedOutfit);
            } else if (showBedScene) {
              drawBedBack(ctx, CENTER_X, FLOOR_Y);
            } else if (showPrayerScene) {
              drawPrayerScene(ctx, CENTER_X, FLOOR_Y, timeSec);
            }

            // 3) Partículas nos pés / troca de roupa
            for (const p of s.particles) {
              const alpha = Math.max(0, 1 - p.life / p.maxLife);
              ctx.save();
              ctx.globalAlpha = alpha;
              ctx.fillStyle = p.color;
              ctx.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
              ctx.restore();
            }

            // 4) Personagem (Null Signal ou Atlas Mini-vnz1nxz 257-quadros sem costuras!)
            if (s.skin === "null-signal") {
              const sheet = imgs.nullSheet;
              if (sheet.complete && sheet.naturalWidth > 0) {
                let row = 0;
                let col = 0;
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
                } else if ((highMode === "attention" || highMode === "drop-pause") && s.cursorScreen.active && curDist > 28) {
                  const deg = ((Math.atan2(curDx, -curDy) * 180) / Math.PI + 360) % 360;
                  const idx = Math.round(deg / 22.5) % 16;
                  row = idx < 8 ? 9 : 10;
                  col = idx % 8;
                } else {
                  const animKey: AnimState =
                    highMode === "pc"
                      ? "running"
                      : highMode === "devotional"
                        ? "review"
                        : highMode === "walking" ||
                            (highMode === "spontaneous" && s.spontaneous?.kind === "sprint") ||
                            (highMode === "mouse-steal" &&
                              (s.mouseSteal?.phase === "approach" || s.mouseSteal?.phase === "carry"))
                          ? s.dir === 1
                            ? "running-right"
                            : "running-left"
                          : highMode === "falling" ||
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
              const movImg = resolvedOutfit === "digital" ? imgs.digitalMov : imgs.casualMov;
              const outfitMeta = MOV_OUTFIT_META[resolvedOutfit];

              if (movImg.complete && movImg.naturalWidth > 0) {
                const sx = (frameIndex % MOV_CELL.columns) * MOV_CELL.width;
                const sy = Math.floor(frameIndex / MOV_CELL.columns) * MOV_CELL.height;

                ctx.save();
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = "high";

                if (s.dragging) {
                  // Pivô no topo da cabeça com folga garantida para 0 recorte mesmo em inclinação máxima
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

                // Olhos em espiral girando dentro das órbitas exatas quando fica tonto
                if (paintDizzyEyes && frameIndex === MOV_POSE.idle) {
                  paintMovDizzyEyes(ctx, outfitMeta.eyes, timeSec, useBands ? offsetX : 0, useBands ? effHeadY : 0);
                }

                ctx.restore();

                // 5) Camadas frontais dos cenários (escrivaninha+notebook, Bíblia devocional, cobertor+Zzz, plaquinha estudo)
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
                }

                // 6) Efeitos sobre a cabeça (gotas de suor ao chacoalhar + estrelinhas de tontura)
                if (sweatIntensity > 0.05) {
                  drawSweatDrops(ctx, CENTER_X, FLOOR_Y - 76, timeSec, sweatIntensity);
                }
                if (paintDizzyEyes) {
                  drawDizzyOrbitStars(ctx, CENTER_X, FLOOR_Y - 84, timeSec, dizzyIntensity, outfitMeta.accentColor);
                }
              }
            }

            // Se Null Signal estiver em modo fixo, desenha também os props frontais + efeitos!
            if (s.skin === "null-signal") {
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
              }
              if (sweatIntensity > 0.05) {
                drawSweatDrops(ctx, CENTER_X, FLOOR_Y - 76, timeSec, sweatIntensity);
              }
            }

            // 6.5) Animação do mouse roubado na mão / debaixo do braço (tanto Mini-vnz1nxz quanto Null Signal)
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

            // 7) Coraçõezinhos flutuando do carinho na cabeça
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
    return () => cancelAnimationFrame(rafId);
  }, [assetVersion]);

  const triggerAttention = (screenX: number, screenY: number, userMoved = false) => {
    const s = stateRef.current;
    const now = performance.now();
    // Durante o carry sintético (ydotool), não contamina movedAt com eventos DOM do próprio ponteiro arrastado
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
      s.serverOverride !== "idle" ||
      s.mouseSteal ||
      s.activity === "bed" ||
      s.activity === "prayer" ||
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
          showTempBubble("Hehe, valeu!", 2200);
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
    if (s.mouseSteal?.carryActiveInMain) {
      window.nullDot?.mouseCarry?.({ action: "stop" });
    }
    s.mouseSteal = null;
    s.mouseHoverAboveMs = 0;
    s.pettingUntil = 0;
    s.cursorScreen = { x: e.screenX, y: e.screenY, active: true, movedAt: Date.now() };
    window.nullDot?.anchorCursor(e.screenX, e.screenY);
    triggerSquash(0.93, 1.08);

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
      showTempBubble("Opa!", 1200);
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

    // Reações graduais ao balançar/chacoalhar
    if (s.shakeEnergy >= 44 && s.dragSpeechTier < 2) {
      s.dragSpeechTier = 2;
      showTempBubble("Eitaa!! Paraa!", 1700);
    } else if (s.shakeEnergy >= 18 && s.dragSpeechTier < 1) {
      s.dragSpeechTier = 1;
      showTempBubble("Ei, devagar!", 1500);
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
      const wasShakenHard = s.peakShake >= 38;
      const highDrop = groundY - s.winY > 65;
      const dizzyMs = Math.round(2500 + Math.min(2500, s.peakShake * 28));

      if (s.activity === "walk") {
        if (Math.abs(s.winY - groundY) > 10) {
          s.dropWaitUntil = now + (wasShakenHard ? DROP_PAUSE_SHAKEN_MS : DROP_PAUSE_NORMAL_MS);
          s.returningToBar = true;
          s.fallVy = 80;
          s.pendingDizzyMs = s.peakShake >= 18 || highDrop ? dizzyMs : 0;
          showTempBubble("Whoa!", 1500);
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
            showTempBubble("Tô vendo estrelinhas...", Math.min(2800, dizzyMs));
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
          showTempBubble("Tô vendo estrelinhas...", Math.min(2800, dizzyMs));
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
            // No Modo Estudo, 1 clique pausa/continua o cronômetro sem sair do foco!
            void apiFetch<{ studyTimer: StudyTimerState }>("/api/pet/study", {
              method: "POST",
              body: JSON.stringify({ action: "toggle" })
            })
              .then((res) => {
                cur.studyTimer = res.studyTimer;
                triggerSquash(1.09, 0.91);
                const clock = formatStudyClock(getStudyElapsedSec(res.studyTimer));
                showTempBubble(res.studyTimer.running ? `Foco retomado! (${clock})` : `Pausado em ${clock}`, 2000);
              })
              .catch(() => {});
            return;
          }
          // 1 clique alterna rápido: qualquer modo fixo -> walk; walk -> trava em pc onde clicou!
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
      {bubble && (
        <button
          type="button"
          title="Clique para abrir o chat"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            window.nullDot?.openPanel();
          }}
          className="pointer-events-auto absolute top-1 left-1/2 z-10 w-max max-w-[140px] -translate-x-1/2 cursor-pointer rounded-lg border border-cyan-400/65 bg-[#0c0e14]/95 px-2 py-1 text-center font-crt text-[10px] leading-tight whitespace-normal break-words text-zinc-100 shadow-lg transition-colors hover:border-cyan-300 hover:bg-[#141826]"
        >
          <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-cyan-400 align-middle" />
          {bubble}
        </button>
      )}
      <canvas
        ref={canvasRef}
        className={`${petSkin === "null-signal" ? "pixel-canvas " : ""}block h-full w-full cursor-grab active:cursor-grabbing`}
      />
    </div>
  );
}
