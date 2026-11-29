// Motores puros de física, escalada de tela, rotina viva, falas contextuais e perguntas interativas.
// 100% livre de DOM/Electron/React para fácil teste e consumo direto pelo PetOverlay.

import type {
  ClimbVisualPhase,
  OutfitKind,
  PetActivity,
  PetManualRoutineTrigger
} from "./miniVnzData";

// ============================================================================
// CONSTANTES E GEOMETRIA MULTI-MONITOR (148x148)
// ============================================================================

export const PET_WIN_W = 148;
export const PET_WIN_H = 148;
export const PET_CENTER_X = 74;
export const PET_FLOOR_Y = 138;

export interface DisplayBounds {
  id?: number;
  x: number;
  y: number;
  width: number;
  height: number;
  primary?: boolean;
}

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

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function randRange(lo: number, hi: number, rng: () => number = Math.random): number {
  return lo + rng() * (hi - lo);
}

function pickRandom<T>(items: readonly T[], exclude?: T, rng: () => number = Math.random): T {
  if (items.length <= 1) return items[0];
  const filtered = exclude !== undefined ? items.filter((it) => it !== exclude) : items;
  const pool = filtered.length > 0 ? filtered : items;
  return pool[Math.floor(rng() * pool.length)] ?? items[0];
}

export function findDisplayForPoint(displays: readonly DisplayBounds[], cx: number, cy: number): DisplayBounds {
  for (const d of displays) {
    if (cx >= d.x && cx <= d.x + d.width && cy >= d.y && cy <= d.y + d.height) {
      return d;
    }
  }
  let best: DisplayBounds | null = null;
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

export function findDisplayForWalkX(displays: readonly DisplayBounds[], cx: number, cy: number): DisplayBounds {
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

export function getCombinedBounds(displays: readonly DisplayBounds[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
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

export function winToFeet(
  winX: number,
  winY: number,
  centerX = PET_CENTER_X,
  floorY = PET_FLOOR_Y
): { feetX: number; feetY: number } {
  return { feetX: winX + centerX, feetY: winY + floorY };
}

export function feetToWin(
  feetX: number,
  feetY: number,
  centerX = PET_CENTER_X,
  floorY = PET_FLOOR_Y
): { winX: number; winY: number } {
  return { winX: feetX - centerX, winY: feetY - floorY };
}

export function getGroundWinY(
  displays: readonly DisplayBounds[],
  winX: number,
  winY: number,
  winW = PET_WIN_W,
  winH = PET_WIN_H
): number {
  const disp = findDisplayForWalkX(displays, winX + winW / 2, winY + winH / 2);
  return disp.y + disp.height - winH;
}

// ============================================================================
// 1. FÍSICA DE ARREMESSO COM INÉRCIA, QUIQUE E POUSO EM PLATAFORMAS
// ============================================================================

export interface ThrowPhysicsState {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  bounces: number;
  elapsedSec: number;
  airTimeSec: number;
  peakSpeed: number;
  landedOn: "none" | "ground" | "platform";
  landedPlatform: ScreenPlatform | null;
}

export interface ThrowStepOptions {
  displays: readonly DisplayBounds[];
  platforms?: readonly ScreenPlatform[];
  gravity?: number;
  airDrag?: number;
  wallRestitution?: number;
  ceilingRestitution?: number;
  floorRestitution?: number;
  minBounceVy?: number;
  allowPlatformLanding?: boolean;
  winW?: number;
  winH?: number;
  centerX?: number;
  floorY?: number;
}

export interface ThrowEvent {
  type: "bounce-left" | "bounce-right" | "bounce-top" | "bounce-floor" | "land-ground" | "land-platform";
  impactSpeed: number;
  squashX: number;
  squashY: number;
  dustCount: number;
  dustVx: number;
  platform?: ScreenPlatform;
}

export interface ThrowStepResult {
  state: ThrowPhysicsState;
  events: ThrowEvent[];
  done: boolean;
  tilt: number;
  scaleX: number;
  scaleY: number;
}

/**
 * Decide se ao soltar o arrasto o personagem deve entrar em modo arremesso com inércia.
 */
export function shouldStartThrow(dragVx: number, dragVy: number, liftAboveGround = 0): boolean {
  const speed = Math.hypot(dragVx, dragVy);
  return speed >= 230 || dragVy <= -190 || (Math.abs(dragVx) >= 165 && liftAboveGround > 12);
}

export function createThrowPhysics(winX: number, winY: number, vx: number, vy: number): ThrowPhysicsState {
  const safeVx = clamp(vx, -1550, 1550);
  const safeVy = clamp(vy, -1400, 1400);
  return {
    active: true,
    x: winX,
    y: winY,
    vx: safeVx,
    vy: safeVy,
    bounces: 0,
    elapsedSec: 0,
    airTimeSec: 0,
    peakSpeed: Math.hypot(safeVx, safeVy),
    landedOn: "none",
    landedPlatform: null
  };
}

function isStandablePlatform(p: ScreenPlatform): boolean {
  return (p.kind === "word" || p.kind === "text-line" || p.kind === "window-top") && p.w >= 26 && p.confidence >= 0.3;
}

export function stepThrowPhysics(
  prevState: ThrowPhysicsState,
  rawDtSec: number,
  opts: ThrowStepOptions
): ThrowStepResult {
  if (!prevState.active) {
    return {
      state: prevState,
      events: [],
      done: true,
      tilt: 0,
      scaleX: 1,
      scaleY: 1
    };
  }

  const dtSec = clamp(rawDtSec, 0.001, 0.05);
  const winW = opts.winW ?? PET_WIN_W;
  const winH = opts.winH ?? PET_WIN_H;
  const centerX = opts.centerX ?? PET_CENTER_X;
  const floorY = opts.floorY ?? PET_FLOOR_Y;
  const gravity = opts.gravity ?? 1460;
  const airDrag = opts.airDrag ?? 0.992;
  const wallRest = opts.wallRestitution ?? 0.62;
  const ceilRest = opts.ceilingRestitution ?? 0.54;
  const floorRest = opts.floorRestitution ?? 0.34;
  const minBounceVy = opts.minBounceVy ?? 210;
  const allowPlatforms = opts.allowPlatformLanding !== false;

  const events: ThrowEvent[] = [];
  const next: ThrowPhysicsState = { ...prevState };
  next.elapsedSec += dtSec;
  next.airTimeSec += dtSec;

  const prevY = next.y;
  const dragFactor = Math.pow(airDrag, dtSec * 60);
  next.vx *= dragFactor;
  next.vy = Math.min(1450, next.vy + gravity * dtSec);

  next.x += next.vx * dtSec;
  next.y += next.vy * dtSec;

  const speedNow = Math.hypot(next.vx, next.vy);
  if (speedNow > next.peakSpeed) next.peakSpeed = speedNow;

  const bounds = getCombinedBounds(opts.displays);
  const minX = bounds.minX + 4;
  const maxX = Math.max(minX + 4, bounds.maxX - winW - 4);
  const disp = findDisplayForWalkX(opts.displays, next.x + winW / 2, next.y + winH / 2);
  const minY = disp.y;
  const groundY = disp.y + disp.height - winH;

  // 1) Quique nas paredes laterais
  if (next.x < minX) {
    const impact = Math.abs(next.vx);
    next.x = minX;
    next.vx = Math.abs(next.vx) * wallRest;
    next.bounces += 1;
    events.push({
      type: "bounce-left",
      impactSpeed: impact,
      squashX: 0.78,
      squashY: 1.24,
      dustCount: 5,
      dustVx: 45
    });
  } else if (next.x > maxX) {
    const impact = Math.abs(next.vx);
    next.x = maxX;
    next.vx = -Math.abs(next.vx) * wallRest;
    next.bounces += 1;
    events.push({
      type: "bounce-right",
      impactSpeed: impact,
      squashX: 0.78,
      squashY: 1.24,
      dustCount: 5,
      dustVx: -45
    });
  }

  // 2) Quique no teto do monitor
  if (next.y < minY) {
    const impact = Math.abs(next.vy);
    next.y = minY;
    next.vy = Math.abs(next.vy) * ceilRest;
    next.vx *= 0.88;
    next.bounces += 1;
    events.push({
      type: "bounce-top",
      impactSpeed: impact,
      squashX: 1.24,
      squashY: 0.78,
      dustCount: 4,
      dustVx: 0
    });
  }

  // 3) Pouso em cima de plataforma de palavra/linha/janela ao cair para baixo
  if (allowPlatforms && next.vy > 0 && next.elapsedSec > 0.08 && opts.platforms && opts.platforms.length > 0) {
    const prevFeetY = prevY + floorY;
    const nextFeetX = next.x + centerX;
    const nextFeetY = next.y + floorY;
    const groundFeetY = groundY + floorY;

    let bestPlat: ScreenPlatform | null = null;
    for (const p of opts.platforms) {
      if (!isStandablePlatform(p)) continue;
      if (p.y < disp.y + floorY + 4 || p.y > groundFeetY - 26) continue;
      if (nextFeetX < p.x - 10 || nextFeetX > p.x + p.w + 10) continue;
      if (prevFeetY <= p.y + 12 && nextFeetY >= p.y - 3) {
        if (!bestPlat || p.y < bestPlat.y) {
          bestPlat = p;
        }
      }
    }

    if (bestPlat) {
      const impact = Math.hypot(next.vx, next.vy);
      next.x = clamp(next.x, bestPlat.x - centerX + 4, bestPlat.x + bestPlat.w - centerX - 4);
      next.y = bestPlat.y - floorY;
      next.vx = 0;
      next.vy = 0;
      next.active = false;
      next.landedOn = "platform";
      next.landedPlatform = bestPlat;
      events.push({
        type: "land-platform",
        impactSpeed: impact,
        squashX: 1.2,
        squashY: 0.8,
        dustCount: 7,
        dustVx: 0,
        platform: bestPlat
      });
      return {
        state: next,
        events,
        done: true,
        tilt: 0,
        scaleX: 1.2,
        scaleY: 0.8
      };
    }
  }

  // 4) Chão (barra inferior) + quique elástico ou pouso final
  if (next.y >= groundY || next.elapsedSec >= 6.5) {
    const impact = Math.abs(next.vy);
    next.y = groundY;
    if (impact >= minBounceVy && next.bounces < 3 && next.elapsedSec < 5.5) {
      next.vy = -impact * floorRest;
      next.vx *= 0.72;
      next.bounces += 1;
      const intensity = clamp(impact / 900, 0.35, 1);
      events.push({
        type: "bounce-floor",
        impactSpeed: impact,
        squashX: 1 + 0.22 * intensity,
        squashY: 1 - 0.2 * intensity,
        dustCount: Math.round(4 + 4 * intensity),
        dustVx: -Math.sign(next.vx) * 28
      });
    } else {
      next.vx = 0;
      next.vy = 0;
      next.active = false;
      next.landedOn = "ground";
      events.push({
        type: "land-ground",
        impactSpeed: impact,
        squashX: 1.18,
        squashY: 0.82,
        dustCount: 7,
        dustVx: 0
      });
    }
  }

  const stretch = clamp(Math.abs(next.vy) * 0.00011, 0, 0.14);
  const tilt = clamp(next.vx * 0.00048, -0.42, 0.42);
  return {
    state: next,
    events,
    done: !next.active,
    tilt,
    scaleX: 1 - stretch * 0.55,
    scaleY: 1 + stretch
  };
}

// ============================================================================
// 2. MOTOR DE ESCALADA DE TELA (PALAVRAS, LINHAS DE TEXTO E BORDAS DE JANELA)
// ============================================================================

export type ClimbPhase =
  | "inspect"
  | "move-to-base"
  | "climb-up"
  | "walk-word"
  | "ledge-sit"
  | "hop-word"
  | "descend"
  | "done";

export type ClimbAbortReason = "page-changed" | "cursor-near" | "user-click" | "fullscreen" | "manual";

export interface ClimbPlan {
  target: ScreenPlatform;
  sideWall: ScreenPlatform | null;
  steppingStones: ScreenPlatform[];
  hopTargets: ScreenPlatform[];
  climbApproach: "wall" | "word-ladder";
  baseFeetX: number;
  wallSide: -1 | 1;
  /** True quando escalando uma parede lateral pura (estilo Shimeji), pousando na própria borda sem saltar no vazio. */
  wallPerch?: boolean;
}

export interface PickClimbTargetOptions {
  displays: readonly DisplayBounds[];
  currentWinX: number;
  currentWinY: number;
  excludeIds?: readonly string[];
  preferKinds?: readonly ScreenPlatformKind[];
  winW?: number;
  winH?: number;
  centerX?: number;
  floorY?: number;
  rng?: () => number;
}

/**
 * Escolhe o melhor alvo escalável da tela (priorizando palavras/linhas reais)
 * e monta o plano natural: degraus de palavras ou borda lateral + alvos próximos de pulo.
 */
export function pickClimbTarget(
  platforms: readonly ScreenPlatform[],
  opts: PickClimbTargetOptions
): ClimbPlan | null {
  if (!platforms || platforms.length === 0) return null;

  const rng = opts.rng ?? Math.random;
  const centerX = opts.centerX ?? PET_CENTER_X;
  const floorY = opts.floorY ?? PET_FLOOR_Y;
  const winW = opts.winW ?? PET_WIN_W;
  const winH = opts.winH ?? PET_WIN_H;
  const excluded = new Set(opts.excludeIds ?? []);
  const petFeetX = opts.currentWinX + centerX;
  const petFeetY = opts.currentWinY + floorY;

  const combined = getCombinedBounds(opts.displays);
  const clampFeetX = (rawX: number, d: DisplayBounds): number => {
    const low = Math.max(combined.minX + centerX + 4, d.x + 22);
    const high = Math.min(combined.maxX - (winW - centerX) - 4, d.x + d.width - 22);
    return clamp(rawX, low, Math.max(low, high));
  };

  const validStandable: Array<{ p: ScreenPlatform; disp: DisplayBounds; score: number }> = [];

  for (const p of platforms) {
    if (!isStandablePlatform(p)) continue;
    if (excluded.has(p.id)) continue;

    const midX = p.x + p.w / 2;
    const disp = findDisplayForPoint(opts.displays, midX, p.y);
    const minTopY = disp.y + floorY + 8; // garante espaço do corpo + balão inteiro na tela
    const maxTopY = disp.y + disp.height - winH + floorY - 72; // acima da barra para ser escalada real
    if (p.y < minTopY || p.y > maxTopY) continue;
    if (midX < disp.x + 18 || midX > disp.x + disp.width - 18) continue;

    let score = p.confidence * 25;
    if (opts.preferKinds && opts.preferKinds.includes(p.kind)) score += 16;
    if (p.kind === "word") score += 28;
    else if (p.kind === "text-line") score += 24;
    else if (p.kind === "window-top") score += 18;

    if (p.label && p.label.trim().length >= 2) score += 12;
    // Prefere largura confortável (48..360px)
    if (p.w >= 48 && p.w <= 360) score += 8;
    // Prefere faixa vertical cênica (22%..74% da altura do monitor)
    const relY = (p.y - disp.y) / Math.max(1, disp.height);
    if (relY >= 0.22 && relY <= 0.74) score += 12;

    // Penalidade suave por distância horizontal excessiva
    const dx = Math.abs(midX - petFeetX);
    score -= Math.min(26, dx / 42);
    // Pequeno ruído orgânico para não repetir sempre o mesmo alvo
    score += rng() * 14;

    validStandable.push({ p, disp, score });
  }

  // Fallback estilo Shimeji: se não houver palavra/ícone/topo de janela livre no monitor,
  // escala diretamente uma borda lateral real (`window-side`) da janela/tela!
  if (validStandable.length === 0) {
    const pickWallPool = (useExclude: boolean) =>
      platforms.filter((p) => {
        if (p.kind !== "window-side" || p.h < 140) return false;
        if (useExclude && excluded.has(p.id)) return false;
        return true;
      });
    const wallPool = pickWallPool(true).length > 0 ? pickWallPool(true) : pickWallPool(false);
    if (wallPool.length === 0) return null;

    const scoredWalls = wallPool
      .map((w) => {
        const mx = w.x + w.w * 0.5;
        const d = findDisplayForPoint(opts.displays, mx, w.y + w.h * 0.5);
        const dx = Math.abs(mx - petFeetX);
        const score = w.confidence * 25 - Math.min(18, dx / 70) + rng() * 20;
        return { w, disp: d, score };
      })
      .sort((a, b) => b.score - a.score);

    const chosenWall = scoredWalls[0];
    const wall = chosenWall.w;
    const disp = chosenWall.disp;
    const minTopY = disp.y + floorY + 18;
    const maxTopY = disp.y + disp.height - winH + floorY - 96;
    const wallMidX = wall.x + wall.w * 0.5;
    const isLeftWall = wallMidX < disp.x + disp.width * 0.5;
    const wallSide: -1 | 1 = isLeftWall ? -1 : 1;
    const baseFeetX = clampFeetX(isLeftWall ? wall.x + wall.w + 18 : wall.x - 18, disp);
    const perchY = Math.round(
      clamp(wall.y + wall.h * randRange(0.26, 0.56, rng), minTopY, Math.max(minTopY, maxTopY))
    );
    const wallTarget: ScreenPlatform = {
      id: wall.id,
      kind: "window-top",
      x: Math.round(baseFeetX - 24),
      y: perchY,
      w: 48,
      h: 16,
      label: wall.label && wall.label.trim() ? `borda de ${wall.label.trim()}` : "borda da tela",
      appName: wall.appName,
      confidence: wall.confidence
    };

    return {
      target: wallTarget,
      sideWall: wall,
      steppingStones: [],
      hopTargets: [],
      climbApproach: "wall",
      baseFeetX,
      wallSide,
      wallPerch: true
    };
  }

  validStandable.sort((a, b) => b.score - a.score);

  const chosen = validStandable[0];
  const target = chosen.p;
  const disp = chosen.disp;
  const targetMidX = clampFeetX(target.x + target.w / 2, disp);

  // Busca "degraus" (outras palavras/linhas abaixo do alvo) para subir saltando linha por linha!
  const belowCandidates = validStandable
    .map((v) => v.p)
    .filter((p) => {
      if (p.id === target.id) return false;
      const mx = p.x + p.w / 2;
      return p.y > target.y + 62 && p.y < petFeetY - 58 && Math.abs(mx - targetMidX) <= 260;
    })
    .sort((a, b) => b.y - a.y); // de baixo para cima

  const steppingStones: ScreenPlatform[] = [];
  let lastY = petFeetY;
  for (const cand of belowCandidates) {
    if (steppingStones.length >= 2) break;
    if (lastY - cand.y >= 68 && cand.y - target.y >= 62) {
      steppingStones.push(cand);
      lastY = cand.y;
    }
  }

  // Busca borda lateral (`window-side`) próxima caso prefira escalar pela lateral
  const sideWalls = platforms.filter(
    (p) =>
      p.kind === "window-side" &&
      p.h >= 120 &&
      p.y <= target.y + 40 &&
      p.y + p.h >= target.y + 60 &&
      Math.abs(p.x - targetMidX) <= 420
  );
  sideWalls.sort((a, b) => Math.abs(a.x - petFeetX) - Math.abs(b.x - petFeetX));
  const sideWall = sideWalls[0] ?? null;

  // Decide estilo da subida:
  // - word-ladder se há degraus de palavras OU o alvo é palavra/linha alcançável em poucos saltos
  // - wall se há uma borda lateral conveniente ou o alvo é window-top alto sem degraus
  const verticalSpan = Math.max(0, petFeetY - target.y);
  const climbApproach: "wall" | "word-ladder" =
    steppingStones.length > 0 || (target.kind !== "window-top" && verticalSpan <= 360 && !sideWall)
      ? "word-ladder"
      : "wall";

  let baseFeetX = targetMidX;
  let wallSide: -1 | 1 = 1;
  if (climbApproach === "word-ladder") {
    const firstStep = steppingStones[0] ?? target;
    baseFeetX = clampFeetX(firstStep.x + firstStep.w / 2, disp);
    wallSide = targetMidX >= baseFeetX ? 1 : -1;
  } else if (sideWall) {
    const isLeftEdge = sideWall.x <= targetMidX;
    baseFeetX = clampFeetX(isLeftEdge ? sideWall.x - 14 : sideWall.x + sideWall.w + 14, disp);
    wallSide = isLeftEdge ? 1 : -1;
  } else {
    const climbLeftSide = Math.abs(target.x - petFeetX) <= Math.abs(target.x + target.w - petFeetX);
    baseFeetX = clampFeetX(climbLeftSide ? target.x - 10 : target.x + target.w + 10, disp);
    wallSide = climbLeftSide ? 1 : -1;
  }

  // Seleciona até 3 palavras/plataformas próximas para pular depois de sentar!
  const hopTargets = validStandable
    .map((v) => v.p)
    .filter((p) => {
      if (p.id === target.id) return false;
      const mx = p.x + p.w / 2;
      return Math.abs(mx - targetMidX) <= 340 && Math.abs(p.y - target.y) <= 230;
    })
    .sort((a, b) => {
      const da = Math.hypot(a.x + a.w / 2 - targetMidX, a.y - target.y);
      const db = Math.hypot(b.x + b.w / 2 - targetMidX, b.y - target.y);
      return da - db;
    })
    .slice(0, 3);

  return {
    target,
    sideWall,
    steppingStones,
    hopTargets,
    climbApproach,
    baseFeetX,
    wallSide
  };
}

export interface ClimbState {
  phase: ClimbPhase;
  plan: ClimbPlan;
  screenHash: string;
  winX: number;
  winY: number;
  dir: 1 | -1;
  phaseElapsedSec: number;
  phaseDurationSec: number;
  totalElapsedSec: number;
  activePlatform: ScreenPlatform | null;
  visitedIds: string[];
  hopsRemaining: number;
  // Sub-estado de salto/escalada
  waypointIndex: number;
  hopStartX: number;
  hopStartY: number;
  hopEndX: number;
  hopEndY: number;
  hopPeakPx: number;
  hopDurationSec: number;
  hopElapsedSec: number;
  hopPauseSec: number;
  hopNextPlatform: ScreenPlatform | null;
  // Sub-estado de caminhada na palavra
  wordWalkDir: 1 | -1;
  // Sub-estado de descida suave
  descendVx: number;
  descendVy: number;
  // Efeitos
  landFlash: number;
  lastEffortTick: number;
  aborted: boolean;
  abortReason: ClimbAbortReason | null;
}

export interface CreateClimbStateOptions {
  hopsRemaining?: number;
  rng?: () => number;
}

export function createClimbState(
  plan: ClimbPlan,
  currentWinX: number,
  currentWinY: number,
  screenHash: string,
  opts?: CreateClimbStateOptions
): ClimbState {
  const rng = opts?.rng ?? Math.random;
  const targetMidX = plan.target.x + plan.target.w / 2;
  const dir: 1 | -1 = targetMidX >= currentWinX + PET_CENTER_X ? 1 : -1;
  return {
    phase: "inspect",
    plan,
    screenHash,
    winX: currentWinX,
    winY: currentWinY,
    dir,
    phaseElapsedSec: 0,
    phaseDurationSec: randRange(1.05, 1.45, rng),
    totalElapsedSec: 0,
    activePlatform: null,
    visitedIds: [],
    hopsRemaining: opts?.hopsRemaining ?? Math.min(plan.hopTargets.length, rng() < 0.55 ? 2 : 1),
    waypointIndex: 0,
    hopStartX: currentWinX,
    hopStartY: currentWinY,
    hopEndX: currentWinX,
    hopEndY: currentWinY,
    hopPeakPx: 40,
    hopDurationSec: 0.55,
    hopElapsedSec: 0,
    hopPauseSec: 0,
    hopNextPlatform: null,
    wordWalkDir: dir,
    descendVx: 0,
    descendVy: 0,
    landFlash: 0,
    lastEffortTick: -1,
    aborted: false,
    abortReason: null
  };
}

/**
 * Cria um ClimbState já pousado diretamente sobre uma plataforma (ex.: após arremesso!).
 */
export function startClimbOnPlatform(
  platform: ScreenPlatform,
  allPlatforms: readonly ScreenPlatform[],
  currentWinX: number,
  currentWinY: number,
  screenHash: string,
  displays: readonly DisplayBounds[],
  rng: () => number = Math.random
): ClimbState {
  const targetMidX = platform.x + platform.w / 2;
  const hopTargets = allPlatforms
    .filter((p) => {
      if (!isStandablePlatform(p) || p.id === platform.id) return false;
      const disp = findDisplayForPoint(displays, p.x + p.w / 2, p.y);
      if (p.y < disp.y + PET_FLOOR_Y + 8) return false;
      return Math.abs(p.x + p.w / 2 - targetMidX) <= 340 && Math.abs(p.y - platform.y) <= 230;
    })
    .slice(0, 3);

  const plan: ClimbPlan = {
    target: platform,
    sideWall: null,
    steppingStones: [],
    hopTargets,
    climbApproach: "word-ladder",
    baseFeetX: targetMidX,
    wallSide: 1
  };
  const base = createClimbState(plan, currentWinX, currentWinY, screenHash, { rng });
  return {
    ...base,
    phase: platform.w >= 54 ? "walk-word" : "ledge-sit",
    phaseDurationSec: platform.w >= 54 ? randRange(2.4, 3.6, rng) : randRange(4.8, 6.8, rng),
    activePlatform: platform,
    visitedIds: [platform.id],
    landFlash: 1
  };
}

/**
 * Interrompe qualquer escalada de forma segura e graciosa (desce suavemente para a barra).
 */
export function abortClimb(
  state: ClimbState,
  reason: ClimbAbortReason,
  awayDir?: 1 | -1
): ClimbState {
  if (state.phase === "descend" || state.phase === "done") {
    return state;
  }
  const driftDir: 1 | -1 = awayDir ?? (state.plan.wallSide === 1 ? -1 : 1);
  return {
    ...state,
    phase: "descend",
    phaseElapsedSec: 0,
    phaseDurationSec: 3.5,
    descendVx: driftDir * 56,
    descendVy: -135,
    aborted: true,
    abortReason: reason
  };
}

export interface ClimbStepOptions {
  displays: readonly DisplayBounds[];
  platforms?: readonly ScreenPlatform[];
  screenHash?: string;
  winW?: number;
  winH?: number;
  centerX?: number;
  floorY?: number;
  rng?: () => number;
}

export interface ClimbStepEvent {
  type:
    | "phase-changed"
    | "step-dust"
    | "land-word"
    | "hop-takeoff"
    | "climb-effort"
    | "aborted-page-change"
    | "finished";
  phase: ClimbPhase;
  platform?: ScreenPlatform;
  squashX?: number;
  squashY?: number;
}

export interface ClimbStepResult {
  state: ClimbState;
  winX: number;
  winY: number;
  dir: 1 | -1;
  liftPx: number;
  tilt: number;
  gazeTargetX: number;
  gazeTargetY: number;
  visualPhase: ClimbVisualPhase;
  activePlatform: ScreenPlatform | null;
  walkDistDelta: number;
  landFlash: number;
  wallSide: -1 | 1;
  events: ClimbStepEvent[];
  done: boolean;
}

function setupArcJump(
  s: ClimbState,
  destPlatform: ScreenPlatform,
  displays: readonly DisplayBounds[],
  centerX: number,
  floorY: number,
  winW: number
): void {
  const disp = findDisplayForPoint(displays, destPlatform.x + destPlatform.w / 2, destPlatform.y);
  const combined = getCombinedBounds(displays);
  const lowFeet = Math.max(combined.minX + centerX + 4, disp.x + 22);
  const highFeet = Math.min(combined.maxX - (winW - centerX) - 4, disp.x + disp.width - 22);
  const destFeetX = clamp(destPlatform.x + destPlatform.w / 2, lowFeet, Math.max(lowFeet, highFeet));
  const destX = destFeetX - centerX;
  const destY = destPlatform.y - floorY;
  const dist = Math.hypot(destX - s.winX, destY - s.winY);

  s.hopStartX = s.winX;
  s.hopStartY = s.winY;
  s.hopEndX = destX;
  s.hopEndY = destY;
  s.hopPeakPx = clamp(28 + dist * 0.14, 30, 74);
  s.hopDurationSec = clamp(dist / 360, 0.44, 0.78);
  s.hopElapsedSec = 0;
  s.hopPauseSec = 0;
  s.hopNextPlatform = destPlatform;
  if (Math.abs(destX - s.winX) > 3) {
    s.dir = destX >= s.winX ? 1 : -1;
  }
}

export function stepClimbMotion(
  prevState: ClimbState,
  rawDtSec: number,
  opts: ClimbStepOptions
): ClimbStepResult {
  const dtSec = clamp(rawDtSec, 0.001, 0.05);
  const rng = opts.rng ?? Math.random;
  const winW = opts.winW ?? PET_WIN_W;
  const winH = opts.winH ?? PET_WIN_H;
  const centerX = opts.centerX ?? PET_CENTER_X;
  const floorY = opts.floorY ?? PET_FLOOR_Y;

  const events: ClimbStepEvent[] = [];
  let s: ClimbState = { ...prevState, visitedIds: [...prevState.visitedIds] };

  if (s.phase === "done") {
    return {
      state: s,
      winX: s.winX,
      winY: s.winY,
      dir: s.dir,
      liftPx: 0,
      tilt: 0,
      gazeTargetX: 0,
      gazeTargetY: 0,
      visualPhase: "descend",
      activePlatform: null,
      walkDistDelta: 0,
      landFlash: 0,
      wallSide: s.plan.wallSide,
      events,
      done: true
    };
  }

  s.phaseElapsedSec += dtSec;
  s.totalElapsedSec += dtSec;
  s.landFlash = Math.max(0, s.landFlash - dtSec * 3.1);

  // Segurança UX: se o screenHash mudou (usuário rolou ou trocou de aba), desce na hora!
  if (
    opts.screenHash &&
    s.screenHash &&
    opts.screenHash !== s.screenHash &&
    s.phase !== "descend"
  ) {
    s = abortClimb(s, "page-changed");
    events.push({ type: "aborted-page-change", phase: "descend", squashX: 0.92, squashY: 1.1 });
  }

  // Proteção contra escalada eternamente presa (>36s total)
  if (s.totalElapsedSec > 36 && s.phase !== "descend") {
    s = abortClimb(s, "manual");
  }

  const combined = getCombinedBounds(opts.displays);
  const minX = combined.minX + 6;
  const maxX = Math.max(minX + 6, combined.maxX - winW - 6);

  let liftPx = 0;
  let tilt = 0;
  let gazeTargetX = 0;
  let gazeTargetY = 0;
  let walkDistDelta = 0;

  if (s.phase === "inspect") {
    const targetMidX = s.plan.target.x + s.plan.target.w / 2;
    const dx = targetMidX - (s.winX + centerX);
    s.dir = dx >= 0 ? 1 : -1;
    gazeTargetX = clamp(dx / 240, -0.85, 0.85);
    gazeTargetY = -0.88; // olha curioso para cima na direção da palavra/página!
    tilt = -s.dir * 0.04;

    if (s.phaseElapsedSec >= s.phaseDurationSec) {
      s.phase = "move-to-base";
      s.phaseElapsedSec = 0;
      s.phaseDurationSec = 4.2;
      events.push({ type: "phase-changed", phase: "move-to-base", squashX: 0.92, squashY: 1.09 });
    }
  } else if (s.phase === "move-to-base") {
    const destWinX = clamp(s.plan.baseFeetX - centerX, minX, maxX);
    const diffX = destWinX - s.winX;
    const runSpeed = 152;
    const step = Math.sign(diffX) * Math.min(Math.abs(diffX), runSpeed * dtSec);
    if (Math.abs(diffX) > 2) s.dir = diffX >= 0 ? 1 : -1;
    s.winX = clamp(s.winX + step, minX, maxX);
    walkDistDelta = Math.abs(step);
    tilt = s.dir * 0.06;
    gazeTargetX = s.dir * 0.5;
    gazeTargetY = -0.45;

    // Acompanha suavemente a barra inferior multi-monitor
    const groundY = getGroundWinY(opts.displays, s.winX, s.winY, winW, winH);
    s.winY += (groundY - s.winY) * Math.min(1, dtSec * 12);

    if (Math.abs(destWinX - s.winX) <= 6 || s.phaseElapsedSec >= s.phaseDurationSec) {
      s.winX = destWinX;
      s.phase = "climb-up";
      s.phaseElapsedSec = 0;
      s.phaseDurationSec = 7.5;
      s.waypointIndex = 0;
      s.lastEffortTick = -1;
      if (s.plan.climbApproach === "word-ladder") {
        const waypoints = [...s.plan.steppingStones, s.plan.target];
        setupArcJump(s, waypoints[0], opts.displays, centerX, floorY, winW);
        events.push({ type: "hop-takeoff", phase: "climb-up", squashX: 0.9, squashY: 1.12 });
      }
      events.push({ type: "phase-changed", phase: "climb-up" });
    }
  } else if (s.phase === "climb-up") {
    if (s.plan.climbApproach === "word-ladder") {
      const waypoints = [...s.plan.steppingStones, s.plan.target];
      if (s.hopPauseSec > 0) {
        // Breve apoio fofo no degrau de palavra intermediário antes do próximo salto!
        s.hopPauseSec -= dtSec;
        gazeTargetY = -0.65;
        if (s.hopPauseSec <= 0) {
          s.waypointIndex += 1;
          const nextWp = waypoints[s.waypointIndex];
          if (nextWp) {
            setupArcJump(s, nextWp, opts.displays, centerX, floorY, winW);
            events.push({ type: "hop-takeoff", phase: "climb-up", squashX: 0.9, squashY: 1.12 });
          }
        }
      } else {
        s.hopElapsedSec += dtSec;
        const t = clamp(s.hopElapsedSec / Math.max(0.15, s.hopDurationSec), 0, 1);
        const smooth = t * t * (3 - 2 * t);
        const arc = 4 * t * (1 - t) * s.hopPeakPx;
        s.winX = s.hopStartX + (s.hopEndX - s.hopStartX) * smooth;
        s.winY = s.hopStartY + (s.hopEndY - s.hopStartY) * t - arc;
        tilt = s.dir * (0.12 - t * 0.08);
        gazeTargetX = s.dir * 0.45;
        gazeTargetY = -0.5;

        if (t >= 1) {
          s.winX = s.hopEndX;
          s.winY = s.hopEndY;
          s.landFlash = 1;
          const reached = s.hopNextPlatform ?? s.plan.target;
          s.activePlatform = reached;
          if (!s.visitedIds.includes(reached.id)) s.visitedIds.push(reached.id);
          events.push({
            type: "land-word",
            phase: "climb-up",
            platform: reached,
            squashX: 1.16,
            squashY: 0.84
          });

          if (s.waypointIndex >= waypoints.length - 1) {
            s.phase = reached.w >= 54 ? "walk-word" : "ledge-sit";
            s.phaseElapsedSec = 0;
            s.phaseDurationSec = s.phase === "walk-word" ? randRange(2.6, 4.1, rng) : randRange(4.8, 7.2, rng);
            s.wordWalkDir = s.dir;
            events.push({ type: "phase-changed", phase: s.phase, platform: reached });
          } else {
            s.hopPauseSec = 0.24;
          }
        }
      }
    } else {
      // Escalada pela lateral de janela/bloco -> salto final (vault) sobre o topo!
      const targetTopWinY = s.plan.target.y - floorY;
      const targetMidWinX = clamp(s.plan.target.x + s.plan.target.w / 2 - centerX, minX, maxX);
      s.dir = s.plan.wallSide;
      gazeTargetY = -0.78;
      gazeTargetX = s.plan.wallSide * 0.35;

      if (s.winY > targetTopWinY + 14 && s.hopNextPlatform === null) {
        const climbSpeed = 124;
        s.winY = Math.max(targetTopWinY + 10, s.winY - climbSpeed * dtSec);
        walkDistDelta = climbSpeed * dtSec * 0.7;
        tilt = s.plan.wallSide * (0.1 + Math.sin(s.phaseElapsedSec * 12) * 0.045);

        const tick = Math.floor(s.phaseElapsedSec / 0.36);
        if (tick !== s.lastEffortTick) {
          s.lastEffortTick = tick;
          events.push({ type: "climb-effort", phase: "climb-up" });
        }
      } else if (s.plan.wallPerch) {
        // Escalada de borda lateral (estilo Shimeji): para apoiado na própria borda olhando para dentro da tela!
        s.winY = targetTopWinY;
        s.dir = s.plan.wallSide === 1 ? -1 : 1;
        s.activePlatform = s.plan.target;
        s.landFlash = 1;
        s.hopNextPlatform = null;
        if (!s.visitedIds.includes(s.plan.target.id)) s.visitedIds.push(s.plan.target.id);
        events.push({
          type: "land-word",
          phase: "climb-up",
          platform: s.plan.target,
          squashX: 1.12,
          squashY: 0.88
        });
        s.phase = "ledge-sit";
        s.phaseElapsedSec = 0;
        s.phaseDurationSec = randRange(4.6, 6.8, rng);
        s.wordWalkDir = s.dir;
        events.push({ type: "phase-changed", phase: "ledge-sit", platform: s.plan.target });
      } else {
        if (s.hopNextPlatform === null) {
          setupArcJump(s, s.plan.target, opts.displays, centerX, floorY, winW);
          s.hopDurationSec = 0.38;
          s.hopPeakPx = 28;
          events.push({ type: "hop-takeoff", phase: "climb-up", squashX: 0.9, squashY: 1.12 });
        }
        s.hopElapsedSec += dtSec;
        const t = clamp(s.hopElapsedSec / Math.max(0.15, s.hopDurationSec), 0, 1);
        const arc = 4 * t * (1 - t) * s.hopPeakPx;
        s.winX = s.hopStartX + (targetMidWinX - s.hopStartX) * t;
        s.winY = s.hopStartY + (targetTopWinY - s.hopStartY) * t - arc;
        tilt = s.dir * 0.08;

        if (t >= 1) {
          s.winX = targetMidWinX;
          s.winY = targetTopWinY;
          s.activePlatform = s.plan.target;
          s.landFlash = 1;
          s.hopNextPlatform = null;
          if (!s.visitedIds.includes(s.plan.target.id)) s.visitedIds.push(s.plan.target.id);
          events.push({
            type: "land-word",
            phase: "climb-up",
            platform: s.plan.target,
            squashX: 1.16,
            squashY: 0.84
          });
          s.phase = s.plan.target.w >= 54 ? "walk-word" : "ledge-sit";
          s.phaseElapsedSec = 0;
          s.phaseDurationSec = s.phase === "walk-word" ? randRange(2.6, 4.1, rng) : randRange(4.8, 7.2, rng);
          s.wordWalkDir = s.dir;
          events.push({ type: "phase-changed", phase: s.phase, platform: s.plan.target });
        }
      }
    }
  } else if (s.phase === "walk-word") {
    const plat = s.activePlatform ?? s.plan.target;
    const leftFeet = plat.x + 12;
    const rightFeet = plat.x + Math.max(16, plat.w - 12);
    const minWordX = clamp(leftFeet - centerX, minX, maxX);
    const maxWordX = clamp(rightFeet - centerX, minWordX, maxX);
    const walkSpd = 54;

    if (maxWordX - minWordX >= 10) {
      s.winX += s.wordWalkDir * walkSpd * dtSec;
      walkDistDelta = walkSpd * dtSec;
      if (s.winX <= minWordX) {
        s.winX = minWordX;
        s.wordWalkDir = 1;
      } else if (s.winX >= maxWordX) {
        s.winX = maxWordX;
        s.wordWalkDir = -1;
      }
      s.dir = s.wordWalkDir;
      tilt = s.dir * 0.025;
    } else {
      // Palavra curtinha: balancinho curioso em cima dela
      s.dir = Math.sin(s.phaseElapsedSec * 2.2) >= 0 ? 1 : -1;
    }

    s.winY = plat.y - floorY;
    gazeTargetX = s.dir * 0.35;
    gazeTargetY = 0.2;

    if (s.phaseElapsedSec >= s.phaseDurationSec) {
      s.phase = "ledge-sit";
      s.phaseElapsedSec = 0;
      s.phaseDurationSec = randRange(4.5, 7.4, rng);
      events.push({
        type: "phase-changed",
        phase: "ledge-sit",
        platform: plat,
        squashX: 1.09,
        squashY: 0.91
      });
    }
  } else if (s.phase === "ledge-sit") {
    const plat = s.activePlatform ?? s.plan.target;
    s.winY = plat.y - floorY;
    gazeTargetX = Math.sin(s.phaseElapsedSec * 0.9) * 0.55;
    gazeTargetY = 0.32;
    tilt = Math.sin(s.phaseElapsedSec * 1.4) * 0.025;

    if (s.phaseElapsedSec >= s.phaseDurationSec) {
      // Tenta pular para outra palavra/linha próxima antes de descer!
      const livePool = opts.platforms && opts.platforms.length > 0 ? opts.platforms : s.plan.hopTargets;
      const curMidX = s.winX + centerX;
      const curY = plat.y;
      const nextHop = livePool.find((p) => {
        if (!isStandablePlatform(p)) return false;
        if (s.visitedIds.includes(p.id)) return false;
        const disp = findDisplayForPoint(opts.displays, p.x + p.w / 2, p.y);
        if (p.y < disp.y + floorY + 8) return false;
        return Math.abs(p.x + p.w / 2 - curMidX) <= 340 && Math.abs(p.y - curY) <= 230;
      });

      if (s.hopsRemaining > 0 && nextHop) {
        s.hopsRemaining -= 1;
        s.phase = "hop-word";
        s.phaseElapsedSec = 0;
        setupArcJump(s, nextHop, opts.displays, centerX, floorY, winW);
        s.phaseDurationSec = s.hopDurationSec;
        events.push({
          type: "hop-takeoff",
          phase: "hop-word",
          platform: nextHop,
          squashX: 0.88,
          squashY: 1.14
        });
        events.push({ type: "phase-changed", phase: "hop-word", platform: nextHop });
      } else {
        s.phase = "descend";
        s.phaseElapsedSec = 0;
        s.phaseDurationSec = 4.0;
        const pushDir: 1 | -1 = s.plan.wallPerch ? (s.plan.wallSide === 1 ? -1 : 1) : s.dir;
        s.descendVx = pushDir * 48;
        s.descendVy = -140;
        events.push({ type: "phase-changed", phase: "descend", squashX: 0.92, squashY: 1.09 });
      }
    }
  } else if (s.phase === "hop-word") {
    s.hopElapsedSec += dtSec;
    const t = clamp(s.hopElapsedSec / Math.max(0.18, s.hopDurationSec), 0, 1);
    const smooth = t * t * (3 - 2 * t);
    const arc = 4 * t * (1 - t) * s.hopPeakPx;
    s.winX = s.hopStartX + (s.hopEndX - s.hopStartX) * smooth;
    s.winY = s.hopStartY + (s.hopEndY - s.hopStartY) * t - arc;
    liftPx = arc * 0.16;
    tilt = s.dir * (0.14 - t * 0.1);
    gazeTargetX = s.dir * 0.6;
    gazeTargetY = -0.15;

    if (t >= 1) {
      const landed = s.hopNextPlatform ?? s.plan.target;
      s.winX = s.hopEndX;
      s.winY = s.hopEndY;
      s.activePlatform = landed;
      s.landFlash = 1;
      if (!s.visitedIds.includes(landed.id)) s.visitedIds.push(landed.id);
      events.push({
        type: "land-word",
        phase: "hop-word",
        platform: landed,
        squashX: 1.18,
        squashY: 0.82
      });
      // Na última palavra pode sentar direto ou dar uma voltinha rápida
      s.phase = landed.w >= 64 && rng() < 0.6 ? "walk-word" : "ledge-sit";
      s.phaseElapsedSec = 0;
      s.phaseDurationSec = s.phase === "walk-word" ? randRange(2.0, 3.2, rng) : randRange(3.8, 5.8, rng);
      s.wordWalkDir = s.dir;
      events.push({ type: "phase-changed", phase: s.phase, platform: landed });
    }
  } else if (s.phase === "descend") {
    const gravity = 960;
    s.descendVy = Math.min(640, s.descendVy + gravity * dtSec);
    s.descendVx *= Math.pow(0.42, dtSec);
    s.winX = clamp(s.winX + s.descendVx * dtSec, minX, maxX);
    s.winY += s.descendVy * dtSec;
    tilt = clamp(s.descendVx * 0.0014, -0.18, 0.18);
    gazeTargetY = 0.55;

    const groundY = getGroundWinY(opts.displays, s.winX, s.winY, winW, winH);
    if (s.winY >= groundY || s.phaseElapsedSec >= 4.2) {
      s.winY = groundY;
      s.phase = "done";
      s.activePlatform = null;
      s.landFlash = 1;
      events.push({ type: "finished", phase: "done", squashX: 1.18, squashY: 0.82 });
    }
  }

  const visualPhase: ClimbVisualPhase = s.phase === "done" ? "descend" : s.phase;
  return {
    state: s,
    winX: s.winX,
    winY: s.winY,
    dir: s.dir,
    liftPx,
    tilt,
    gazeTargetX,
    gazeTargetY,
    visualPhase,
    activePlatform: s.activePlatform,
    walkDistDelta,
    landFlash: s.landFlash,
    wallSide: s.plan.wallSide,
    events,
    done: s.phase === "done"
  };
}

// ============================================================================
// 3. DIRETOR DE ROTINA VIVA (ÁGUA, LEITURA, MÚSICA, TREINO, ROUPA, ESCALADA, BOCEJO)
// ============================================================================

export type MediaKind = "none" | "music" | "calm-music" | "movie" | "video";

export type RoutineActionName =
  | "drink"
  | "read"
  | "yawn"
  | "wardrobe"
  | "climb"
  | "music"
  | "biceps"
  | "pushup"
  | "watch-movie"
  | "nap";

export type RoutineActiveKind =
  | "none"
  | "drink"
  | "read"
  | "yawn"
  | "wardrobe"
  | "music"
  | "biceps"
  | "pushup"
  | "watch-movie"
  | "nap"
  | "climb-request";

export interface RoutineDirectorState {
  active: RoutineActiveKind;
  startedAtMs: number;
  endsAtMs: number;
  nextDecisionAtMs: number;
  cooldownUntilMs: Record<RoutineActionName, number>;
  recentHistory: RoutineActionName[];
  wardrobeTargetOutfit: OutfitKind | null;
  manualOverride: boolean;
  cycleCount: number;
  // Reação contínua a músicas, músicas calmas e filmes/séries
  mediaReactive: boolean;
  mediaKindTracked: MediaKind;
  mediaKindSinceMs: number;
  mediaStoppedAtMs: number;
  mediaSuppressedUntilMs: number;
}

export interface RoutineStepInput {
  nowMs: number;
  routineEnabled: boolean;
  climbEnabled: boolean;
  isFullscreen: boolean;
  manualActivity: PetActivity;
  isBusy: boolean;
  idleSec: number;
  cursorStationarySec: number;
  canAutoWardrobe: boolean;
  currentOutfit: OutfitKind;
  mediaPlaying?: boolean;
  mediaKind?: MediaKind;
  rng?: () => number;
}

export interface RoutineStepCommand {
  type:
    | "start-drink"
    | "start-read"
    | "start-yawn"
    | "start-wardrobe"
    | "start-music"
    | "start-biceps"
    | "start-pushup"
    | "start-watch-movie"
    | "start-nap"
    | "request-climb"
    | "end-action";
  previousAction?: RoutineActiveKind;
  targetOutfit?: OutfitKind;
  durationMs?: number;
  mediaReactive?: boolean;
}

export interface RoutineStepResult {
  state: RoutineDirectorState;
  active: RoutineActiveKind;
  phaseSec: number;
  progress: number;
  commands: RoutineStepCommand[];
}

const ACTION_COOLDOWNS_MS: Record<RoutineActionName, number> = {
  drink: 115_000,
  read: 155_000,
  yawn: 95_000,
  wardrobe: 185_000,
  climb: 95_000,
  music: 145_000,
  biceps: 175_000,
  pushup: 185_000,
  "watch-movie": 45_000,
  nap: 60_000
};

function getActionDurationMs(action: RoutineActionName, rng: () => number): number {
  switch (action) {
    case "drink":
      return Math.round(randRange(5400, 6900, rng));
    case "read":
      return Math.round(randRange(12500, 19000, rng));
    case "yawn":
      return Math.round(randRange(4200, 5600, rng));
    case "wardrobe":
      return 1050;
    case "music":
      return Math.round(randRange(11000, 16500, rng));
    case "biceps":
      return Math.round(randRange(8200, 11800, rng));
    case "pushup":
      return Math.round(randRange(8200, 11500, rng));
    case "watch-movie":
      return Math.round(randRange(16000, 22000, rng));
    case "nap":
      return Math.round(randRange(15000, 22000, rng));
    case "climb":
      return 2500; // janela de handoff para PetOverlay chamar sense-screen e iniciar ClimbState
  }
}

export function createRoutineDirector(nowMs = 0, rng: () => number = Math.random): RoutineDirectorState {
  return {
    active: "none",
    startedAtMs: 0,
    endsAtMs: 0,
    nextDecisionAtMs: nowMs + Math.round(randRange(26_000, 42_000, rng)),
    cooldownUntilMs: {
      drink: 0,
      read: 0,
      yawn: 0,
      wardrobe: nowMs + 65_000,
      climb: nowMs + 22_000,
      music: 0,
      biceps: nowMs + 45_000,
      pushup: nowMs + 55_000,
      "watch-movie": 0,
      nap: 0
    },
    recentHistory: [],
    wardrobeTargetOutfit: null,
    manualOverride: false,
    cycleCount: 0,
    mediaReactive: false,
    mediaKindTracked: "none",
    mediaKindSinceMs: 0,
    mediaStoppedAtMs: 0,
    mediaSuppressedUntilMs: 0
  };
}

function actionToCommandType(action: RoutineActionName): RoutineStepCommand["type"] {
  switch (action) {
    case "drink":
      return "start-drink";
    case "read":
      return "start-read";
    case "yawn":
      return "start-yawn";
    case "wardrobe":
      return "start-wardrobe";
    case "music":
      return "start-music";
    case "biceps":
      return "start-biceps";
    case "pushup":
      return "start-pushup";
    case "watch-movie":
      return "start-watch-movie";
    case "nap":
      return "start-nap";
    case "climb":
      return "request-climb";
  }
}

function recordHistory(history: readonly RoutineActionName[], action: RoutineActionName): RoutineActionName[] {
  return [...history.slice(-4), action];
}

/**
 * Dispara imediatamente uma ação manual de rotina (via menu de contexto, painel ou botão de teste).
 */
export function triggerRoutineAction(
  prevState: RoutineDirectorState,
  action: PetManualRoutineTrigger,
  nowMs: number,
  currentOutfit: OutfitKind,
  rng: () => number = Math.random
): { state: RoutineDirectorState; command: RoutineStepCommand } {
  const durationMs = getActionDurationMs(action, rng);
  const targetOutfit: OutfitKind | undefined =
    action === "wardrobe" ? (currentOutfit === "digital" ? "casual" : "digital") : undefined;
  const active: RoutineActiveKind = action === "climb" ? "climb-request" : action;

  const state: RoutineDirectorState = {
    ...prevState,
    active,
    startedAtMs: nowMs,
    endsAtMs: nowMs + durationMs,
    nextDecisionAtMs: nowMs + durationMs + Math.round(randRange(34_000, 56_000, rng)),
    cooldownUntilMs: {
      ...prevState.cooldownUntilMs,
      [action]: nowMs + ACTION_COOLDOWNS_MS[action]
    },
    recentHistory: recordHistory(prevState.recentHistory, action),
    wardrobeTargetOutfit: targetOutfit ?? null,
    manualOverride: true,
    cycleCount: prevState.cycleCount + 1,
    mediaReactive: false,
    mediaSuppressedUntilMs: nowMs + durationMs + 12_000
  };

  return {
    state,
    command: {
      type: actionToCommandType(action),
      targetOutfit,
      durationMs
    }
  };
}

export function cancelRoutineAction(
  prevState: RoutineDirectorState,
  nowMs: number,
  nextGapMs = 36_000
): RoutineDirectorState {
  return {
    ...prevState,
    active: "none",
    startedAtMs: 0,
    endsAtMs: 0,
    nextDecisionAtMs: Math.max(prevState.nextDecisionAtMs, nowMs + nextGapMs),
    wardrobeTargetOutfit: null,
    manualOverride: false,
    mediaReactive: false,
    mediaSuppressedUntilMs: Math.max(prevState.mediaSuppressedUntilMs, nowMs + 24_000)
  };
}

/**
 * Avança o Diretor de Rotina Viva de forma orgânica:
 * - Nunca interrompe modos fixos (`study`, `devotional`, `prayer`, `bed`, `pc`).
 * - Reage automaticamente a mídia real:
 *   - Música -> para e ouve com o fone continuamente enquanto tocar;
 *   - Música calma -> ouve ~14s e cochila de fone (`nap`) enquanto a faixa calma seguir;
 *   - Filme / Série / Vídeo -> deita assistindo com pipoca (`watch-movie`), inclusive discretamente no canto em tela cheia!
 */
export function stepRoutineDirector(
  prevState: RoutineDirectorState,
  input: RoutineStepInput
): RoutineStepResult {
  const rng = input.rng ?? Math.random;
  const commands: RoutineStepCommand[] = [];
  let s: RoutineDirectorState = {
    ...prevState,
    cooldownUntilMs: { ...prevState.cooldownUntilMs },
    recentHistory: [...prevState.recentHistory]
  };

  const effMediaKind: MediaKind =
    input.mediaKind && input.mediaKind !== "none"
      ? input.mediaKind
      : input.mediaPlaying
        ? "music"
        : "none";

  // Rastreia há quanto tempo o tipo de mídia atual está tocando (ou parou)
  if (effMediaKind !== s.mediaKindTracked) {
    if (effMediaKind === "none") {
      if (s.mediaStoppedAtMs === 0) s.mediaStoppedAtMs = input.nowMs;
      // Só zera o rastreador após pequena janela de tolerância (evita resetar entre faixas!)
      if (input.nowMs - s.mediaStoppedAtMs >= 2400) {
        s.mediaKindTracked = "none";
        s.mediaKindSinceMs = 0;
      }
    } else {
      s.mediaKindTracked = effMediaKind;
      s.mediaKindSinceMs = input.nowMs;
      s.mediaStoppedAtMs = 0;
    }
  } else if (effMediaKind !== "none") {
    s.mediaStoppedAtMs = 0;
    if (s.mediaKindSinceMs === 0) s.mediaKindSinceMs = input.nowMs;
  }

  const isMovieLike = effMediaKind === "movie" || effMediaKind === "video";
  const allowsFullscreenWatch = isMovieLike || (s.active === "watch-movie" && s.mediaReactive);

  // 1) Se o usuário entrou em foco manual, tela cheia (não-filme) ou está ocupado (arrastando/jogando/etc.), encerra rotina ativa
  const blockedByManualMode = input.manualActivity !== "walk";
  const blocked =
    input.isBusy ||
    blockedByManualMode ||
    (input.isFullscreen && !s.manualOverride && !allowsFullscreenWatch);

  if (blocked) {
    if (s.active !== "none") {
      const prev = s.active;
      s = cancelRoutineAction(s, input.nowMs, 24_000);
      commands.push({ type: "end-action", previousAction: prev });
    }
    return { state: s, active: "none", phaseSec: 0, progress: 0, commands };
  }

  // 1.5) Reação contínua e automática a Músicas, Músicas Calmas e Filmes/Séries!
  if (input.routineEnabled && !s.manualOverride && input.nowMs >= s.mediaSuppressedUntilMs) {
    const activeKind = s.mediaKindTracked;
    const elapsedMediaMs = s.mediaKindSinceMs > 0 ? Math.max(0, input.nowMs - s.mediaKindSinceMs) : 0;

    if (activeKind === "movie" || activeKind === "video") {
      // Filme/Série/Vídeo: para imediatamente (~1.2s) e deita assistindo no canto com pipoca continuamente!
      if (s.active === "watch-movie" && s.mediaReactive) {
        s.endsAtMs = input.nowMs + 8_000;
      } else if (elapsedMediaMs >= 1_200 && (s.active === "none" || s.mediaReactive || s.active === "climb-request")) {
        const prev = s.active;
        if (prev !== "none") commands.push({ type: "end-action", previousAction: prev });
        s.active = "watch-movie";
        s.startedAtMs = input.nowMs;
        s.endsAtMs = input.nowMs + 10_000;
        s.mediaReactive = true;
        s.wardrobeTargetOutfit = null;
        s.recentHistory = recordHistory(s.recentHistory, "watch-movie");
        s.cycleCount += 1;
        commands.push({ type: "start-watch-movie", durationMs: 10_000, mediaReactive: true });
        return { state: s, active: s.active, phaseSec: 0, progress: 0, commands };
      }
    } else if (!input.isFullscreen && activeKind === "calm-music") {
      // Música calma: ouve com fone por ~14s e depois cochila de fone (`nap`) continuamente!
      if (elapsedMediaMs >= 14_000) {
        if (s.active === "nap" && s.mediaReactive) {
          s.endsAtMs = input.nowMs + 8_000;
        } else if (s.active === "music" || s.active === "none" || s.mediaReactive) {
          const prev = s.active;
          if (prev !== "none") commands.push({ type: "end-action", previousAction: prev });
          s.active = "nap";
          s.startedAtMs = input.nowMs;
          s.endsAtMs = input.nowMs + 10_000;
          s.mediaReactive = true;
          s.wardrobeTargetOutfit = null;
          s.recentHistory = recordHistory(s.recentHistory, "nap");
          s.cycleCount += 1;
          commands.push({ type: "start-nap", durationMs: 10_000, mediaReactive: true });
          return { state: s, active: s.active, phaseSec: 0, progress: 0, commands };
        }
      } else if (elapsedMediaMs >= 1_500) {
        if (s.active === "music" && s.mediaReactive) {
          s.endsAtMs = input.nowMs + 8_000;
        } else if (s.active === "none" || s.mediaReactive) {
          const prev = s.active;
          if (prev !== "none") commands.push({ type: "end-action", previousAction: prev });
          s.active = "music";
          s.startedAtMs = input.nowMs;
          s.endsAtMs = input.nowMs + 10_000;
          s.mediaReactive = true;
          s.wardrobeTargetOutfit = null;
          s.recentHistory = recordHistory(s.recentHistory, "music");
          s.cycleCount += 1;
          commands.push({ type: "start-music", durationMs: 10_000, mediaReactive: true });
          return { state: s, active: s.active, phaseSec: 0, progress: 0, commands };
        }
      }
    } else if (!input.isFullscreen && activeKind === "music") {
      // Música normal: para e ouve com fone continuamente (acorda se estava cochilando em som calmo!)
      if (s.active === "music" && s.mediaReactive) {
        s.endsAtMs = input.nowMs + 8_000;
      } else if (elapsedMediaMs >= 1_500 && (s.active === "none" || s.mediaReactive)) {
        const prev = s.active;
        if (prev !== "none") commands.push({ type: "end-action", previousAction: prev });
        s.active = "music";
        s.startedAtMs = input.nowMs;
        s.endsAtMs = input.nowMs + 10_000;
        s.mediaReactive = true;
        s.wardrobeTargetOutfit = null;
        s.recentHistory = recordHistory(s.recentHistory, "music");
        s.cycleCount += 1;
        commands.push({ type: "start-music", durationMs: 10_000, mediaReactive: true });
        return { state: s, active: s.active, phaseSec: 0, progress: 0, commands };
      }
    } else if (activeKind === "none" && s.mediaReactive && s.active !== "none") {
      // Mídia pausou/fechou após janela de tolerância -> encerra reação e volta à rotina normal!
      const prev = s.active;
      s.active = "none";
      s.startedAtMs = 0;
      s.endsAtMs = 0;
      s.mediaReactive = false;
      s.wardrobeTargetOutfit = null;
      s.nextDecisionAtMs = input.nowMs + Math.round(randRange(22_000, 40_000, rng));
      commands.push({ type: "end-action", previousAction: prev });
      return { state: s, active: "none", phaseSec: 0, progress: 0, commands };
    }
  }

  // 2) Se há ação ativa, acompanha progresso até terminar naturalmente
  if (s.active !== "none") {
    const totalMs = Math.max(1, s.endsAtMs - s.startedAtMs);
    const elapsedMs = Math.max(0, input.nowMs - s.startedAtMs);
    if (input.nowMs >= s.endsAtMs) {
      const prev = s.active;
      s.active = "none";
      s.startedAtMs = 0;
      s.endsAtMs = 0;
      s.wardrobeTargetOutfit = null;
      s.manualOverride = false;
      s.mediaReactive = false;
      s.nextDecisionAtMs = input.nowMs + Math.round(randRange(32_000, 58_000, rng));
      commands.push({ type: "end-action", previousAction: prev });
      return { state: s, active: "none", phaseSec: 0, progress: 0, commands };
    }
    return {
      state: s,
      active: s.active,
      phaseSec: elapsedMs / 1000,
      progress: clamp(elapsedMs / totalMs, 0, 1),
      commands
    };
  }

  // 3) Sem ação ativa: verifica se a rotina autônoma está habilitada e no tempo de decidir
  if (!input.routineEnabled || input.isFullscreen) {
    return { state: s, active: "none", phaseSec: 0, progress: 0, commands };
  }

  // Bocejo prioritário quando o usuário fica ocioso (> 2.5 min)
  if (input.idleSec >= 150 && input.nowMs >= s.cooldownUntilMs.yawn) {
    const dur = getActionDurationMs("yawn", rng);
    s.active = "yawn";
    s.startedAtMs = input.nowMs;
    s.endsAtMs = input.nowMs + dur;
    s.cooldownUntilMs.yawn = input.nowMs + ACTION_COOLDOWNS_MS.yawn;
    s.recentHistory = recordHistory(s.recentHistory, "yawn");
    s.manualOverride = false;
    s.cycleCount += 1;
    commands.push({ type: "start-yawn", durationMs: dur });
    return { state: s, active: s.active, phaseSec: 0, progress: 0, commands };
  }

  if (input.nowMs < s.nextDecisionAtMs) {
    return { state: s, active: "none", phaseSec: 0, progress: 0, commands };
  }

  // Monta pool ponderado evitando repetir as últimas 2 ações
  const last1 = s.recentHistory[s.recentHistory.length - 1];
  const last2 = s.recentHistory[s.recentHistory.length - 2];
  const candidates: Array<{ action: RoutineActionName; weight: number }> = [];

  const pushIfReady = (action: RoutineActionName, baseWeight: number) => {
    if (input.nowMs < s.cooldownUntilMs[action]) return;
    let w = baseWeight;
    if (action === last1) w *= 0.1;
    else if (action === last2) w *= 0.4;
    if (w > 0.05) candidates.push({ action, weight: w });
  };

  pushIfReady("drink", 2.6);
  pushIfReady("read", 2.2);
  pushIfReady("music", input.mediaPlaying ? 4.4 : 1.7);
  pushIfReady("biceps", 1.35);
  pushIfReady("pushup", 1.25);

  if (input.canAutoWardrobe) {
    pushIfReady("wardrobe", 1.15);
  }
  if (input.climbEnabled && input.cursorStationarySec >= 3.5) {
    pushIfReady("climb", 2.4);
  }

  if (candidates.length === 0) {
    s.nextDecisionAtMs = input.nowMs + 15_000;
    return { state: s, active: "none", phaseSec: 0, progress: 0, commands };
  }

  const totalW = candidates.reduce((acc, c) => acc + c.weight, 0);
  let roll = rng() * totalW;
  let picked: RoutineActionName = candidates[0].action;
  for (const c of candidates) {
    roll -= c.weight;
    if (roll <= 0) {
      picked = c.action;
      break;
    }
  }

  const dur = getActionDurationMs(picked, rng);
  const targetOutfit: OutfitKind | undefined =
    picked === "wardrobe" ? (input.currentOutfit === "digital" ? "casual" : "digital") : undefined;

  s.active = picked === "climb" ? "climb-request" : picked;
  s.startedAtMs = input.nowMs;
  s.endsAtMs = input.nowMs + dur;
  s.cooldownUntilMs[picked] = input.nowMs + ACTION_COOLDOWNS_MS[picked];
  s.recentHistory = recordHistory(s.recentHistory, picked);
  s.wardrobeTargetOutfit = targetOutfit ?? null;
  s.manualOverride = false;
  s.cycleCount += 1;

  commands.push({
    type: actionToCommandType(picked),
    targetOutfit,
    durationMs: dur
  });

  return { state: s, active: s.active, phaseSec: 0, progress: 0, commands };
}

// ============================================================================
// 4. GERADOR DE FALAS CONTEXTUAIS (NOME DA MEMÓRIA, APP ATIVO, ROTINA E HORÁRIO)
// ============================================================================

export type ContextualLineContext =
  | "walk"
  | "pc"
  | "devotional"
  | "prayer"
  | "bed"
  | "study"
  | "drink"
  | "read"
  | "yawn"
  | "wardrobe"
  | "music"
  | "biceps"
  | "pushup"
  | "watch-movie"
  | "nap"
  | "climb-inspect"
  | "climb-up"
  | "walk-word"
  | "ledge-sit"
  | "hop-word"
  | "climb-abort"
  | "throw-launch"
  | "throw-bounce"
  | "throw-land-platform"
  | "app-comment"
  | "greeting";

export interface ContextualLineOptions {
  context: ContextualLineContext;
  userName?: string;
  petName?: string;
  activeApp?: string;
  activeTitle?: string;
  label?: string;
  mediaTitle?: string;
  outfit?: OutfitKind;
  hour?: number;
  lastLine?: string;
  rng?: () => number;
}

function shortSnippet(raw?: string, maxLen = 16): string {
  if (!raw) return "";
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  return cleaned.length <= maxLen ? cleaned : `${cleaned.slice(0, maxLen - 1).trim()}…`;
}

function classifyApp(app?: string, title?: string): "browser" | "code" | "terminal" | "study" | "chat" | "music" | "other" {
  const hay = `${app ?? ""} ${title ?? ""}`.toLowerCase();
  if (/(chrome|chromium|firefox|brave|edge|vivaldi|zen|opera|browser)/.test(hay)) return "browser";
  if (/(code|vscode|cursor|windsurf|zed|neovim|vim|idea|pycharm|antigravity)/.test(hay)) return "code";
  if (/(terminal|alacritty|kitty|wezterm|konsole|tilix|tmux|bash|zsh|fish)/.test(hay)) return "terminal";
  if (/(obsidian|notion|anki|evince|okular|pdf|tce|estudo)/.test(hay)) return "study";
  if (/(discord|whatsapp|telegram|slack|teams)/.test(hay)) return "chat";
  if (/(spotify|youtube music|rhythmbox|vlc|tidal|deezer)/.test(hay)) return "music";
  return "other";
}

export function pickContextualLine(opts: ContextualLineOptions): string {
  const user = (opts.userName ?? "").trim() || "vnzinxz";
  const pet = (opts.petName ?? "").trim() || "Null Dot";
  const hour = typeof opts.hour === "number" ? ((Math.floor(opts.hour) % 24) + 24) % 24 : new Date().getHours();
  const rng = opts.rng ?? Math.random;
  const word = shortSnippet(opts.label, 15);
  const track = shortSnippet(opts.mediaTitle, 16);
  const appKind = classifyApp(opts.activeApp, opts.activeTitle);

  const pool: string[] = [];

  switch (opts.context) {
    case "greeting": {
      if (hour >= 5 && hour < 12) {
        pool.push(`Bom dia, ${user}! ☀️`, `Bora vencer hoje, ${user}!`, `${pet} pronto pro dia! ✨`);
      } else if (hour >= 12 && hour < 18) {
        pool.push(`Boa tarde, ${user}! ⚡`, `Firme nessa tarde, ${user}?`, `${pet} na área! 👋`);
      } else if (hour >= 18 && hour < 23) {
        pool.push(`Boa noite, ${user}! 🌙`, `Reta final do dia, ${user}?`, `Tô por aqui, ${user}! ✨`);
      } else {
        pool.push(`Madrugando, ${user}? 🌙`, `Coruja hoje hein, ${user}!`, `Não esquece de descansar! 💤`);
      }
      break;
    }

    case "walk": {
      pool.push(
        `E aí ${user}, qual a missão?`,
        `Tô de olho por aqui 👀`,
        `Já bebeu água, ${user}? 💧`,
        `${pet} na escuta! ✨`,
        `1 clique e eu sento no PC!`
      );
      if (hour >= 5 && hour < 12) pool.push(`Manhã produtiva, ${user}! ☀️`);
      else if (hour >= 22 || hour < 5) pool.push(`Virando a noite, ${user}? 🌙`);
      break;
    }

    case "pc": {
      pool.push(
        `Codando firme aqui 💻`,
        `Café + código, ${user}! ☕`,
        `Tô de olho no projeto 👀`,
        `Se precisar, clica aqui!`
      );
      break;
    }

    case "devotional": {
      pool.push(`Que paz no devocional 📖`, `Palavra boa demais! ✨`, `Recarregando a alma 📖`);
      break;
    }

    case "prayer": {
      pool.push(`Em oração silenciosa 🙏`, `Paz que excede tudo ✨`);
      break;
    }

    case "bed": {
      pool.push(`Zzz... descansando 💤`, `Só mais 5 minutinhos... 💤`);
      break;
    }

    case "study": {
      pool.push(
        `Foco total, ${user}! 📚`,
        `Bora garantir a aprovação! 🔥`,
        `1 clique pausa o timer ⏱️`,
        `Sem distrações, bora! 💪`
      );
      break;
    }

    case "drink": {
      pool.push(
        `Hora da água! 💧`,
        `Glub glub... refrescou! 💧`,
        `Bebe água aí, ${user}! 💧`,
        `Hidratação em dia! ✨`
      );
      break;
    }

    case "read": {
      pool.push(
        `Pausa pra uma leitura 📖`,
        `Esse capítulo tá bom! 📚`,
        `Lendo um pouquinho aqui ✨`,
        `Conhecimento nunca sobra, ${user}!`
      );
      break;
    }

    case "yawn": {
      pool.push(
        `Haaah... bateu um sono 🥱`,
        `Tudo quietinho aqui... 💤`,
        `${user}? Tá aí ainda? 🥱`,
        `Quase cochilando... 😴`
      );
      if (hour >= 22 || hour < 5) pool.push(`Já tá tarde, ${user}... 🥱`);
      break;
    }

    case "wardrobe": {
      if (opts.outfit === "digital") {
        pool.push(`Look Digital ativado! ⚡`, `Modo tech estiloso! 💻✨`, `Mudei pro Digital, curtiu?`);
      } else {
        pool.push(`Look Casual pra relaxar! 👕`, `Troquei de roupa! ✨`, `Estilo Casual na área! 😎`);
      }
      break;
    }

    case "music": {
      if (track) {
        pool.push(`Curtindo "${track}"! 🎧`, `Som bom demais! 🎵`);
      }
      pool.push(
        `Balançando na batida! 🎧`,
        `Pausa pra um som bom 🎵`,
        `Solta o grave, ${user}! 🎧`,
        `Vibe boa demais! 🎶`
      );
      break;
    }

    case "biceps": {
      pool.push(
        `Bora treinar o bíceps! 💪`,
        `Um, dois... tá queimando! 💪`,
        `Shape em dia, ${user}! 🔥`,
        `Sem pular o treino! 🏋️`
      );
      break;
    }

    case "pushup": {
      pool.push(
        `Pagando 10 flexões! 🏋️`,
        `Uf... força no braço! 💪`,
        `Bora ${user}, faz comigo! 🔥`,
        `Sem corpo mole hoje! 💪`
      );
      break;
    }

    case "watch-movie": {
      if (track) {
        pool.push(`Opa, assistindo "${track}"! 🍿`, `Sessão cinema com pipoca! 🍿`);
      }
      pool.push(
        `Opa, hora do filme! 🍿`,
        `Peguei minha pipoca, ${user}! 🍿`,
        `Fico aqui no cantinho assistindo 🎬`,
        `Silêncio que vai começar! 🍿✨`
      );
      break;
    }

    case "nap": {
      if (track) {
        pool.push(`Som calminho... Zzz 🎧💤`, `Dormindo ao som de "${track}" 💤`);
      }
      pool.push(
        `Música calminha... bateu um sono 🎧💤`,
        `Zzz... que paz nesse som 🎧✨`,
        `Vou cochilar ouvindo isso... 😴🎧`
      );
      break;
    }

    case "climb-inspect": {
      if (word) {
        pool.push(`Vou subir em "${word}"! 👀`, `Dá pra escalar "${word}"! 🧗`);
      } else if (appKind === "browser") {
        pool.push(`Deixa eu escalar essa janela! 🧗`, `Vou dar uma volta pela lateral! 👀`);
      }
      pool.push(`Hmm... dá pra subir ali! 👀`, `Bora explorar a tela! 🧗`);
      break;
    }

    case "climb-up": {
      pool.push(`Subindooo! 🧗`, `Quase lá em cima! 💪`, `Escalando tudo! ✨`);
      break;
    }

    case "walk-word": {
      if (word) {
        pool.push(`Andando em "${word}"! 😄`, `Olha eu em "${word}"! 🧗`);
      } else {
        pool.push(`Olha eu aqui em cima! 😄`, `Equilíbrio total aqui! 🧗`);
      }
      break;
    }

    case "ledge-sit": {
      if (word) {
        pool.push(`Vista boa em "${word}" 😎`, `Sentadinho em "${word}" ✨`);
      } else {
        pool.push(`Vista ótima daqui! 😎`, `Balançando os pés aqui ✨`, `Belo lugar pra sentar 😄`);
      }
      break;
    }

    case "hop-word": {
      if (word) {
        pool.push(`Pulo pra "${word}"! 💨`, `Hup! Rumo a "${word}"! ✨`);
      } else {
        pool.push(`Parkour pela tela! 💨`, `Hup! Próximo apoio! ✨`);
      }
      break;
    }

    case "climb-abort": {
      pool.push(
        `Opa, mexeu na página! 😅`,
        `Eita, rolou! Já tô descendo! 😅`,
        `Licença, ${user}! Descendo! 💨`
      );
      break;
    }

    case "throw-launch": {
      pool.push(`Uhuuuul!! 🚀`, `Eitaa, tô voando! 💨`, `Calma aí, ${user}!! 😆`);
      break;
    }

    case "throw-bounce": {
      pool.push(`Boing! 😵‍💫`, `Ai! Parede! 😆`, `Ricocheteei! 💨`);
      break;
    }

    case "throw-land-platform": {
      if (word) {
        pool.push(`Pousei em "${word}"! 🎯`, `Parkour em "${word}"! 😎`);
      } else {
        pool.push(`Pouso perfeito! 😎`, `Caí bem em cima! 🎯`);
      }
      break;
    }

    case "app-comment": {
      if (appKind === "browser") {
        pool.push(
          `Navegando firme, ${user}? 🌐`,
          `O que tem nessa aba? 👀`,
          `Se parar, eu escalo a página! 🧗`
        );
      } else if (appKind === "code") {
        pool.push(
          `Codando firme no editor! 💻`,
          `Feature nova ou caçando bug? 👀`,
          `Código limpo hoje, ${user}! ⚡`
        );
      } else if (appKind === "terminal") {
        pool.push(`Raiz no terminal, ${user}! ⌨️`, `Comandando tudo no shell ⚡`);
      } else if (appKind === "study") {
        pool.push(`Foco nos estudos, ${user}! 📚`, `Anotações a todo vapor! ✨`);
      } else if (appKind === "music") {
        pool.push(`Boa playlist, ${user}! 🎧`, `Som de respeito! 🎵`);
      } else if (appKind === "chat") {
        pool.push(`Botando o papo em dia? 💬`, `Resenha boa aí, ${user}? 😄`);
      } else {
        pool.push(`Tô por aqui se precisar, ${user}!`, `${pet} acompanhando! 👀`);
      }
      break;
    }
  }

  return pickRandom(pool, opts.lastLine, rng);
}

// ============================================================================
// 5. PERGUNTAS INTERATIVAS NO BALÃO + LEMBRETES CONVERSACIONAIS DO TASKHUB
// ============================================================================

export interface TaskReminderLike {
  id: string;
  title: string;
  project?: string;
  dueLabel?: string;
  dueDateLabel?: string;
  dueDate?: string;
  dueTime?: string;
  priority?: string;
  starred?: boolean;
  kind: "overdue" | "today" | "caverna" | "upcoming";
}

export interface TaskDueBucketLike {
  dueDate?: string;
  dueDateLabel?: string;
  dateLabel?: string;
  label?: string;
  count: number;
  titles?: readonly string[];
  overdue?: boolean;
}

export interface TaskSummaryLike {
  available?: boolean;
  totalPending?: number;
  overdueCount?: number;
  todayCount?: number;
  cavernaCount?: number;
  upcomingCount?: number;
  nextDueDate?: string;
  nextDueLabel?: string;
  nextDueDateLabel?: string;
  nextDueCount?: number;
  dueGroups?: readonly TaskDueBucketLike[];
  byDueDate?: readonly TaskDueBucketLike[];
  headline?: string;
}

export type InteractiveReactionKind =
  | "celebrate"
  | "encourage"
  | "laugh"
  | "start-climb"
  | "start-drink"
  | "start-biceps"
  | "start-pushup"
  | "start-music"
  | "start-study"
  | "open-panel"
  | "snooze"
  | "dismiss";

export interface InteractivePromptOption {
  id: string;
  label: string;
  tone?: "primary" | "positive" | "neutral";
  reaction: InteractiveReactionKind;
  replyText: string;
  ackReminderId?: string;
  ackAction?: "done" | "snooze";
}

export type InteractivePromptCategory =
  | "taskhub-specific"
  | "taskhub-summary"
  | "water"
  | "workout"
  | "study"
  | "climb"
  | "music"
  | "checkin";

export interface InteractivePrompt {
  id: string;
  category: InteractivePromptCategory;
  question: string;
  options: InteractivePromptOption[];
  reminderId?: string;
  ttlMs: number;
}

export interface TaskHubPromptOptions {
  userName?: string;
  petName?: string;
  reminders?: readonly TaskReminderLike[];
  summary?: TaskSummaryLike | null;
  ackedIds?: Iterable<string>;
  preferSummary?: boolean;
  rng?: () => number;
}

function formatDuePhrase(rawLabel?: string): string {
  const clean = (rawLabel ?? "").trim();
  if (!clean) return "em breve";
  const lower = clean.toLowerCase();
  if (lower === "hoje" || lower === "amanhã" || lower === "amanha" || lower.startsWith("dia ")) {
    return lower === "amanha" ? "amanhã" : clean;
  }
  if (/^\d{1,2}\/\d{1,2}/.test(clean)) {
    return `dia ${clean}`;
  }
  return clean;
}

/**
 * Gera um lembrete conversacional e interativo com dados reais (somente leitura) do TaskHub:
 * - "Olha Marcos, tem X tarefas que vencem dia Y!"
 * - "Já fez '[título]'?"
 * - "Lembra disso aqui: '[título]'?"
 */
export function buildTaskHubReminderPrompt(opts: TaskHubPromptOptions): InteractivePrompt | null {
  const user = (opts.userName ?? "").trim() || "vnzinxz";
  const rng = opts.rng ?? Math.random;
  const acked = new Set<string>(opts.ackedIds ?? []);
  const pendingReminders = (opts.reminders ?? []).filter((r) => !acked.has(r.id));
  const summary = opts.summary ?? null;

  // Tenta montar pergunta de resumo ("Olha Marcos, tem X tarefas que vencem dia Y!")
  const buildSummaryPrompt = (): InteractivePrompt | null => {
    const buckets = summary?.dueGroups ?? summary?.byDueDate ?? [];
    const notableBucket = buckets.find((b) => b.count >= 2) ?? buckets[0];
    if (notableBucket && notableBucket.count > 0) {
      const dueRaw = notableBucket.dueDateLabel ?? notableBucket.dateLabel ?? notableBucket.label ?? "em breve";
      const duePhrase = formatDuePhrase(dueRaw);
      const plural = notableBucket.count === 1 ? "1 tarefa que vence" : `${notableBucket.count} tarefas que vencem`;
      return {
        id: `task-sum:${dueRaw}:${notableBucket.count}`,
        category: "taskhub-summary",
        question: `Olha ${user}, tem ${plural} ${duePhrase}! 📋`,
        ttlMs: 16_000,
        options: [
          {
            id: "ok",
            label: "Bora!",
            tone: "positive",
            reaction: "encourage",
            replyText: `Show, ${user}! Qualquer coisa me chama! 💪`
          },
          {
            id: "later",
            label: "Depois",
            tone: "neutral",
            reaction: "snooze",
            replyText: `Beleza, te lembro mais tarde! 👍`,
            ackAction: "snooze"
          },
          {
            id: "chat",
            label: "Chat",
            tone: "primary",
            reaction: "open-panel",
            replyText: `Abrindo o painel pra gente organizar! ✨`
          }
        ]
      };
    }

    const overdueCount = summary?.overdueCount ?? pendingReminders.filter((r) => r.kind === "overdue").length;
    const todayCount = summary?.todayCount ?? pendingReminders.filter((r) => r.kind === "today").length;

    if (todayCount >= 1) {
      const plural = todayCount === 1 ? "1 tarefa que vence hoje" : `${todayCount} tarefas que vencem hoje`;
      return {
        id: `task-today:${todayCount}`,
        category: "taskhub-summary",
        question: `Olha ${user}, tem ${plural}! 📌`,
        ttlMs: 16_000,
        options: [
          {
            id: "ok",
            label: "Tô nela ✓",
            tone: "positive",
            reaction: "celebrate",
            replyText: `Boa, ${user}! Mandando bem! 🔥`
          },
          {
            id: "later",
            label: "Depois",
            tone: "neutral",
            reaction: "snooze",
            replyText: `Tranquilo, sem pressa! 👍`,
            ackAction: "snooze"
          },
          {
            id: "chat",
            label: "Chat",
            tone: "primary",
            reaction: "open-panel",
            replyText: `Bora planejar no chat! 📋`
          }
        ]
      };
    }

    if (overdueCount >= 1) {
      const plural = overdueCount === 1 ? "1 tarefa atrasada" : `${overdueCount} tarefas atrasadas`;
      return {
        id: `task-overdue:${overdueCount}`,
        category: "taskhub-summary",
        question: `Psiu ${user}, tem ${plural} no TaskHub! ⏰`,
        ttlMs: 16_000,
        options: [
          {
            id: "ok",
            label: "Vou ver",
            tone: "positive",
            reaction: "encourage",
            replyText: `Bora zerar isso hoje, ${user}! 💪`
          },
          {
            id: "later",
            label: "Depois",
            tone: "neutral",
            reaction: "snooze",
            replyText: `Combinado, deixei anotado! 👍`,
            ackAction: "snooze"
          },
          {
            id: "chat",
            label: "Chat",
            tone: "primary",
            reaction: "open-panel",
            replyText: `Vamos priorizar juntos! ✨`
          }
        ]
      };
    }

    const nextDueRaw = summary?.nextDueDateLabel ?? summary?.nextDueLabel;
    const nextDueCount = summary?.nextDueCount ?? 0;
    if (nextDueRaw && nextDueCount > 0) {
      const duePhrase = formatDuePhrase(nextDueRaw);
      const plural = nextDueCount === 1 ? "1 tarefa que vence" : `${nextDueCount} tarefas que vencem`;
      return {
        id: `task-next:${nextDueRaw}:${nextDueCount}`,
        category: "taskhub-summary",
        question: `Olha ${user}, tem ${plural} ${duePhrase}! 📅`,
        ttlMs: 16_000,
        options: [
          {
            id: "ok",
            label: "Valeu ✓",
            tone: "positive",
            reaction: "encourage",
            replyText: `Tamo junto, ${user}! ⚡`
          },
          {
            id: "later",
            label: "Depois",
            tone: "neutral",
            reaction: "snooze",
            replyText: `Pode deixar! 👍`,
            ackAction: "snooze"
          }
        ]
      };
    }

    return null;
  };

  // Tenta montar pergunta específica sobre uma tarefa real ("Já fez '[título]'?" / "Lembra disso aqui: '[título]'?")
  const buildSpecificPrompt = (): InteractivePrompt | null => {
    if (pendingReminders.length === 0) return null;
    // Prioriza atrasadas/hoje/caverna antes de upcoming
    const priorityOrder: Record<TaskReminderLike["kind"], number> = {
      overdue: 0,
      today: 1,
      caverna: 2,
      upcoming: 3
    };
    const sorted = [...pendingReminders].sort((a, b) => priorityOrder[a.kind] - priorityOrder[b.kind]);
    const topSlice = sorted.slice(0, Math.min(3, sorted.length));
    const task = topSlice[Math.floor(rng() * topSlice.length)] ?? sorted[0];
    const title = shortSnippet(task.title, 26);
    const dueRaw = task.dueDateLabel ?? task.dueLabel;
    const dueSuffix = dueRaw ? ` (${dueRaw})` : "";

    const templates = [
      `Já fez "${title}"?`,
      `Lembra disso aqui: "${title}"${dueSuffix}?`,
      `${user}, como tá "${title}"?`
    ];
    const question = templates[Math.floor(rng() * templates.length)];

    return {
      id: `task-item:${task.id}`,
      category: "taskhub-specific",
      reminderId: task.id,
      question,
      ttlMs: 17_000,
      options: [
        {
          id: "done",
          label: "Já fiz ✓",
          tone: "positive",
          reaction: "celebrate",
          replyText: `Aí sim, ${user}!! Mais uma concluída! 🎉`,
          ackReminderId: task.id,
          ackAction: "done"
        },
        {
          id: "not-yet",
          label: "Ainda não",
          tone: "neutral",
          reaction: "encourage",
          replyText: `Sem estresse! Quando der, bora matar essa! 💪`
        },
        {
          id: "later",
          label: "Depois",
          tone: "neutral",
          reaction: "snooze",
          replyText: `Beleza, dei uma pausa nesse aviso! 👍`,
          ackReminderId: task.id,
          ackAction: "snooze"
        }
      ]
    };
  };

  if (opts.preferSummary) {
    return buildSummaryPrompt() ?? buildSpecificPrompt();
  }

  // Alterna naturalmente entre pergunta específica da tarefa (~62%) e resumo por vencimento (~38%)
  if (pendingReminders.length > 0 && rng() < 0.62) {
    return buildSpecificPrompt() ?? buildSummaryPrompt();
  }
  return buildSummaryPrompt() ?? buildSpecificPrompt();
}

export interface InteractivePromptInput {
  userName?: string;
  petName?: string;
  reminders?: readonly TaskReminderLike[];
  summary?: TaskSummaryLike | null;
  ackedReminderIds?: Iterable<string>;
  taskRemindersEnabled?: boolean;
  climbEnabled?: boolean;
  mediaPlaying?: boolean;
  mediaTitle?: string;
  hour?: number;
  lastCategory?: InteractivePromptCategory | null;
  rng?: () => number;
}

/**
 * Escolhe uma pergunta interativa natural para exibir no balãozinho com 2-3 mini-botões clicáveis,
 * combinando lembretes reais do TaskHub + interações de rotina (água, treino, estudo, escalada, música).
 */
export function pickInteractivePrompt(opts: InteractivePromptInput): InteractivePrompt {
  const user = (opts.userName ?? "").trim() || "vnzinxz";
  const rng = opts.rng ?? Math.random;
  const lastCat = opts.lastCategory ?? null;

  // 1) Se há lembretes do TaskHub habilitados e disponíveis, prioriza ~45% das vezes (evitando repetir 2x seguidas)
  const lastWasTask = lastCat === "taskhub-specific" || lastCat === "taskhub-summary";
  if (opts.taskRemindersEnabled !== false && (!lastWasTask || rng() < 0.35)) {
    const taskPrompt = buildTaskHubReminderPrompt({
      userName: opts.userName,
      petName: opts.petName,
      reminders: opts.reminders,
      summary: opts.summary,
      ackedIds: opts.ackedReminderIds,
      rng
    });
    if (taskPrompt && rng() < 0.55) {
      return taskPrompt;
    }
  }

  // 2) Perguntas leves e interativas de rotina do dia a dia
  const pool: InteractivePrompt[] = [
    {
      id: "prompt-water",
      category: "water",
      question: `${user}, já bebeu água agora? 💧`,
      ttlMs: 15_000,
      options: [
        {
          id: "yes",
          label: "Já bebi ✓",
          tone: "positive",
          reaction: "celebrate",
          replyText: `Boa, ${user}! Hidratação 10/10! 💧✨`
        },
        {
          id: "now",
          label: "Bora beber",
          tone: "primary",
          reaction: "start-drink",
          replyText: `Tô bebendo junto contigo! 💧`
        },
        {
          id: "later",
          label: "Depois",
          tone: "neutral",
          reaction: "dismiss",
          replyText: `Não esquece hein! 😉`
        }
      ]
    },
    {
      id: "prompt-workout-biceps",
      category: "workout",
      question: `Já pagou o treino hoje, ${user}? 💪`,
      ttlMs: 15_000,
      options: [
        {
          id: "yes",
          label: "Já fiz ✓",
          tone: "positive",
          reaction: "celebrate",
          replyText: `Brabo demais, ${user}!! Respeito! 🔥`
        },
        {
          id: "biceps",
          label: "Bora!",
          tone: "primary",
          reaction: "start-biceps",
          replyText: `Puxando o haltere agora! 💪`
        },
        {
          id: "later",
          label: "Depois",
          tone: "neutral",
          reaction: "encourage",
          replyText: `Sem falhar mais tarde hein! 😄`
        }
      ]
    },
    {
      id: "prompt-workout-pushup",
      category: "workout",
      question: `Desafio: 10 flexões comigo, ${user}? 🏋️`,
      ttlMs: 15_000,
      options: [
        {
          id: "go",
          label: "Bora!",
          tone: "primary",
          reaction: "start-pushup",
          replyText: `Partiu chão! 1... 2... 🏋️🔥`
        },
        {
          id: "done",
          label: "Já treinei ✓",
          tone: "positive",
          reaction: "celebrate",
          replyText: `Disciplina monstra, ${user}! 🏆`
        },
        {
          id: "skip",
          label: "Passo 😅",
          tone: "neutral",
          reaction: "laugh",
          replyText: `Haha beleza, eu pago por você! 😆`
        }
      ]
    },
    {
      id: "prompt-study",
      category: "study",
      question: `Bora puxar um bloco de foco, ${user}? 📚`,
      ttlMs: 15_000,
      options: [
        {
          id: "go",
          label: "Bora!",
          tone: "primary",
          reaction: "start-study",
          replyText: `Modo Estudo ativado! Foco total! ⏱️🔥`
        },
        {
          id: "later",
          label: "Agora não",
          tone: "neutral",
          reaction: "dismiss",
          replyText: `Tranquilo, quando quiser tô pronto! 👍`
        },
        {
          id: "chat",
          label: "Chat",
          tone: "neutral",
          reaction: "open-panel",
          replyText: `Bora trocar ideia no chat! ✨`
        }
      ]
    },
    {
      id: "prompt-checkin",
      category: "checkin",
      question: `Tudo certo por aí, ${user}? Precisa de algo?`,
      ttlMs: 14_000,
      options: [
        {
          id: "ok",
          label: "Tô bem ✓",
          tone: "positive",
          reaction: "celebrate",
          replyText: `Que ótimo! Tô sempre por perto! ✨`
        },
        {
          id: "chat",
          label: "Chat",
          tone: "primary",
          reaction: "open-panel",
          replyText: `Abrindo o painel pra você! 🚀`
        }
      ]
    }
  ];

  if (opts.climbEnabled !== false) {
    pool.push({
      id: "prompt-climb",
      category: "climb",
      question: `Posso escalar essas palavras na tela? 🧗`,
      ttlMs: 14_000,
      options: [
        {
          id: "go",
          label: "Bora!",
          tone: "primary",
          reaction: "start-climb",
          replyText: `Obaa! Partiu escalar a tela! 🧗✨`
        },
        {
          id: "no",
          label: "Depois",
          tone: "neutral",
          reaction: "dismiss",
          replyText: `Beleza, fico aqui embaixo de boa! 😄`
        }
      ]
    });
  }

  if (opts.mediaPlaying) {
    const title = shortSnippet(opts.mediaTitle, 18);
    pool.push({
      id: "prompt-music",
      category: "music",
      question: title ? `Curtindo "${title}"? Posso ouvir junto? 🎧` : `Som bom aí! Posso botar o fone? 🎧`,
      ttlMs: 14_000,
      options: [
        {
          id: "go",
          label: "Bora!",
          tone: "primary",
          reaction: "start-music",
          replyText: `Fones no talo! 🎧🎵`
        },
        {
          id: "ok",
          label: "Valeu",
          tone: "neutral",
          reaction: "laugh",
          replyText: `Boa trilha sonora, ${user}! 🎶`
        }
      ]
    });
  }

  const filtered = lastCat ? pool.filter((p) => p.category !== lastCat) : pool;
  const candidates = filtered.length > 0 ? filtered : pool;
  return candidates[Math.floor(rng() * candidates.length)] ?? pool[0];
}
