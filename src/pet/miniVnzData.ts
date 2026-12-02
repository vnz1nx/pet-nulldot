// Atlas de movimento completo (257 quadros: 24 poses + 81 olhares 9x9 + 32 andar + 32 correr + 88 transições)
// Copiado de forma isolada de "Mini-vnz1nxz - Comparação" sem alterar a pasta original do GPT.

export type PetSkinId = "vnz-auto" | "vnz-digital" | "vnz-casual" | "null-signal";
export type OutfitKind = "digital" | "casual";
export type PetActivity = "walk" | "pc" | "devotional" | "prayer" | "bed" | "study";
export type PetRoutineAction =
  | "drink"
  | "read"
  | "yawn"
  | "climb"
  | "ledge-sit"
  | "music"
  | "biceps"
  | "pushup"
  | "watch-movie"
  | "nap";
export type PetManualRoutineTrigger =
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
export type PetAnyActivity = PetActivity | PetRoutineAction;

export function formatStudyClock(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatStudySummary(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, "0")}m ${String(secs).padStart(2, "0")}s`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, "0")}s`;
  return `${secs}s`;
}

export const MOV_CELL = {
  width: 176,
  height: 228,
  columns: 16,
  sole: 220
} as const;

export const MOV_ATLAS = {
  look: 24,
  walk: 105,
  run: 137,
  transitions: 169
} as const;

export const MOV_POSE = {
  idle: 0,
  wave: 4,
  airborne: 5,
  grimace: 6,
  waiting: 7,
  typing: 8,
  thinking: 9,
  shut: 10,
  waveHigh: 11,
  halfBlink: 12,
  smirk: 13,
  laugh: 14,
  greeting: 15,
  anticipation: 16,
  relief: 17,
  shock: 18,
  disappointment: 19,
  glance: 20,
  focus: 21,
  doubt: 22,
  discovery: 23
} as const;

const TRANSITION_PAIRS: Array<[number, number]> = [
  [0, 13],
  [0, 12],
  [12, 10],
  [0, 4],
  [4, 11],
  [11, 14],
  [14, 4],
  [14, 15],
  [15, 4],
  [0, 16],
  [16, 5],
  [5, 17],
  [17, 0],
  [0, 18],
  [18, 6],
  [6, 19],
  [19, 12],
  [7, 20],
  [8, 21],
  [9, 22],
  [22, 23],
  [23, 9]
];

export const MOV_TRANSITIONS = new Map<number, [number, number, number, number]>();
TRANSITION_PAIRS.forEach(([a, b], i) => {
  const first = MOV_ATLAS.transitions + i * 4;
  MOV_TRANSITIONS.set(a * 24 + b, [first, first + 1, first + 2, first + 3]);
  MOV_TRANSITIONS.set(b * 24 + a, [first + 3, first + 2, first + 1, first]);
});

export type TrackStep = [durationSec: number, poseId: number];

export const MOV_TRACKS: Record<"idle" | "wave" | "failed" | "waiting" | "working" | "review", TrackStep[]> = {
  idle: [
    [1.48, MOV_POSE.idle],
    [0.55, MOV_POSE.smirk],
    [0.57, MOV_POSE.idle],
    [0.07, MOV_POSE.halfBlink],
    [0.09, MOV_POSE.shut],
    [0.07, MOV_POSE.halfBlink],
    [1.32, MOV_POSE.idle]
  ],
  wave: [
    [0.21, MOV_POSE.wave],
    [0.22, MOV_POSE.waveHigh],
    [0.35, MOV_POSE.laugh],
    [0.23, MOV_POSE.wave],
    [0.32, MOV_POSE.laugh],
    [0.46, MOV_POSE.greeting],
    [0.26, MOV_POSE.wave],
    [0.65, MOV_POSE.idle]
  ],
  failed: [
    [0.34, MOV_POSE.shock],
    [0.51, MOV_POSE.grimace],
    [1.05, MOV_POSE.disappointment],
    [0.16, MOV_POSE.halfBlink],
    [0.55, MOV_POSE.idle]
  ],
  waiting: [
    [1.2, MOV_POSE.waiting],
    [1.12, MOV_POSE.glance],
    [0.55, MOV_POSE.waiting]
  ],
  working: [
    [0.76, MOV_POSE.typing],
    [0.83, MOV_POSE.focus]
  ],
  review: [
    [0.64, MOV_POSE.thinking],
    [1.05, MOV_POSE.doubt],
    [0.86, MOV_POSE.discovery],
    [0.51, MOV_POSE.thinking]
  ]
};

export interface SpringAxis {
  value: number;
  velocity: number;
}

export interface GazeState {
  targetX: number;
  targetY: number;
  headX: SpringAxis;
  headY: SpringAxis;
  torsoX: SpringAxis;
  torsoY: SpringAxis;
}

export function createGazeState(): GazeState {
  return {
    targetX: 0,
    targetY: 0,
    headX: { value: 0, velocity: 0 },
    headY: { value: 0, velocity: 0 },
    torsoX: { value: 0, velocity: 0 },
    torsoY: { value: 0, velocity: 0 }
  };
}

/**
 * Mola criticamente amortecida em tempo contínuo (mesma matemática suave do animacao.js do GPT).
 */
export function followCriticalSpring(axis: SpringAxis, target: number, rate: number, dt: number): void {
  const error = axis.value - target;
  const speed = axis.velocity + rate * error;
  const decay = Math.exp(-rate * dt);
  axis.value = target + (error + speed * dt) * decay;
  axis.velocity = (axis.velocity - rate * speed * dt) * decay;
}

export function easeSmoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

export function transitionFrame(from: number, to: number, time: number, duration: number): number {
  if (time >= duration || from === to) return to;
  const frames = MOV_TRANSITIONS.get(from * 24 + to);
  if (!frames) return to;
  const step = Math.min(4, Math.floor((time / duration) * 5));
  return step === 4 ? to : frames[step];
}

export function sampleTrackFrame(track: TrackStep[], time: number): number {
  const period = track.reduce((sum, [d]) => sum + d, 0);
  let phase = ((time % period) + period) % period;
  for (let i = 0; i < track.length; i++) {
    const [duration, id] = track[i];
    if (phase < duration) {
      const prev = i === 0 && time < period ? MOV_POSE.idle : track[(i + track.length - 1) % track.length][1];
      return transitionFrame(prev, id, phase, Math.min(0.16, duration * 0.7));
    }
    phase -= duration;
  }
  return track[track.length - 1][1];
}

export interface EyeSocket {
  center: [number, number];
  shape: Array<[number, number]>;
}

function makeEyeSocket(cx: number, cy: number, rx: number, ry: number): EyeSocket {
  // Polígono amendoado de 10 pontos calibrado na célula 176x228 do atlas *-movimento.webp
  const pts: Array<[number, number]> = [
    [cx - rx, cy - ry * 0.1],
    [cx - rx * 0.72, cy - ry * 0.78],
    [cx - rx * 0.18, cy - ry],
    [cx + rx * 0.34, cy - ry * 0.94],
    [cx + rx * 0.82, cy - ry * 0.56],
    [cx + rx, cy + ry * 0.08],
    [cx + rx * 0.74, cy + ry * 0.76],
    [cx + rx * 0.16, cy + ry],
    [cx - rx * 0.42, cy + ry * 0.88],
    [cx - rx * 0.84, cy + ry * 0.44]
  ];
  return { center: [cx, cy], shape: pts };
}

// Órbitas dos olhos calibradas diretamente no quadro 0 das células 176x228 de digital/casual-movimento.webp
export const MOV_OUTFIT_META: Record<
  OutfitKind,
  { url: string; accentColor: string; eyes: [EyeSocket, EyeSocket] }
> = {
  digital: {
    url: "./assets/mini-vnz1nxz/digital-movimento.webp",
    accentColor: "#22d3ee",
    eyes: [makeEyeSocket(70.8, 66.8, 8.2, 4.9), makeEyeSocket(104.2, 66.8, 8.2, 4.9)]
  },
  casual: {
    url: "./assets/mini-vnz1nxz/casual-movimento.webp",
    accentColor: "#f59e0b",
    eyes: [makeEyeSocket(71.2, 70.2, 7.9, 5.3), makeEyeSocket(104.8, 70.2, 7.9, 5.3)]
  }
};

/**
 * Desenha olhos em espiral girando dentro das órbitas exatas na coordenada da célula 176x228.
 * Espessura calibrada (`lineWidth = 2.9`) para permanecer nítida no downscale `MOV_SCALE = 0.35`.
 */
export function paintMovDizzyEyes(
  ctx: CanvasRenderingContext2D,
  eyes: [EyeSocket, EyeSocket],
  timeSec: number,
  headOffsetX: number,
  headOffsetY: number
): void {
  eyes.forEach(({ center: [cx, cy], shape }, idx) => {
    const dir = idx === 0 ? 1 : -1;
    const x = cx - MOV_CELL.width / 2 + headOffsetX;
    const y = cy - MOV_CELL.sole + headOffsetY;

    ctx.save();
    ctx.beginPath();
    shape.forEach(([px, py], i) => {
      const sx = px - MOV_CELL.width / 2 + headOffsetX;
      const sy = py - MOV_CELL.sole + headOffsetY;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    });
    ctx.closePath();
    ctx.clip();

    // Fundo branco-creme de alto contraste para a espiral ficar super nítida em MOV_SCALE = 0.35
    ctx.fillStyle = "#fffdf8";
    ctx.fillRect(x - 13, y - 9, 26, 18);

    ctx.strokeStyle = "#16101a";
    ctx.lineWidth = 2.45;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    const turns = 1.35;
    const steps = 28;
    const maxRx = 7.4;
    const maxRy = 4.9;
    const spin = timeSec * 10.5 * dir;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const angle = t * turns * Math.PI * 2 + spin;
      const px = x + Math.cos(angle) * (t * maxRx);
      const py = y + Math.sin(angle) * (t * maxRy);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  });
}

const PIXEL_Z_GLYPHS: Record<"sm" | "md" | "lg", string[]> = {
  sm: [
    "XXXX",
    "..X.",
    ".X..",
    "X...",
    "XXXX"
  ],
  md: [
    "XXXXX",
    "...X.",
    "..X..",
    ".X...",
    "XXXXX"
  ],
  lg: [
    "XXXXXX",
    "....X.",
    "...X..",
    "..X...",
    ".X....",
    "X.....",
    "XXXXXX"
  ]
};

function drawPixelZ(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  variant: "sm" | "md" | "lg",
  color: string,
  alpha: number
): void {
  if (alpha <= 0.02) return;
  const rx = Math.round(x);
  const ry = Math.round(y);
  const rows = PIXEL_Z_GLYPHS[variant];

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  // Sombra 1px para contraste sobre papéis de parede claros ou escuros
  ctx.globalAlpha = alpha * 0.8;
  ctx.fillStyle = "#0b1020";
  for (let r = 0; r < rows.length; r++) {
    const line = rows[r];
    for (let c = 0; c < line.length; c++) {
      if (line[c] === "X") ctx.fillRect(rx + c + 1, ry + r + 1, 1, 1);
    }
  }

  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  for (let r = 0; r < rows.length; r++) {
    const line = rows[r];
    for (let c = 0; c < line.length; c++) {
      if (line[c] === "X") ctx.fillRect(rx + c, ry + r, 1, 1);
    }
  }
  ctx.restore();
}

/**
 * Cadeirinha ergonômica pixel-art desenhada ATRÁS do personagem no modo PC.
 * Assento na altura do quadril (`floorY - 18`), encosto até `floorY - 52` e apoios laterais em `floorY - 26`.
 */
export function drawDeskBack(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  outfit: OutfitKind
): void {
  const x = Math.round(cx);
  const y = Math.round(floorY);
  const isDigital = outfit === "digital";

  const accent = isDigital ? "#22d3ee" : "#f59e0b";
  const outline = "#10131d";
  const bodyDark = isDigital ? "#181e30" : "#251f29";
  const bodyMid = isDigital ? "#252f4a" : "#382f3e";
  const bodyLight = isDigital ? "#344266" : "#4d4154";
  const metal = "#2a3142";
  const metalHi = "#46516b";

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // Base 5-pontas com rodinhas tocando o floorY
  ctx.fillStyle = outline;
  ctx.fillRect(x - 16, y - 5, 32, 3);
  ctx.fillRect(x - 3, y - 16, 6, 12);
  ctx.fillStyle = metal;
  ctx.fillRect(x - 15, y - 4, 30, 2);
  ctx.fillRect(x - 2, y - 15, 4, 11);
  ctx.fillStyle = metalHi;
  ctx.fillRect(x - 1, y - 14, 1, 9);
  ctx.fillRect(x - 13, y - 4, 26, 1);

  // Rodinhas
  for (const wx of [x - 16, x - 2, x + 12]) {
    ctx.fillStyle = outline;
    ctx.fillRect(wx, y - 3, 4, 3);
    ctx.fillStyle = "#3b4359";
    ctx.fillRect(wx + 1, y - 2, 2, 1);
  }

  // Encosto ergonômico (y - 52 até y - 18) com abas laterais visíveis ao redor dos ombros
  ctx.fillStyle = outline;
  ctx.fillRect(x - 18, y - 53, 36, 6);
  ctx.fillRect(x - 22, y - 48, 44, 31);

  ctx.fillStyle = bodyDark;
  ctx.fillRect(x - 17, y - 52, 34, 5);
  ctx.fillRect(x - 21, y - 47, 42, 29);

  // Almofada central e destaque superior
  ctx.fillStyle = bodyMid;
  ctx.fillRect(x - 15, y - 51, 30, 32);
  ctx.fillStyle = bodyLight;
  ctx.fillRect(x - 14, y - 51, 28, 2);

  // Frisos luminosos/costura nas abas laterais do encosto
  ctx.fillStyle = accent;
  ctx.fillRect(x - 19, y - 45, 2, 21);
  ctx.fillRect(x + 17, y - 45, 2, 21);

  // Apoios de braço (em T) nas laterais do quadril
  for (const side of [-1, 1]) {
    const ax = side < 0 ? x - 25 : x + 19;
    const postX = side < 0 ? x - 23 : x + 20;
    ctx.fillStyle = outline;
    ctx.fillRect(postX, y - 24, 3, 8);
    ctx.fillRect(ax, y - 27, 6, 4);
    ctx.fillStyle = bodyLight;
    ctx.fillRect(ax + 1, y - 26, 4, 2);
    ctx.fillStyle = metal;
    ctx.fillRect(postX + 1, y - 23, 1, 6);
  }

  // Assento acolchoado exatamente na altura do quadril (floorY - 19 .. floorY - 14)
  ctx.fillStyle = outline;
  ctx.fillRect(x - 22, y - 19, 44, 6);
  ctx.fillStyle = bodyMid;
  ctx.fillRect(x - 21, y - 18, 42, 4);
  ctx.fillStyle = bodyLight;
  ctx.fillRect(x - 20, y - 18, 40, 1);
  ctx.fillStyle = accent;
  ctx.fillRect(x - 20, y - 15, 40, 1);

  ctx.restore();
}

/**
 * Mini escrivaninha pixel-art (tampo em `floorY - 29`) com notebook aberto EM CIMA DA MESA,
 * canequinha fumegante e mouse pad — resolvendo 100% o alinhamento das mãos no PC.
 */
export function drawDeskAndLaptop(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  outfit: OutfitKind,
  timeSec: number
): void {
  const x = Math.round(cx);
  const y = Math.round(floorY);
  const deskTopY = y - 29;
  const isDigital = outfit === "digital";

  const accent = isDigital ? "#22d3ee" : "#f59e0b";
  const glow = isDigital ? "rgba(34, 211, 238, 0.24)" : "rgba(245, 158, 11, 0.20)";

  const outline = "#0f121a";
  const topHi = isDigital ? "#3e4b6b" : "#8d5b3a";
  const topSurf = isDigital ? "#29334a" : "#6c4329";
  const frontLip = isDigital ? "#1b2233" : "#4d2f1c";
  const legBody = isDigital ? "#20273a" : "#3a2519";
  const legHi = isDigital ? "#333f5c" : "#593926";
  const panelBg = isDigital ? "#131826" : "#2c1b12";
  const panelTrim = isDigital ? "#1e263b" : "#3e2619";

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // Sombra sutil da mesa no chão
  ctx.fillStyle = "rgba(7, 9, 16, 0.32)";
  ctx.fillRect(x - 34, y - 1, 68, 2);

  // Painel frontal recuado sob o tampo (deixa os tênis aparecendo embaixo entre floorY - 9 e floorY!)
  ctx.fillStyle = outline;
  ctx.fillRect(x - 28, deskTopY + 5, 56, 15);
  ctx.fillStyle = panelBg;
  ctx.fillRect(x - 27, deskTopY + 5, 54, 13);
  ctx.fillStyle = panelTrim;
  ctx.fillRect(x - 25, deskTopY + 7, 50, 1);
  ctx.fillRect(x - 25, deskTopY + 15, 50, 1);

  // Pés firmes da escrivaninha até o floorY
  for (const lx of [x - 32, x + 27]) {
    ctx.fillStyle = outline;
    ctx.fillRect(lx, deskTopY + 5, 5, y - (deskTopY + 5));
    ctx.fillStyle = legBody;
    ctx.fillRect(lx + 1, deskTopY + 5, 3, y - (deskTopY + 5) - 1);
    ctx.fillStyle = legHi;
    ctx.fillRect(lx + 1, deskTopY + 6, 1, y - (deskTopY + 6) - 2);
    // Sapatinha do pé encostada no chão
    ctx.fillStyle = "#0b0e14";
    ctx.fillRect(lx - 1, y - 2, 7, 2);
  }

  // Tampo da escrivaninha (y = floorY - 29 .. floorY - 24)
  ctx.fillStyle = outline;
  ctx.fillRect(x - 35, deskTopY, 70, 6);
  ctx.fillStyle = topHi;
  ctx.fillRect(x - 34, deskTopY + 1, 68, 1);
  ctx.fillStyle = topSurf;
  ctx.fillRect(x - 34, deskTopY + 2, 68, 1);
  ctx.fillStyle = frontLip;
  ctx.fillRect(x - 34, deskTopY + 3, 68, 2);

  // Fita LED discreta sob a borda do tampo no modo Digital ou filete amadeirado no Casual
  ctx.fillStyle = isDigital ? "rgba(34, 211, 238, 0.55)" : "rgba(245, 158, 11, 0.25)";
  ctx.fillRect(x - 31, deskTopY + 4, 62, 1);

  // Mouse pad + mini mouse na lateral esquerda da mesa (fora do corpo do personagem)
  ctx.fillStyle = "#121622";
  ctx.fillRect(x - 31, deskTopY - 1, 11, 2);
  ctx.fillStyle = "#262e42";
  ctx.fillRect(x - 30, deskTopY - 1, 9, 1);
  ctx.fillStyle = outline;
  ctx.fillRect(x - 28, deskTopY - 4, 5, 3);
  ctx.fillStyle = "#3a4561";
  ctx.fillRect(x - 27, deskTopY - 3, 3, 2);
  ctx.fillStyle = accent;
  ctx.fillRect(x - 26, deskTopY - 3, 1, 1);

  // Canequinha de café pixel-art na lateral direita da mesa + vaporzinho animado
  const mugX = x + 21;
  ctx.fillStyle = outline;
  ctx.fillRect(mugX, deskTopY - 6, 7, 6);
  ctx.fillRect(mugX + 6, deskTopY - 5, 2, 4);
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(mugX + 1, deskTopY - 5, 5, 4);
  ctx.fillStyle = "#cbd5e1";
  ctx.fillRect(mugX + 4, deskTopY - 5, 2, 4);
  ctx.fillStyle = "#5c3317";
  ctx.fillRect(mugX + 1, deskTopY - 5, 5, 1);
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(mugX + 6, deskTopY - 4, 1, 2);
  // Vaporzinho suave subindo da caneca
  const steamPhase = (timeSec * 1.4) % 1;
  const steamAlpha = Math.sin(steamPhase * Math.PI) * 0.55;
  ctx.fillStyle = `rgba(226, 232, 240, ${steamAlpha.toFixed(3)})`;
  ctx.fillRect(mugX + 2 + Math.round(Math.sin(timeSec * 3.2) * 0.8), Math.round(deskTopY - 7 - steamPhase * 5), 1, 2);
  const steamPhase2 = (timeSec * 1.4 + 0.5) % 1;
  const steamAlpha2 = Math.sin(steamPhase2 * Math.PI) * 0.45;
  ctx.fillStyle = `rgba(226, 232, 240, ${steamAlpha2.toFixed(3)})`;
  ctx.fillRect(mugX + 4 - Math.round(Math.sin(timeSec * 2.8) * 0.8), Math.round(deskTopY - 7 - steamPhase2 * 5), 1, 2);

  // Reflexo luminoso suave da tela do notebook iluminando mãos e rosto (fade radial limpo sem corte retangular)
  const pulse = 0.72 + Math.sin(timeSec * 8.5) * 0.28;
  const glowR = 24;
  const grad = ctx.createRadialGradient(x, deskTopY - 12, 1, x, deskTopY - 14, glowR);
  grad.addColorStop(0, glow);
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.save();
  ctx.globalAlpha = pulse;
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, deskTopY - 14, glowR, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Notebook aberto apoiado EM CIMA DO TAMPO (`deskTopY = floorY - 29`)
  // Tampa traseira: `deskTopY - 10` (`floorY - 39`) até `deskTopY` (`floorY - 29`) — abaixo do queixo/rosto!
  const lapW = 28;
  const lapH = 10;
  const lx = x - Math.round(lapW / 2);
  const ly = deskTopY - lapH;

  // Base/teclado do notebook repousando no tampo
  ctx.fillStyle = outline;
  ctx.fillRect(lx - 2, deskTopY - 2, lapW + 4, 3);
  ctx.fillStyle = "#3e4863";
  ctx.fillRect(lx - 1, deskTopY - 1, lapW + 2, 1);

  // Tampa traseira da tela
  ctx.fillStyle = outline;
  ctx.fillRect(lx, ly, lapW, lapH);
  ctx.fillStyle = "#22293d";
  ctx.fillRect(lx + 1, ly + 1, lapW - 2, lapH - 2);
  ctx.fillStyle = "#394566";
  ctx.fillRect(lx + 2, ly + 1, lapW - 4, 1);
  ctx.fillStyle = "#181d2b";
  ctx.fillRect(lx + 1, ly + lapH - 2, lapW - 2, 1);

  // Logo luminoso central pixel-art
  ctx.fillStyle = accent;
  ctx.fillRect(x - 1, ly + 2, 2, 1);
  ctx.fillRect(x - 2, ly + 3, 4, 1);
  ctx.fillRect(x - 3, ly + 4, 6, 1);
  ctx.fillRect(x - 2, ly + 5, 4, 1);
  ctx.fillRect(x - 1, ly + 6, 2, 1);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(x - 1, ly + 4, 2, 1);

  // LED de status piscando suavemente
  ctx.fillStyle = Math.floor(timeSec * 5) % 2 === 0 ? "#4ade80" : "#166534";
  ctx.fillRect(lx + lapW - 4, ly + lapH - 3, 2, 1);

  ctx.restore();
}

/**
 * Alias mantido para compatibilidade retroativa — desenha a mini escrivaninha completa com notebook.
 */
export function drawPixelLaptop(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  outfit: OutfitKind,
  timeSec: number
): void {
  drawDeskAndLaptop(ctx, cx, floorY, outfit, timeSec);
}

/**
 * Cena de Devocional: mesinha baixa de madeira à frente-direita com Bíblia aberta em pixel-art,
 * linhas de texto sutis, fita marcadora carmesim/dourada e aura quentinha de leitura (sem tapar o rosto).
 */
export function drawDevotionalScene(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  timeSec: number
): void {
  const x = Math.round(cx);
  const y = Math.round(floorY);
  const bx = x + 25; // centro da mesinha à direita-frente (x + 7 .. x + 43 -> 100% dentro de 148px)
  const tableY = y - 21; // topo da mesinha em floorY - 21; Bíblia aberta chega a floorY - 30 (abaixo do queixo!)

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // Aura quentinha de leitura irradiando suavemente das páginas abertas (círculo radial sem recorte)
  const glowPulse = 0.5 + 0.5 * Math.sin(timeSec * 1.7);
  const auraR = 26 + glowPulse * 3;
  const auraGrad = ctx.createRadialGradient(bx, tableY - 7, 2, bx, tableY - 9, auraR);
  auraGrad.addColorStop(0, `rgba(254, 240, 168, ${(0.24 + glowPulse * 0.08).toFixed(3)})`);
  auraGrad.addColorStop(0.55, `rgba(245, 158, 11, ${(0.09 + glowPulse * 0.04).toFixed(3)})`);
  auraGrad.addColorStop(1, "rgba(245, 158, 11, 0)");
  ctx.fillStyle = auraGrad;
  ctx.beginPath();
  ctx.arc(bx, tableY - 9, auraR, 0, Math.PI * 2);
  ctx.fill();

  // Sombra da mesinha no chão
  ctx.fillStyle = "rgba(7, 9, 16, 0.30)";
  ctx.fillRect(bx - 17, y - 1, 34, 2);

  // Mesinha baixa de madeira (suporte de leitura)
  const woodOut = "#24140d";
  const woodDark = "#472919";
  const woodMid = "#693e25";
  const woodHi = "#8a5636";

  // Pernas + prateleirinha inferior
  for (const lx of [bx - 15, bx + 11]) {
    ctx.fillStyle = woodOut;
    ctx.fillRect(lx, tableY + 4, 4, y - (tableY + 4));
    ctx.fillStyle = woodDark;
    ctx.fillRect(lx + 1, tableY + 4, 2, y - (tableY + 4) - 1);
    ctx.fillStyle = woodMid;
    ctx.fillRect(lx + 1, tableY + 5, 1, y - (tableY + 5) - 2);
  }
  // Travessa inferior
  ctx.fillStyle = woodOut;
  ctx.fillRect(bx - 12, y - 8, 24, 3);
  ctx.fillStyle = woodMid;
  ctx.fillRect(bx - 11, y - 7, 22, 1);

  // Tampo da mesinha
  ctx.fillStyle = woodOut;
  ctx.fillRect(bx - 18, tableY, 36, 5);
  ctx.fillStyle = woodHi;
  ctx.fillRect(bx - 17, tableY + 1, 34, 1);
  ctx.fillStyle = woodMid;
  ctx.fillRect(bx - 17, tableY + 2, 34, 1);
  ctx.fillStyle = woodDark;
  ctx.fillRect(bx - 17, tableY + 3, 34, 1);

  // Bíblia aberta apoiada sobre a mesinha (bx - 15 .. bx + 15, y = tableY - 10 .. tableY + 1)
  const bookTop = tableY - 9;

  // Capa escura de couro bordô/espresso sob as páginas
  ctx.fillStyle = "#1c0e14";
  ctx.fillRect(bx - 16, bookTop + 2, 32, 9);
  ctx.fillStyle = "#451a2a";
  ctx.fillRect(bx - 15, bookTop + 3, 30, 7);
  // Cantoneiras douradas sutis
  ctx.fillStyle = "#eab308";
  ctx.fillRect(bx - 15, bookTop + 8, 2, 1);
  ctx.fillRect(bx + 13, bookTop + 8, 2, 1);

  // Espessura das páginas creme empilhadas na base
  ctx.fillStyle = "#d9c191";
  ctx.fillRect(bx - 14, bookTop + 7, 13, 2);
  ctx.fillRect(bx + 1, bookTop + 7, 13, 2);

  // Página esquerda aberta (levemente arqueada)
  ctx.fillStyle = "#fef6db";
  ctx.fillRect(bx - 14, bookTop, 13, 7);
  ctx.fillStyle = "#f5e3b3";
  ctx.fillRect(bx - 14, bookTop + 6, 13, 1);
  ctx.fillRect(bx - 2, bookTop + 1, 1, 6);

  // Página direita aberta (com leve animação periódica de brilho/folhear)
  const turnCycle = timeSec % 4.8;
  const pageLift = turnCycle < 0.55 ? Math.round(Math.sin((turnCycle / 0.55) * Math.PI)) : 0;
  ctx.fillStyle = "#fff8e4";
  ctx.fillRect(bx + 1, bookTop - pageLift, 13, 7 + pageLift);
  ctx.fillStyle = "#f5e3b3";
  ctx.fillRect(bx + 1, bookTop + 6, 13, 1);
  ctx.fillRect(bx + 1, bookTop + 1, 1, 6);

  // Lombada / vinco central entre as páginas
  ctx.fillStyle = "#b89660";
  ctx.fillRect(bx - 1, bookTop + 1, 2, 7);
  ctx.fillStyle = "#7a5c36";
  ctx.fillRect(bx, bookTop + 2, 1, 6);

  // Linhas de texto sutis nas duas páginas + capitular dourada/carmesim
  ctx.fillStyle = "#b91c1c";
  ctx.fillRect(bx - 12, bookTop + 1, 2, 2);
  ctx.fillStyle = "rgba(88, 60, 42, 0.52)";
  ctx.fillRect(bx - 9, bookTop + 1, 6, 1);
  ctx.fillRect(bx - 9, bookTop + 2, 5, 1);
  ctx.fillRect(bx - 12, bookTop + 4, 9, 1);
  ctx.fillRect(bx - 12, bookTop + 5, 7, 1);

  ctx.fillRect(bx + 3, bookTop + 1 - pageLift, 9, 1);
  ctx.fillRect(bx + 3, bookTop + 3 - pageLift, 8, 1);
  ctx.fillRect(bx + 3, bookTop + 4, 9, 1);
  ctx.fillRect(bx + 3, bookTop + 5, 6, 1);

  // Reflexo dourado suave deslizando na página
  if (turnCycle < 0.85) {
    const sweep = turnCycle / 0.85;
    const sx = Math.round(bx + 1 + sweep * 11);
    ctx.fillStyle = `rgba(254, 240, 138, ${(Math.sin(sweep * Math.PI) * 0.65).toFixed(3)})`;
    ctx.fillRect(sx, bookTop, 2, 6);
  }

  // Fita marcadora carmesim/dourada pendurada pela frente da mesinha com balanço calmo
  const sway = Math.round(Math.sin(timeSec * 1.4) * 0.9);
  ctx.fillStyle = "#991b1b";
  ctx.fillRect(bx - 1, tableY, 2, 4);
  ctx.fillStyle = "#dc2626";
  ctx.fillRect(bx - 1 + sway, tableY + 4, 2, 5);
  ctx.fillStyle = "#facc15";
  ctx.fillRect(bx - 1 + sway, tableY + 9, 2, 2);

  // Partículas douradas suaves de paz subindo da leitura
  for (let i = 0; i < 3; i++) {
    const p = (timeSec * 0.28 + i * 0.34) % 1;
    const alpha = Math.sin(p * Math.PI) * 0.72;
    const px = Math.round(bx - 8 + i * 8 + Math.sin(timeSec * 1.5 + i * 2) * 2.5);
    const py = Math.round(bookTop - 3 - p * 18);
    ctx.fillStyle = `rgba(254, 240, 138, ${alpha.toFixed(3)})`;
    ctx.fillRect(px, py, i === 1 ? 2 : 1, i === 1 ? 2 : 1);
  }

  ctx.restore();
}

/**
 * Cena de Oração: aura quente/dourada serena pulsando lentamente + Bíblia fechada com cruz dourada
 * pixel-art repousando sobre uma almofadinha ao lado direito do personagem.
 */
export function drawPrayerScene(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  timeSec: number
): void {
  const x = Math.round(cx);
  const y = Math.round(floorY);
  const breath = 0.5 + 0.5 * Math.sin(timeSec * 1.35);

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // Aura quente/dourada serena em respiração calma (centrada sem cortar nos limites de 148x148)
  const auraR = 42 + breath * 4.5;
  const auraGrad = ctx.createRadialGradient(x, y - 44, 4, x, y - 44, auraR);
  auraGrad.addColorStop(0, `rgba(254, 243, 199, ${(0.20 + breath * 0.09).toFixed(3)})`);
  auraGrad.addColorStop(0.5, `rgba(251, 191, 36, ${(0.11 + breath * 0.05).toFixed(3)})`);
  auraGrad.addColorStop(1, "rgba(251, 191, 36, 0)");
  ctx.fillStyle = auraGrad;
  ctx.beginPath();
  ctx.arc(x, y - 44, auraR, 0, Math.PI * 2);
  ctx.fill();

  // Brilho suave difuso vindo de cima (sem contorno duro)
  const topGlow = ctx.createRadialGradient(x, y - 70, 2, x, y - 70, 22 + breath * 3);
  topGlow.addColorStop(0, `rgba(254, 249, 195, ${(0.18 + breath * 0.10).toFixed(3)})`);
  topGlow.addColorStop(1, "rgba(254, 249, 195, 0)");
  ctx.fillStyle = topGlow;
  ctx.beginPath();
  ctx.arc(x, y - 70, 22 + breath * 3, 0, Math.PI * 2);
  ctx.fill();

  // Pontinhos dourados de paz flutuando devagar
  for (let i = 0; i < 4; i++) {
    const p = (timeSec * 0.22 + i * 0.25) % 1;
    const alpha = Math.sin(p * Math.PI) * 0.65;
    const side = i % 2 === 0 ? -1 : 1;
    const mx = Math.round(x + side * (17 + (i >= 2 ? 7 : 0)) + Math.sin(timeSec * 1.1 + i * 1.7) * 3);
    const my = Math.round(y - 14 - p * 58);
    ctx.fillStyle = `rgba(254, 240, 138, ${alpha.toFixed(3)})`;
    ctx.fillRect(mx, my, i === 0 || i === 3 ? 2 : 1, i === 0 || i === 3 ? 2 : 1);
  }

  // Almofadinha de veludo + Bíblia fechada com cruz dourada ao lado direito (x + 18 .. x + 42)
  const bx = x + 30;

  // Sombra da almofada no chão
  ctx.fillStyle = "rgba(7, 9, 16, 0.34)";
  ctx.fillRect(bx - 13, y - 1, 26, 2);

  // Almofada baixa acolchoada
  ctx.fillStyle = "#191224";
  ctx.fillRect(bx - 12, y - 6, 24, 6);
  ctx.fillStyle = "#3a2752";
  ctx.fillRect(bx - 11, y - 5, 22, 4);
  ctx.fillStyle = "#523873";
  ctx.fillRect(bx - 10, y - 5, 20, 1);
  // Borlas douradas nas pontinhas da almofada
  ctx.fillStyle = "#eab308";
  ctx.fillRect(bx - 13, y - 4, 2, 2);
  ctx.fillRect(bx + 11, y - 4, 2, 2);

  // Bíblia fechada em capa dura sobre a almofada (bx - 10 .. bx + 10, y - 18 .. y - 5)
  const bLeft = bx - 10;
  const bTop = y - 18;
  ctx.fillStyle = "#1b0e15";
  ctx.fillRect(bLeft, bTop, 20, 13);

  // Lombada arredondada à esquerda com filetes dourados
  ctx.fillStyle = "#2d111d";
  ctx.fillRect(bLeft + 1, bTop + 1, 3, 11);
  ctx.fillStyle = "#d97706";
  ctx.fillRect(bLeft + 1, bTop + 3, 3, 1);
  ctx.fillRect(bLeft + 1, bTop + 9, 3, 1);

  // Capa principal bordô/couro escuro
  ctx.fillStyle = "#4c1d2f";
  ctx.fillRect(bLeft + 4, bTop + 1, 15, 9);
  ctx.fillStyle = "#662840";
  ctx.fillRect(bLeft + 4, bTop + 1, 15, 1);

  // Bloco dourado/creme das folhas na borda inferior
  ctx.fillStyle = "#f5e1a4";
  ctx.fillRect(bLeft + 4, bTop + 10, 15, 2);
  ctx.fillStyle = "#d4af37";
  ctx.fillRect(bLeft + 4, bTop + 11, 15, 1);

  // Pontinha da fita marcadora carmesim aparecendo embaixo
  ctx.fillStyle = "#dc2626";
  ctx.fillRect(bLeft + 14, bTop + 11, 2, 3);

  // Cruz dourada pixel-art nítida centralizada na capa
  const crossX = bLeft + 11;
  const crossY = bTop + 2;
  ctx.fillStyle = "#b45309";
  ctx.fillRect(crossX, crossY + 1, 2, 7);
  ctx.fillRect(crossX - 2, crossY + 3, 6, 2);
  ctx.fillStyle = "#facc15";
  ctx.fillRect(crossX, crossY, 2, 7);
  ctx.fillRect(crossX - 2, crossY + 2, 6, 2);
  ctx.fillStyle = "#fef9c3";
  ctx.fillRect(crossX, crossY, 1, 2);
  ctx.fillRect(crossX - 1, crossY + 2, 2, 1);

  ctx.restore();
}

/**
 * Fundo da caminha pixel-art (moldura madeira escura, cabeceira com detalhes entalhados e travesseiro fofo).
 * Projetada para o personagem ficar em `(cx, floorY)` com pose `MOV_POSE.shut` (cabeça centrada no travesseiro em `floorY - 69 .. floorY - 37`).
 */
export function drawBedBack(ctx: CanvasRenderingContext2D, cx: number, floorY: number): void {
  const x = Math.round(cx);
  const y = Math.round(floorY);

  const woodOut = "#1a0f0a";
  const woodDark = "#3b2215";
  const woodMid = "#543220";
  const woodHi = "#73462e";

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // Sombra da caminha no chão
  ctx.fillStyle = "rgba(7, 9, 16, 0.36)";
  ctx.fillRect(x - 39, y - 1, 78, 2);

  // Cabeceira de madeira escura (x - 36 .. x + 36, y - 80 .. y - 8)
  ctx.fillStyle = woodOut;
  ctx.fillRect(x - 36, y - 80, 72, 72);
  // Postes laterais com ponteiras arredondadas subindo até y - 83
  ctx.fillRect(x - 37, y - 83, 6, 76);
  ctx.fillRect(x + 31, y - 83, 6, 76);

  ctx.fillStyle = woodMid;
  ctx.fillRect(x - 35, y - 79, 70, 70);
  ctx.fillRect(x - 36, y - 82, 4, 74);
  ctx.fillRect(x + 32, y - 82, 4, 74);

  // Destaque superior da cabeceira e das ponteiras
  ctx.fillStyle = woodHi;
  ctx.fillRect(x - 35, y - 79, 70, 2);
  ctx.fillRect(x - 36, y - 82, 4, 2);
  ctx.fillRect(x + 32, y - 82, 4, 2);

  // Painel rebaixado entalhado na cabeceira
  ctx.fillStyle = woodDark;
  ctx.fillRect(x - 29, y - 75, 58, 12);
  ctx.fillStyle = woodOut;
  ctx.fillRect(x - 29, y - 75, 58, 1);

  // Base do colchão atrás do travesseiro
  ctx.fillStyle = "#cbd5e1";
  ctx.fillRect(x - 33, y - 66, 66, 56);
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(x - 32, y - 65, 64, 54);

  // Travesseiro fofo centralizado atrás da cabeça (x - 27 .. x + 27, y - 69 .. y - 37)
  ctx.fillStyle = "#64748b";
  ctx.fillRect(x - 26, y - 69, 52, 32);
  ctx.fillRect(x - 28, y - 67, 56, 28);

  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(x - 25, y - 68, 50, 30);
  ctx.fillRect(x - 27, y - 66, 54, 26);

  // Sombreamento macio do travesseiro + leve afundado onde a cabeça repousa
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(x - 26, y - 42, 52, 3);
  ctx.fillRect(x - 27, y - 45, 3, 5);
  ctx.fillRect(x + 24, y - 45, 3, 5);
  ctx.fillStyle = "#dbe4f0";
  ctx.fillRect(x - 12, y - 63, 24, 16);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(x - 24, y - 67, 48, 2);

  ctx.restore();
}

/**
 * Frente da caminha pixel-art: cobertor macio com dobra branca cobrindo o corpo a partir do queixo (`floorY - 38`)
 * com leve respiração + peseira de madeira + letras `Z z z` pixeladas flutuando suavemente.
 */
export function drawBedFront(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  outfit: OutfitKind,
  timeSec: number
): void {
  const x = Math.round(cx);
  const y = Math.round(floorY);
  const isDigital = outfit === "digital";

  // Respiração bem calminha subindo e descendo a dobra do cobertor
  const breathPx = Math.round(Math.sin(timeSec * 1.65) * 0.9);
  const cuffTop = y - 38 + breathPx;

  const blanketOut = "#10192b";
  const blanketDark = isDigital ? "#162d52" : "#25355c";
  const blanketMid = isDigital ? "#1f4378" : "#354d85";
  const blanketHi = isDigital ? "#2c5ba0" : "#4a67ab";
  const blanketTrim = isDigital ? "#38bdf8" : "#fbbf24";

  const woodOut = "#1a0f0a";
  const woodDark = "#3b2215";
  const woodMid = "#543220";
  const woodHi = "#73462e";

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // Cobertor principal (x - 34 .. x + 34, cobrindo corpo/pernas do queixo até a peseira)
  ctx.fillStyle = blanketOut;
  ctx.fillRect(x - 35, cuffTop, 70, y - 9 - cuffTop);
  ctx.fillStyle = blanketMid;
  ctx.fillRect(x - 34, cuffTop + 5, 68, y - 10 - (cuffTop + 5));

  // Dobrinha/sombra drapeada nas bordas laterais do colchão
  ctx.fillStyle = blanketDark;
  ctx.fillRect(x - 34, cuffTop + 5, 5, y - 10 - (cuffTop + 5));
  ctx.fillRect(x + 29, cuffTop + 5, 5, y - 10 - (cuffTop + 5));

  // Volume acolchoado central (costuras verticais suaves do edredom)
  ctx.fillStyle = blanketHi;
  ctx.fillRect(x - 24, cuffTop + 7, 14, y - 14 - (cuffTop + 7));
  ctx.fillRect(x - 6, cuffTop + 7, 12, y - 14 - (cuffTop + 7));
  ctx.fillRect(x + 10, cuffTop + 7, 14, y - 14 - (cuffTop + 7));

  // Filete decorativo costurado no edredom
  ctx.fillStyle = blanketTrim;
  ctx.fillRect(x - 33, cuffTop + 7, 66, 1);

  // Dobra macia do lençol branco logo abaixo do queixo
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(x - 34, cuffTop + 1, 68, 2);
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(x - 34, cuffTop + 3, 68, 2);
  ctx.fillStyle = "#94a3b8";
  ctx.fillRect(x - 34, cuffTop + 5, 68, 1);

  // Peseira de madeira escura + painel inferior cobrindo os pés por completo até o chão
  ctx.fillStyle = woodOut;
  ctx.fillRect(x - 37, y - 13, 74, 13);
  ctx.fillRect(x - 37, y - 15, 6, 15);
  ctx.fillRect(x + 31, y - 15, 6, 15);

  ctx.fillStyle = woodMid;
  ctx.fillRect(x - 36, y - 12, 72, 7);
  ctx.fillRect(x - 36, y - 14, 4, 13);
  ctx.fillRect(x + 32, y - 14, 4, 13);

  ctx.fillStyle = woodHi;
  ctx.fillRect(x - 36, y - 12, 72, 1);
  ctx.fillRect(x - 36, y - 14, 4, 2);
  ctx.fillRect(x + 32, y - 14, 4, 2);

  // Saia / base recuada de madeira escura sob a peseira (esconde 100% os tênis sob a cama)
  ctx.fillStyle = woodDark;
  ctx.fillRect(x - 31, y - 6, 62, 5);
  ctx.fillStyle = "#24140c";
  ctx.fillRect(x - 31, y - 3, 62, 2);

  // Letras `Z z z` pixeladas nítidas flutuando suavemente para cima a partir da cabeça
  const zColor = isDigital ? "#bae6fd" : "#fef3c7";
  const zVariants: Array<"sm" | "md" | "lg"> = ["sm", "md", "lg"];
  for (let i = 0; i < 3; i++) {
    const p = (timeSec * 0.34 + i / 3) % 1;
    const alpha = Math.sin(p * Math.PI);
    const zx = x + 17 + p * 16 + Math.sin(p * Math.PI * 2 + i) * 2.5;
    const zy = y - 64 - p * 34;
    drawPixelZ(ctx, zx, zy, zVariants[i], zColor, alpha * 0.92);
  }

  ctx.restore();
}

/**
 * Coraçãozinho pixel-art fofo (11x10px) para feedback de carinho na cabeça.
 */
export function drawPetHeart(ctx: CanvasRenderingContext2D, cx: number, y: number, alpha: number): void {
  const clamped = Math.max(0, Math.min(1, alpha));
  if (clamped <= 0.01) return;

  const ox = Math.round(cx) - 5;
  const oy = Math.round(y) - 5;

  // Matriz 11x10: . = vazio, O = contorno vinho, R = rosa vibrante, L = rosa claro, H = brilho
  const grid = [
    "..OO...OO..",
    ".ORRO.ORRO.",
    "ORHHROORRLO",
    "ORHLRRRRLRO",
    "ORRRRRRRRRO",
    ".ORRRRRRRO.",
    "..ORRRRRO..",
    "...ORRRO...",
    "....ORO....",
    ".....O....."
  ];
  const palette: Record<string, string> = {
    O: "#4c0519",
    R: "#f43f5e",
    L: "#fb7185",
    H: "#ffe4e6"
  };

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = clamped;
  for (let row = 0; row < grid.length; row++) {
    const line = grid[row];
    for (let col = 0; col < line.length; col++) {
      const ch = line[col];
      const color = palette[ch];
      if (color) {
        ctx.fillStyle = color;
        ctx.fillRect(ox + col, oy + row, 1, 1);
      }
    }
  }
  ctx.restore();
}

/**
 * Gotinhas de suor e faíscas de agitação saindo quando o usuário chacoalha o personagem forte.
 */
export function drawSweatDrops(
  ctx: CanvasRenderingContext2D,
  cx: number,
  topY: number,
  timeSec: number,
  intensity: number
): void {
  const power = Math.max(0, Math.min(1, intensity));
  if (power <= 0.05) return;

  const x = Math.round(cx);
  const y = Math.round(topY);

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  const drops = [
    { side: -1, phaseOffset: 0.0, yBase: 6, spread: 14, arc: 8 },
    { side: 1, phaseOffset: 0.25, yBase: 8, spread: 15, arc: 9 },
    { side: -1, phaseOffset: 0.52, yBase: 16, spread: 12, arc: 6 },
    { side: 1, phaseOffset: 0.77, yBase: 14, spread: 13, arc: 7 }
  ];

  for (const d of drops) {
    const p = (timeSec * 2.3 + d.phaseOffset) % 1;
    const alpha = Math.sin(p * Math.PI) * power;
    if (alpha <= 0.05) continue;

    const dx = Math.round(x + d.side * (16 + p * d.spread));
    const dy = Math.round(y + d.yBase - Math.sin(p * Math.PI) * d.arc + p * p * 11);

    ctx.globalAlpha = Math.min(1, alpha);
    // Gotinha pixel-art 4x5 com contorno azul-escuro, corpo ciano e ponto de brilho branco
    ctx.fillStyle = "#0c4a6e";
    ctx.fillRect(dx + 1, dy, 2, 1);
    ctx.fillRect(dx, dy + 1, 4, 3);
    ctx.fillRect(dx + 1, dy + 4, 2, 1);
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(dx + 1, dy + 1, 2, 3);
    ctx.fillStyle = "#e0f2fe";
    ctx.fillRect(dx + 1, dy + 2, 1, 1);
  }

  // Faíscas / linhas de agitação quando o chacoalhão fica bem forte
  if (power >= 0.45) {
    const sparkAlpha = Math.min(1, (power - 0.35) * 1.4);
    const blink = Math.floor(timeSec * 14) % 2 === 0;
    ctx.globalAlpha = sparkAlpha;
    ctx.fillStyle = "#fef08a";
    if (blink) {
      ctx.fillRect(x - 24, y + 1, 4, 1);
      ctx.fillRect(x - 22, y - 1, 2, 1);
      ctx.fillRect(x + 21, y + 3, 4, 1);
      ctx.fillRect(x + 22, y + 5, 2, 1);
    } else {
      ctx.fillRect(x - 25, y + 11, 3, 1);
      ctx.fillRect(x + 22, y - 2, 3, 1);
      ctx.fillRect(x + 20, y - 4, 2, 1);
    }
  }

  ctx.restore();
}

const PIXEL_DIGITS_4X7: Record<string, string[]> = {
  "0": ["XXXX", "X..X", "X..X", "X..X", "X..X", "X..X", "XXXX"],
  "1": ["..X.", ".XX.", "..X.", "..X.", "..X.", "..X.", ".XXX"],
  "2": ["XXXX", "...X", "...X", "XXXX", "X...", "X...", "XXXX"],
  "3": ["XXXX", "...X", "...X", ".XXX", "...X", "...X", "XXXX"],
  "4": ["X..X", "X..X", "X..X", "XXXX", "...X", "...X", "...X"],
  "5": ["XXXX", "X...", "X...", "XXXX", "...X", "...X", "XXXX"],
  "6": ["XXXX", "X...", "X...", "XXXX", "X..X", "X..X", "XXXX"],
  "7": ["XXXX", "...X", "...X", "..X.", "..X.", ".X..", ".X.."],
  "8": ["XXXX", "X..X", "X..X", "XXXX", "X..X", "X..X", "XXXX"],
  "9": ["XXXX", "X..X", "X..X", "XXXX", "...X", "...X", "XXXX"],
  ":": ["..", "..", "X.", "..", "X.", "..", ".."]
};

const PIXEL_MINI_3X5: Record<string, string[]> = {
  F: ["XXX", "X..", "XX.", "X..", "X.."],
  O: ["XXX", "X.X", "X.X", "X.X", "XXX"],
  C: ["XXX", "X..", "X..", "X..", "XXX"],
  P: ["XXX", "X.X", "XXX", "X..", "X.."],
  A: [".X.", "X.X", "XXX", "X.X", "X.X"],
  U: ["X.X", "X.X", "X.X", "X.X", "XXX"],
  S: ["XXX", "X..", "XXX", "..X", "XXX"],
  "0": ["XXX", "X.X", "X.X", "X.X", "XXX"],
  "1": [".X.", "XX.", ".X.", ".X.", "XXX"],
  "2": ["XXX", "..X", "XXX", "X..", "XXX"],
  "3": ["XXX", "..X", "XXX", "..X", "XXX"],
  "4": ["X.X", "X.X", "XXX", "..X", "..X"],
  "5": ["XXX", "X..", "XXX", "..X", "XXX"],
  "6": ["XXX", "X..", "XXX", "X.X", "XXX"],
  "7": ["XXX", "..X", "..X", ".X.", ".X."],
  "8": ["XXX", "X.X", "XXX", "X.X", "XXX"],
  "9": ["XXX", "X.X", "XXX", "..X", "XXX"],
  ":": [".", "X", ".", "X", "."]
};

function drawPixelWord3x5(
  ctx: CanvasRenderingContext2D,
  text: string,
  startX: number,
  startY: number,
  scale: number,
  color: string
): void {
  let cursorX = Math.round(startX);
  const y = Math.round(startY);
  ctx.fillStyle = color;
  for (const ch of text) {
    const glyph = PIXEL_MINI_3X5[ch];
    if (!glyph) {
      cursorX += 2 * scale;
      continue;
    }
    for (let r = 0; r < glyph.length; r++) {
      const row = glyph[r];
      for (let c = 0; c < row.length; c++) {
        if (row[c] === "X") {
          ctx.fillRect(cursorX + c * scale, y + r * scale, scale, scale);
        }
      }
    }
    cursorX += (glyph[0].length + 1) * scale;
  }
}

/**
 * Cena do Modo Estudo: pilhinha de livros ao lado esquerdo + plaquinha luminosa erguida
 * na mão direita do Mini-vnz1nxz (posicionado com localXShift = -22) mostrando cronômetro
 * progressivo nítido (`00:00` ou `H:MM:SS`) com LED verde (foco) / âmbar (pausa).
 */
export function drawStudyScene(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  outfit: OutfitKind,
  elapsedSec: number,
  paused: boolean,
  timeSec: number
): void {
  const x = Math.round(cx);
  const y = Math.round(floorY);
  const isDigital = outfit === "digital";
  const accent = paused ? "#f59e0b" : isDigital ? "#22d3ee" : "#38bdf8";
  const ledColor = paused ? "#fbbf24" : "#22c55e";

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // 1) Pilhinha fofa de 2 livros aos pés (lado esquerdo: x - 62 .. x - 40 -> 12..34 em 148px)
  const bx = x - 51;
  ctx.fillStyle = "rgba(7, 9, 16, 0.34)";
  ctx.fillRect(bx - 11, y - 1, 22, 2);

  // Livro inferior (azul marinho)
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(bx - 10, y - 7, 20, 6);
  ctx.fillStyle = "#1d4ed8";
  ctx.fillRect(bx - 9, y - 6, 18, 4);
  ctx.fillStyle = "#3b82f6";
  ctx.fillRect(bx - 9, y - 6, 18, 1);
  ctx.fillStyle = "#fef3c7";
  ctx.fillRect(bx - 6, y - 4, 14, 2);

  // Livro superior (bordô com marcador dourado)
  ctx.fillStyle = "#1c0e14";
  ctx.fillRect(bx - 8, y - 12, 17, 6);
  ctx.fillStyle = "#9f1239";
  ctx.fillRect(bx - 7, y - 11, 15, 4);
  ctx.fillStyle = "#e11d48";
  ctx.fillRect(bx - 7, y - 11, 15, 1);
  ctx.fillStyle = "#fef3c7";
  ctx.fillRect(bx - 5, y - 9, 12, 2);
  ctx.fillStyle = "#facc15";
  ctx.fillRect(bx + 5, y - 8, 2, 4);

  // 2) Plaquinha erguida na mão erguida (lado direito com flip=true) com leve respiração vertical
  const bob = paused ? 0 : Math.round(Math.sin(timeSec * 2.4) * 1);
  const boardW = 68;
  const boardH = 32;
  const boardX = x - 3; // x = 71..139 (bem alinhada sobre a mão erguida em x ~ 71!)
  const boardY = y - 82 + bob; // y = 56..88 (acima da mão em y ~ 98..106!)

  // Haste de madeira saindo exatamente da palma da mão erguida do sprite (x = 70..73, y = 87..105)
  const handleX = x - 3; // x = 71 (encaixe exato na mão erguida!)
  ctx.fillStyle = "#1e120b";
  ctx.fillRect(handleX - 1, boardY + boardH - 2, 5, 20);
  ctx.fillStyle = "#8a5a36";
  ctx.fillRect(handleX, boardY + boardH - 1, 3, 18);
  ctx.fillStyle = "#b57b4e";
  ctx.fillRect(handleX, boardY + boardH - 1, 1, 17);
  // Dedinho/punho sutil por cima da haste para parecer que a mão do sprite está abraçando o cabo
  ctx.fillStyle = "#7a4d34";
  ctx.fillRect(handleX - 1, y - 41 + bob, 5, 1);
  ctx.fillStyle = "#c98b63";
  ctx.fillRect(handleX - 1, y - 40 + bob, 5, 3);
  ctx.fillStyle = "#e0a57c";
  ctx.fillRect(handleX, y - 40 + bob, 3, 1);

  // Brilho suave ao redor da plaquinha
  const glowR = 34;
  const glowGrad = ctx.createRadialGradient(
    boardX + boardW / 2,
    boardY + boardH / 2,
    4,
    boardX + boardW / 2,
    boardY + boardH / 2,
    glowR
  );
  glowGrad.addColorStop(0, paused ? "rgba(245, 158, 11, 0.16)" : "rgba(34, 211, 238, 0.16)");
  glowGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = glowGrad;
  ctx.beginPath();
  ctx.arc(boardX + boardW / 2, boardY + boardH / 2, glowR, 0, Math.PI * 2);
  ctx.fill();

  // Moldura externa escura + filete colorido + visor escuro de alto contraste
  ctx.fillStyle = "#090d16";
  ctx.fillRect(boardX, boardY, boardW, boardH);
  ctx.fillStyle = accent;
  ctx.fillRect(boardX + 1, boardY + 1, boardW - 2, boardH - 2);
  ctx.fillStyle = "#0b1120";
  ctx.fillRect(boardX + 2, boardY + 2, boardW - 4, boardH - 4);
  // Linha sutil de topo do display
  ctx.fillStyle = "#172038";
  ctx.fillRect(boardX + 2, boardY + 2, boardW - 4, 9);

  // LED piscando + rótulo FOCO / PAUSA
  const blinkOn = paused ? Math.floor(timeSec * 2) % 2 === 0 : Math.floor(timeSec * 2) % 2 === 0;
  ctx.fillStyle = blinkOn ? ledColor : paused ? "#78350f" : "#14532d";
  ctx.fillRect(boardX + 5, boardY + 5, 3, 3);
  if (blinkOn) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(boardX + 5, boardY + 5, 1, 1);
  }
  drawPixelWord3x5(ctx, paused ? "PAUSA" : "FOCO", boardX + 12, boardY + 4, 1, paused ? "#fcd34d" : "#93c5fd");

  // Cronômetro nítido centralizado no visor
  const clockText = formatStudyClock(elapsedSec);
  const colonVisible = paused || Math.floor(timeSec * 2) % 2 === 0;

  if (clockText.length <= 5) {
    // MM:SS em dígitos grandes 4x7 escala 2x (cada dígito 8x14px -> super legível!)
    const scale = 2;
    const stepDigit = 10; // 8px + 2px espaço
    const stepColon = 4; // 2px + 2px espaço
    const totalW = 4 * stepDigit + stepColon - 2; // 42px
    let drawX = boardX + Math.floor((boardW - totalW) / 2);
    const drawY = boardY + 14;

    for (const ch of clockText) {
      if (ch === ":") {
        if (colonVisible) {
          ctx.fillStyle = accent;
          ctx.fillRect(drawX, drawY + 3, 2, 2);
          ctx.fillRect(drawX, drawY + 9, 2, 2);
        }
        drawX += stepColon;
        continue;
      }
      const glyph = PIXEL_DIGITS_4X7[ch];
      if (!glyph) continue;
      // Sombra sutil 1px para contraste extra
      ctx.fillStyle = paused ? "#451a03" : "#083344";
      for (let r = 0; r < glyph.length; r++) {
        for (let c = 0; c < glyph[r].length; c++) {
          if (glyph[r][c] === "X") {
            ctx.fillRect(drawX + c * scale + 1, drawY + r * scale + 1, scale, scale);
          }
        }
      }
      ctx.fillStyle = paused ? "#fef3c7" : "#f8fafc";
      for (let r = 0; r < glyph.length; r++) {
        for (let c = 0; c < glyph[r].length; c++) {
          if (glyph[r][c] === "X") {
            ctx.fillRect(drawX + c * scale, drawY + r * scale, scale, scale);
          }
        }
      }
      drawX += stepDigit;
    }
  } else {
    // H:MM:SS ou HH:MM:SS em 3x5 escala 2x (ou 1x se >7 chars) para caber folgado nos 64px internos
    const scale = clockText.length <= 7 ? 2 : 1;
    const textW =
      clockText.split("").reduce((acc, ch) => acc + ((ch === ":" ? 1 : 3) + 1) * scale, 0) - scale;
    const startX = boardX + Math.floor((boardW - textW) / 2);
    const startY = boardY + (scale === 2 ? 16 : 19);
    const rendered = colonVisible ? clockText : clockText.replace(/:/g, " ");
    drawPixelWord3x5(ctx, rendered, startX, startY, scale, paused ? "#fef3c7" : "#f8fafc");
  }

  ctx.restore();
}

export type StolenMousePhase = "grab" | "carry" | "escaped" | "done";

export interface StolenMouseDrawOpts {
  cx: number;
  floorY: number;
  liftPx: number;
  tilt: number;
  scaleX: number;
  scaleY: number;
  dir: 1 | -1;
  outfit: OutfitKind;
  phase: StolenMousePhase;
  phaseElapsedSec: number;
  stride: number;
  timeSec: number;
  isNullSignal?: boolean;
}

/**
 * Desenha um mini mouse de computador pixel-art (15x10) com rodinha iluminada,
 * mini ponteiro de seta preso e cabinho flexível balançando ao vento.
 * Coordenadas relativas ao centro do mouse (0, 0), orientado para a direita (+X).
 */
function drawPixelMouseWithCable(
  ctx: CanvasRenderingContext2D,
  outfit: OutfitKind,
  timeSec: number,
  showCable: boolean,
  showSparkle: boolean
): void {
  const isDigital = outfit === "digital";
  const accent = isDigital ? "#22d3ee" : "#f59e0b";

  // Cabinho escuro balançando para trás (-X) no ritmo da corrida
  if (showCable) {
    ctx.fillStyle = "#111622";
    for (let i = 0; i < 9; i++) {
      const cx = -8 - i * 1.8;
      const cy = 1 + Math.sin(timeSec * 19 - i * 0.72) * (1.2 + i * 0.35) + i * 0.25;
      ctx.fillRect(Math.round(cx), Math.round(cy), 2, 2);
    }
    ctx.fillStyle = "#475569";
    for (let i = 0; i < 7; i += 2) {
      const cx = -9 - i * 1.8;
      const cy = 1 + Math.sin(timeSec * 19 - i * 0.72) * (1.2 + i * 0.35) + i * 0.25;
      ctx.fillRect(Math.round(cx), Math.round(cy), 1, 1);
    }
  }

  // Contorno externo do corpo ergonômico do mouse (x = -7..+7, y = -5..+5)
  ctx.fillStyle = "#0b0f19";
  ctx.fillRect(-6, -5, 12, 10);
  ctx.fillRect(-7, -4, 14, 8);
  ctx.fillRect(-8, -2, 16, 5);

  // Casca principal clara (alto contraste sobre a roupa escura)
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(-6, -4, 12, 7);
  ctx.fillRect(-7, -2, 14, 4);

  // Brilho superior e sombra inferior arredondada
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(-5, -4, 10, 2);
  ctx.fillStyle = "#94a3b8";
  ctx.fillRect(-6, 2, 12, 2);
  ctx.fillRect(-7, 1, 2, 1);
  ctx.fillRect(5, 1, 2, 1);

  // Divisória frontal dos botões (lado direito = frente do mouse)
  ctx.fillStyle = "#334155";
  ctx.fillRect(1, -4, 1, 7);
  ctx.fillRect(2, -1, 5, 1);

  // Rodinha scroll luminosa + LED lateral
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(3, -3, 3, 2);
  ctx.fillStyle = accent;
  ctx.fillRect(4, -3, 2, 2);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(4, -3, 1, 1);

  // Fita LED sutil na traseira
  ctx.fillStyle = accent;
  ctx.fillRect(-6, 0, 2, 1);

  // Mini setinha de cursor branca grudada na frente/topo do mouse (deixa óbvio na hora!)
  const px = 6;
  const py = -10;
  ctx.fillStyle = "#0b0f19";
  ctx.fillRect(px, py, 2, 8);
  ctx.fillRect(px + 2, py + 1, 1, 6);
  ctx.fillRect(px + 3, py + 2, 1, 5);
  ctx.fillRect(px + 4, py + 3, 2, 3);
  ctx.fillRect(px + 3, py + 6, 2, 3);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(px + 1, py + 1, 1, 5);
  ctx.fillRect(px + 2, py + 2, 1, 4);
  ctx.fillRect(px + 3, py + 3, 1, 2);
  ctx.fillRect(px + 4, py + 4, 1, 1);

  if (showSparkle) {
    const blink = Math.floor(timeSec * 14) % 2 === 0;
    ctx.fillStyle = blink ? "#fef08a" : accent;
    ctx.fillRect(-10, -7, 2, 1);
    ctx.fillRect(9, -6, 2, 1);
    ctx.fillRect(10, 2, 2, 1);
  }
}

/**
 * Desenha o braço dobrado e a mãozinha por cima do mouse para o efeito real
 * de sair correndo com o mouse preso firme embaixo do braço.
 * - Casual: manga curta creme (#efe9dc) no ombro + braço de pele natural (#c98b63/#e0a57c)
 * - Digital: manga longa de moletom grafite (#272530/#3a3647) com detalhe roxo/ciano + mãozinha
 */
function drawUnderArmSleeveAndHand(
  ctx: CanvasRenderingContext2D,
  outfit: OutfitKind,
  mouseX: number,
  mouseY: number,
  isNullSignal: boolean
): void {
  const isDigital = outfit === "digital";
  const outline = "#141018";
  const sx = Math.round(mouseX - 8);
  const sy = Math.round(mouseY - 7);
  const fx = Math.round(mouseX - 6);
  const fy = Math.round(mouseY - 1);
  const hx = Math.round(mouseX + 3);
  const hy = Math.round(mouseY - 1);

  if (isNullSignal) {
    // Braço robótico fino do Null Signal
    ctx.fillStyle = outline;
    ctx.fillRect(sx - 1, sy, 5, 8);
    ctx.fillRect(fx, fy - 1, 10, 5);
    ctx.fillStyle = "#2b2b38";
    ctx.fillRect(sx, sy + 1, 3, 6);
    ctx.fillRect(fx + 1, fy, 8, 3);
    ctx.fillStyle = "#3f3f52";
    ctx.fillRect(fx + 1, fy, 7, 1);
    ctx.fillStyle = outline;
    ctx.fillRect(hx, hy - 1, 5, 5);
    ctx.fillStyle = "#ff3b30";
    ctx.fillRect(hx + 1, hy, 3, 3);
    return;
  }

  if (isDigital) {
    // Moletom escuro grafite (#272530/#3a3647) com friso roxo combinando com a roupa Digital
    const sleeveDark = "#23202c";
    const sleeveMid = "#343042";
    const sleeveHi = "#49445c";

    // Ombro/braço superior arredondado (sem bloco quadrado)
    ctx.fillStyle = outline;
    ctx.fillRect(sx, sy - 1, 4, 9);
    ctx.fillRect(sx - 1, sy, 6, 7);
    ctx.fillStyle = sleeveMid;
    ctx.fillRect(sx, sy, 4, 7);
    ctx.fillStyle = sleeveHi;
    ctx.fillRect(sx, sy, 2, 5);
    ctx.fillStyle = "#9333ea";
    ctx.fillRect(sx + 1, sy + 1, 1, 4);

    // Antebraço fino (3px interno) abraçando o mouse
    ctx.fillStyle = outline;
    ctx.fillRect(fx, fy - 1, 10, 5);
    ctx.fillStyle = sleeveMid;
    ctx.fillRect(fx + 1, fy, 8, 3);
    ctx.fillStyle = sleeveHi;
    ctx.fillRect(fx + 1, fy, 7, 1);
    ctx.fillStyle = sleeveDark;
    ctx.fillRect(fx + 1, fy + 2, 8, 1);
    ctx.fillStyle = "#22d3ee";
    ctx.fillRect(fx + 8, fy, 1, 3);
  } else {
    // Camiseta Casual: manginha curta creme (#efe9dc) no ombro + antebraço de pele natural!
    ctx.fillStyle = outline;
    ctx.fillRect(sx, sy - 1, 5, 5);
    ctx.fillStyle = "#efe9dc";
    ctx.fillRect(sx + 1, sy, 3, 3);
    ctx.fillStyle = "#d4cab8";
    ctx.fillRect(sx + 1, sy + 2, 3, 1);

    // Braço de pele descendo ao cotovelo + antebraço dobrado abraçando o mouse
    ctx.fillStyle = "#4d2c1b";
    ctx.fillRect(sx, sy + 3, 4, 5);
    ctx.fillRect(fx, fy - 1, 10, 5);
    ctx.fillStyle = "#c98b63";
    ctx.fillRect(sx + 1, sy + 3, 2, 4);
    ctx.fillRect(fx + 1, fy, 8, 3);
    ctx.fillStyle = "#e0a57c";
    ctx.fillRect(fx + 1, fy, 7, 1);
    ctx.fillStyle = "#a66c49";
    ctx.fillRect(fx + 1, fy + 2, 8, 1);
  }

  // Mãozinha fina com dedinhos segurando a frente do mouse
  ctx.fillStyle = "#4d2c1b";
  ctx.fillRect(hx, hy - 1, 5, 5);
  ctx.fillStyle = "#c98b63";
  ctx.fillRect(hx + 1, hy, 3, 3);
  ctx.fillStyle = "#e0a57c";
  ctx.fillRect(hx + 1, hy, 2, 1);
  ctx.fillStyle = "#7a4d34";
  ctx.fillRect(hx + 3, hy + 1, 1, 1);
}

/**
 * Desenha todas as animações do mouse roubado:
 * - `grab`: mãozinha agarrando o mouse no ar com faíscas e trazendo para baixo do braço
 * - `carry`: correndo com o mouse preso firme embaixo do braço + cabinho balançando
 * - `escaped`: mouse pulando para fora do braço com faíscas quando o usuário mexe
 * - `done`: soltando o mouse de volta com leve salto
 */
export function drawStolenMouseAnimation(ctx: CanvasRenderingContext2D, opts: StolenMouseDrawOpts): void {
  const { cx, floorY, liftPx, tilt, scaleX, scaleY, dir, outfit, phase, phaseElapsedSec, stride, timeSec } = opts;
  const isNullSignal = Boolean(opts.isNullSignal);
  const accent = isNullSignal ? "#ff3b30" : outfit === "digital" ? "#22d3ee" : "#f59e0b";

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.translate(cx, floorY - liftPx);
  ctx.rotate(tilt);
  ctx.scale(dir * scaleX, scaleY);

  if (phase === "grab") {
    const u = Math.max(0, Math.min(1, phaseElapsedSec / 0.42));
    const tuckT = u < 0.52 ? 0 : easeSmoothstep((u - 0.52) / 0.48);
    // Começa estendido na mão (x=+17, y=-39) e recolhe suavemente para debaixo do braço (x=+6, y=-24)
    const mx = 17 + (6 - 17) * tuckT;
    const my = -39 + (-24 - -39) * tuckT;
    const rot = -0.38 + (0.14 - -0.38) * tuckT;

    // Estrelas/linhas de impacto radial no momento exato do agarrão
    if (u < 0.62) {
      const burst = u / 0.62;
      const alpha = Math.sin(burst * Math.PI);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = "#fef08a";
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.35;
        const r = 7 + burst * 11;
        ctx.fillRect(Math.round(mx + Math.cos(a) * r), Math.round(my + Math.sin(a) * r), 2, 2);
      }
      ctx.restore();
    }

    // Braço esticado alcançando o mouse -> recolhendo para debaixo do braço
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(rot);
    drawPixelMouseWithCable(ctx, outfit, timeSec, true, true);
    ctx.restore();

    if (tuckT < 0.55) {
      // Mãozinha fechando direto em cima do mouse estendido
      const hx = Math.round(mx - 3);
      const hy = Math.round(my - 2);
      ctx.fillStyle = isNullSignal ? "#0b0f19" : "#5c3622";
      ctx.fillRect(hx, hy, 6, 5);
      ctx.fillStyle = isNullSignal ? "#3f3f52" : "#c98b63";
      ctx.fillRect(hx + 1, hy + 1, 4, 3);
      ctx.fillStyle = isNullSignal ? "#ff3b30" : "#e0a57c";
      ctx.fillRect(hx + 1, hy + 1, 3, 1);
    } else {
      drawUnderArmSleeveAndHand(ctx, outfit, mx, my, isNullSignal);
    }
  } else if (phase === "carry") {
    // Balanço sutil sincronizado com os passos da corrida
    const runBob = -Math.abs(Math.sin(stride * Math.PI * 2)) * 2.0;
    const squeeze = phaseElapsedSec < 0.14 ? 1 + Math.sin((phaseElapsedSec / 0.14) * Math.PI) * 0.12 : 1;
    const mx = 4;
    const my = -23 + runBob;

    // Linhas sutis de velocidade atrás do personagem
    const dashAlpha = 0.45 + 0.35 * Math.sin(timeSec * 24);
    ctx.save();
    ctx.globalAlpha = dashAlpha;
    ctx.fillStyle = accent;
    ctx.fillRect(-26, -30 + Math.round(runBob), 6, 1);
    ctx.fillRect(-30, -24 + Math.round(runBob), 8, 1);
    ctx.fillRect(-24, -18 + Math.round(runBob), 5, 1);
    ctx.restore();

    // 1) Mouse encaixado na lateral do tronco
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(0.14 + Math.sin(stride * Math.PI * 2) * 0.06);
    ctx.scale(squeeze, 2 - squeeze);
    drawPixelMouseWithCable(ctx, outfit, timeSec, true, true);
    ctx.restore();

    // 2) Braço dobrado + mãozinha POR CIMA abraçando firme o mouse embaixo do braço!
    drawUnderArmSleeveAndHand(ctx, outfit, mx, my, isNullSignal);
  } else if (phase === "escaped") {
    // Mouse escapando voando para longe da mão dele com faíscas!
    const u = Math.max(0, Math.min(1, phaseElapsedSec / 0.48));
    if (u < 1) {
      const mx = 8 + u * 30;
      const my = -24 - Math.sin(u * Math.PI) * 24 - u * 12;
      const alpha = u < 0.6 ? 1 : Math.max(0, 1 - (u - 0.6) / 0.4);

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(mx, my);
      ctx.rotate(-0.3 - u * 1.6);
      drawPixelMouseWithCable(ctx, outfit, timeSec, true, false);
      ctx.restore();

      // Faíscas no ponto onde o mouse escapou da mão
      if (u < 0.7) {
        ctx.save();
        ctx.globalAlpha = 1 - u / 0.7;
        ctx.fillStyle = "#fef08a";
        ctx.fillRect(Math.round(10 + u * 14), Math.round(-28 - u * 12), 2, 2);
        ctx.fillStyle = accent;
        ctx.fillRect(Math.round(6 + u * 18), Math.round(-18 - u * 8), 2, 2);
        ctx.fillRect(Math.round(12 + u * 10), Math.round(-34 - u * 14), 2, 1);
        ctx.restore();
      }
    }
  } else if (phase === "done") {
    // Devolve o mouse com um pulinho suave pra frente
    const u = Math.max(0, Math.min(1, phaseElapsedSec / 0.45));
    if (u < 1) {
      const mx = 8 + u * 20;
      const my = -24 - Math.sin(u * Math.PI) * 10 + u * 10;
      const alpha = u < 0.65 ? 1 : Math.max(0, 1 - (u - 0.65) / 0.35);

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(mx, my);
      ctx.rotate(0.1 + u * 0.4);
      drawPixelMouseWithCable(ctx, outfit, timeSec, false, false);
      ctx.restore();
    }
  }

  ctx.restore();
}

// ============================================================================
// NOVAS CENAS E EFEITOS RIGGED DO MINI-VNZ1NXZ (DIGITAL & CASUAL — 148x148)
// Exclusivo do Mini-vnz1nxz (não renderiza props/cenas novas para null-signal).
// ============================================================================

const RIG_MOV_SCALE = 0.35;

/**
 * Atlas dedicado de rotina em pixel art de alta qualidade (4x6 células de 256x256, soleY=236)
 * calibrado 1:1 com digital-movimento.webp e casual-movimento.webp.
 * Rows: 0=pushup(4), 1=biceps(4), 2=drink(4), 3=watch-movie(4), 4=read(0..1)+ledge-sit(2..3), 5=nap(0..1)+climb(2..3).
 */
export const ROUTINE_ATLAS = {
  cell: 256,
  cols: 4,
  rows: 6,
  soleY: 236,
  scale: 0.35,
  urls: {
    digital: "./assets/mini-vnz1nxz/digital-rotina.webp",
    casual: "./assets/mini-vnz1nxz/casual-rotina.webp"
  }
} as const;

export function isRoutineAtlasReady(img?: HTMLImageElement | null): img is HTMLImageElement {
  return Boolean(img && img.complete && img.naturalWidth >= ROUTINE_ATLAS.cell * ROUTINE_ATLAS.cols);
}

/**
 * Desenha um quadro nítido do atlas de rotina 256x256 (ancorado no centro horizontal e na linha soleY=236).
 */
export function drawRoutineAtlasFrame(
  ctx: CanvasRenderingContext2D,
  rotinaImg: HTMLImageElement,
  row: number,
  col: number,
  cx: number,
  floorY: number,
  opts?: {
    flip?: boolean;
    tilt?: number;
    scaleX?: number;
    scaleY?: number;
    offsetY?: number;
  }
): void {
  const c = ROUTINE_ATLAS.cell;
  const sx = col * c;
  const sy = row * c;
  const flip = Boolean(opts?.flip);
  const scaleX = opts?.scaleX ?? 1;
  const scaleY = opts?.scaleY ?? 1;
  const tilt = opts?.tilt ?? 0;
  const offsetY = opts?.offsetY ?? 0;

  ctx.save();
  ctx.translate(cx, floorY + offsetY);
  if (tilt) ctx.rotate(tilt);
  ctx.scale((flip ? -1 : 1) * ROUTINE_ATLAS.scale * scaleX, ROUTINE_ATLAS.scale * scaleY);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(rotinaImg, sx, sy, c, c, -c / 2, -ROUTINE_ATLAS.soleY, c, c);
  ctx.restore();
}

interface ChibiOutfitPalette {
  outline: string;
  sleeveDark: string;
  sleeveMid: string;
  sleeveHi: string;
  shortSleeve: boolean;
  stripe: string;
  cuff: string;
  accent: string;
  accent2: string;
  torsoDark: string;
  torsoMid: string;
  torsoHi: string;
  pantsDark: string;
  pantsMid: string;
  shoeBody: string;
  shoeSole: string;
  skinOutline: string;
  skinDark: string;
  skinMid: string;
  skinHi: string;
}

const CHIBI_PALETTE: Record<OutfitKind, ChibiOutfitPalette> = {
  digital: {
    outline: "#100d14",
    sleeveDark: "#231f2d",
    sleeveMid: "#353044",
    sleeveHi: "#4d4560",
    shortSleeve: false,
    stripe: "#8d3df7",
    cuff: "#22d3ee",
    accent: "#22d3ee",
    accent2: "#a855f7",
    torsoDark: "#1f1b28",
    torsoMid: "#302b3d",
    torsoHi: "#453e56",
    pantsDark: "#1c1926",
    pantsMid: "#292536",
    shoeBody: "#272b38",
    shoeSole: "#22d3ee",
    skinOutline: "#2b160c",
    skinDark: "#8d4a2b",
    skinMid: "#bc6b42",
    skinHi: "#dc8a5d"
  },
  casual: {
    outline: "#120e12",
    sleeveDark: "#d8c5ae",
    sleeveMid: "#f8ebd6",
    sleeveHi: "#fff7ec",
    shortSleeve: true,
    stripe: "#424a61",
    cuff: "#e6d5be",
    accent: "#f59e0b",
    accent2: "#38bdf8",
    torsoDark: "#d8c5ae",
    torsoMid: "#f8ebd6",
    torsoHi: "#fff7ec",
    pantsDark: "#212536",
    pantsMid: "#303549",
    shoeBody: "#f2e5d4",
    shoeSole: "#bfb5a8",
    skinOutline: "#2b160c",
    skinDark: "#8d4a2b",
    skinMid: "#bc6a41",
    skinHi: "#de8c5e"
  }
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function clampNum(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function drawPixelStar4(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  color: string,
  coreColor = "#ffffff"
): void {
  const x = Math.round(cx);
  const y = Math.round(cy);
  const r = Math.max(1, Math.round(radius));
  ctx.fillStyle = color;
  ctx.fillRect(x - r, y, r * 2 + 1, 1);
  ctx.fillRect(x, y - r, 1, r * 2 + 1);
  if (r >= 2) {
    ctx.fillRect(x - 1, y - 1, 3, 3);
  }
  ctx.fillStyle = coreColor;
  ctx.fillRect(x, y, 1, 1);
}

/**
 * Cinemática inversa analítica de 2 segmentos (ombro -> cotovelo -> mão) para garantir
 * que braços e pernas articulem com perfeição e nunca desconectem do corpo ou dos objetos.
 */
function solveTwoBoneIK(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  len1: number,
  len2: number,
  bendSign: 1 | -1
): { ex: number; ey: number; hx: number; hy: number } {
  const dx = tx - sx;
  const dy = ty - sy;
  const rawDist = Math.hypot(dx, dy);
  const minDist = Math.abs(len1 - len2) + 0.5;
  const maxDist = len1 + len2 - 0.15;
  const d = clampNum(rawDist, minDist, maxDist);
  const baseAngle = Math.atan2(dy, dx);
  const cosA = clampNum((len1 * len1 + d * d - len2 * len2) / (2 * len1 * d), -1, 1);
  const angleA = Math.acos(cosA);
  const shoulderAngle = baseAngle + bendSign * angleA;
  const ex = sx + Math.cos(shoulderAngle) * len1;
  const ey = sy + Math.sin(shoulderAngle) * len1;
  const scaleReach = rawDist > 0.001 ? d / rawDist : 1;
  return {
    ex,
    ey,
    hx: sx + dx * scaleReach,
    hy: sy + dy * scaleReach
  };
}

export type MovMaskRegion = "none" | "right-arm" | "both-arms" | "lower-legs" | "arms-and-legs";

let cachedMaskCanvas: HTMLCanvasElement | null = null;

function getMaskCanvas(): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  if (!cachedMaskCanvas) {
    cachedMaskCanvas = document.createElement("canvas");
    cachedMaskCanvas.width = MOV_CELL.width;
    cachedMaskCanvas.height = MOV_CELL.height;
  }
  return cachedMaskCanvas;
}

function getMovAtlasScale(movImg: HTMLImageElement): number {
  const baseWidth = MOV_CELL.columns * MOV_CELL.width;
  return movImg.naturalWidth > 0 ? movImg.naturalWidth / baseWidth : 1;
}

function drawCellWithHeadBands(
  ctx: CanvasRenderingContext2D,
  movImg: HTMLImageElement,
  sx: number,
  sy: number,
  offsetX: number,
  headY: number,
  destX: number,
  destY: number
): void {
  const srcScale = getMovAtlasScale(movImg);
  const useBands = Math.abs(offsetX) > 0.35 || Math.abs(headY) > 0.35;
  if (!useBands) {
    ctx.drawImage(
      movImg,
      sx * srcScale,
      sy * srcScale,
      MOV_CELL.width * srcScale,
      MOV_CELL.height * srcScale,
      destX,
      destY,
      MOV_CELL.width,
      MOV_CELL.height
    );
    return;
  }
  const influence = (y: number) => easeSmoothstep(clamp01((190 - y) / 102));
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
      destX + offsetX * wMid,
      destY + dy,
      MOV_CELL.width,
      destH
    );
  }
}

/**
 * Desenha um quadro real do atlas 176x228 mascarando cirurgicamente apenas braços e/ou pernas
 * estáticos (preservando cabeça, ombros, tronco e roupas reais do Mini-vnz1nxz).
 * Coordenadas locais do ctx já devem estar na escala 176x228 (origem no pé: -88, -220).
 */
export function drawMovMaskedCell(
  ctx: CanvasRenderingContext2D,
  movImg: HTMLImageElement,
  frameIndex: number,
  mask: MovMaskRegion,
  offsetX = 0,
  headY = 0,
  outfit: OutfitKind = "digital"
): void {
  const sx = (frameIndex % MOV_CELL.columns) * MOV_CELL.width;
  const sy = Math.floor(frameIndex / MOV_CELL.columns) * MOV_CELL.height;

  const off = mask === "none" ? null : getMaskCanvas();
  const octx = off?.getContext("2d") ?? null;

  if (!off || !octx) {
    drawCellWithHeadBands(ctx, movImg, sx, sy, offsetX, headY, -MOV_CELL.width / 2, -MOV_CELL.sole);
    return;
  }

  octx.save();
  octx.setTransform(1, 0, 0, 1, 0, 0);
  octx.clearRect(0, 0, MOV_CELL.width, MOV_CELL.height);
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = "high";
  drawCellWithHeadBands(octx, movImg, sx, sy, offsetX, headY, 0, 0);

  octx.globalCompositeOperation = "destination-out";
  octx.fillStyle = "#000000";

  // Contorno cirúrgico calibrado por roupa: Digital (moletom largo x=112) vs Casual (camiseta mais estreita x=109)
  const isCasual = outfit === "casual";
  const rInnerTop = isCasual ? 110 : 113;
  const rInnerMid = isCasual ? 109 : 112;
  const rInnerBot = isCasual ? 111 : 114;

  const eraseRightArm = () => {
    octx.beginPath();
    octx.moveTo(rInnerTop, 118);
    octx.lineTo(148, 114);
    octx.lineTo(150, 184);
    octx.lineTo(rInnerBot, 184);
    octx.lineTo(rInnerMid, 152);
    octx.closePath();
    octx.fill();
  };

  const lInnerTop = 176 - rInnerTop;
  const lInnerMid = 176 - rInnerMid;
  const lInnerBot = 176 - rInnerBot;

  const eraseLeftArm = () => {
    octx.beginPath();
    octx.moveTo(lInnerTop, 118);
    octx.lineTo(28, 114);
    octx.lineTo(26, 184);
    octx.lineTo(lInnerBot, 184);
    octx.lineTo(lInnerMid, 152);
    octx.closePath();
    octx.fill();
  };

  if (mask === "right-arm" || mask === "both-arms" || mask === "arms-and-legs") {
    eraseRightArm();
  }
  if (mask === "both-arms" || mask === "arms-and-legs") {
    eraseLeftArm();
  }
  if (mask === "lower-legs" || mask === "arms-and-legs") {
    // Corte limpo logo abaixo da barra do moletom/camiseta (y=166) para sentar/escalar sem sobrar perna em pé
    octx.fillRect(0, 166, MOV_CELL.width, MOV_CELL.height - 166);
  }
  octx.restore();

  ctx.drawImage(off, -MOV_CELL.width / 2, -MOV_CELL.sole);
}

/**
 * Desenha uma cápsula suave de membro chibi (contorno escuro + corpo + brilho direcional)
 * no estilo exato do Mini-vnz1nxz (traço limpo com `lineCap = "round"`).
 */
function drawCapsule(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  innerW: number,
  outlineW: number,
  outlineColor: string,
  bodyColor: string,
  hiColor?: string,
  darkColor?: string
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Contorno externo escuro
  ctx.strokeStyle = outlineColor;
  ctx.lineWidth = innerW + outlineW * 2;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  // Base escura (sombra do lado inferior)
  if (darkColor) {
    ctx.strokeStyle = darkColor;
    ctx.lineWidth = innerW;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  // Corpo principal
  ctx.strokeStyle = bodyColor;
  ctx.lineWidth = darkColor ? innerW * 0.82 : innerW;
  ctx.beginPath();
  ctx.moveTo(x1 + nx * (innerW * 0.08), y1 + ny * (innerW * 0.08));
  ctx.lineTo(x2 + nx * (innerW * 0.08), y2 + ny * (innerW * 0.08));
  ctx.stroke();

  // Destaque luminoso suave
  if (hiColor) {
    ctx.strokeStyle = hiColor;
    ctx.lineWidth = Math.max(1.2, innerW * 0.34);
    ctx.beginPath();
    ctx.moveTo(x1 + nx * (innerW * 0.22), y1 + ny * (innerW * 0.22));
    ctx.lineTo(x2 + nx * (innerW * 0.22), y2 + ny * (innerW * 0.22));
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Desenha um braço chibi articulado completo (ombro -> cotovelo -> mão) nas cores EXATAS
 * do moletom Digital (manga longa + friso roxo + punho ciano) ou camiseta Casual (manga curta creme + braço pele).
 * Trabalha na coordenada da célula 176x228 (origem no pé: cx=0, sole=0 -> ombro dir ~ (25, -92)).
 */
function drawArticulatedChibiArm(
  ctx: CanvasRenderingContext2D,
  outfit: OutfitKind,
  sx: number,
  sy: number,
  ex: number,
  ey: number,
  hx: number,
  hy: number,
  opts?: { bicepFlex?: number; drawHand?: boolean; scale?: number }
): void {
  const pal = CHIBI_PALETTE[outfit];
  const sc = opts?.scale ?? 1;
  const flex = clamp01(opts?.bicepFlex ?? 0);
  const outlineW = 3.2 * sc;
  const upperW = (13.5 + flex * 3.8) * sc;
  const foreW = 11.8 * sc;

  if (pal.shortSleeve) {
    // Casual: braço superior de pele + manginha curta creme cobrindo os primeiros 56% do ombro!
    drawCapsule(ctx, sx, sy, ex, ey, upperW * 0.86, outlineW, pal.skinOutline, pal.skinMid, pal.skinHi, pal.skinDark);
    const sleeveEndX = sx + (ex - sx) * 0.56;
    const sleeveEndY = sy + (ey - sy) * 0.56;
    drawCapsule(ctx, sx, sy, sleeveEndX, sleeveEndY, upperW * 1.06, outlineW, pal.outline, pal.sleeveMid, pal.sleeveHi, pal.sleeveDark);
    // Junta o ombro da manga na lateral da camiseta sem contorno preto cortando o peito
    const inwardX = sx > 0 ? sx - 4.2 * sc : sx + 4.2 * sc;
    ctx.save();
    ctx.fillStyle = pal.sleeveMid;
    ctx.beginPath();
    ctx.arc(inwardX, sy + 1.5 * sc, upperW * 0.46, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // Antebraço de pele natural
    drawCapsule(ctx, ex, ey, hx, hy, foreW * 0.88, outlineW, pal.skinOutline, pal.skinMid, pal.skinHi, pal.skinDark);
  } else {
    // Digital: manga longa de moletom grafite + friso neon roxo + punho ciano!
    drawCapsule(ctx, sx, sy, ex, ey, upperW, outlineW, pal.outline, pal.sleeveMid, pal.sleeveHi, pal.sleeveDark);
    const inwardX = sx > 0 ? sx - 3.8 * sc : sx + 3.8 * sc;
    ctx.save();
    ctx.fillStyle = pal.sleeveMid;
    ctx.beginPath();
    ctx.arc(inwardX, sy + 1.5 * sc, upperW * 0.46, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    drawCapsule(ctx, ex, ey, hx, hy, foreW, outlineW, pal.outline, pal.sleeveMid, pal.sleeveHi, pal.sleeveDark);

    // Friso roxo sutil acompanhando a manga
    ctx.save();
    ctx.strokeStyle = pal.stripe;
    ctx.lineCap = "round";
    ctx.lineWidth = 2.6 * sc;
    ctx.beginPath();
    ctx.moveTo(sx + (ex - sx) * 0.25, sy + (ey - sy) * 0.25);
    ctx.lineTo(ex, ey);
    ctx.lineTo(ex + (hx - ex) * 0.72, ey + (hy - ey) * 0.72);
    ctx.stroke();

    // Punho luminoso ciano perto do pulso
    const cuffX = ex + (hx - ex) * 0.84;
    const cuffY = ey + (hy - ey) * 0.84;
    const angle = Math.atan2(hy - ey, hx - ex);
    ctx.translate(cuffX, cuffY);
    ctx.rotate(angle);
    ctx.fillStyle = pal.cuff;
    ctx.fillRect(-2.2 * sc, -(foreW * 0.48), 4.4 * sc, foreW * 0.96);
    ctx.restore();
  }

  // Mãozinha/punho chibi redondinho com brilho
  if (opts?.drawHand !== false) {
    const handR = 7.4 * sc;
    ctx.save();
    ctx.fillStyle = pal.skinOutline;
    ctx.beginPath();
    ctx.arc(hx, hy, handR + 2.6 * sc, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = pal.skinMid;
    ctx.beginPath();
    ctx.arc(hx, hy, handR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = pal.skinHi;
    ctx.beginPath();
    ctx.arc(hx - 1.8 * sc, hy - 1.8 * sc, handR * 0.48, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

export interface DrinkSceneOpts {
  movImg?: HTMLImageElement | null;
  rotinaImg?: HTMLImageElement | null;
  frameIndex?: number;
  headX?: number;
  headY?: number;
  tilt?: number;
  scaleX?: number;
  scaleY?: number;
  isNullSignal?: boolean;
}

/**
 * Cena de Beber Água (`drink`) exclusiva do Mini-vnz1nxz (`digital` e `casual`):
 * Usa o atlas pixel-art dedicado `*-rotina.webp` (Row 2: 4 quadros — segurando, erguendo, gole de olhos fechados, sorriso refrescado)
 * com gotinhas refrescantes animadas e micro-respiração suave.
 */
export function drawDrinkScene(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  outfit: OutfitKind,
  phaseSec: number,
  timeSec: number,
  opts?: DrinkSceneOpts
): void {
  if (opts?.isNullSignal) return;

  if (isRoutineAtlasReady(opts?.rotinaImg)) {
    // Ciclo natural de 2 goles (~6s): segurar -> erguer -> gole 1 -> sorriso -> erguer -> gole 2 -> sorriso refrescado
    let col = 0;
    let sipping = false;
    if (phaseSec < 0.55) col = 0;
    else if (phaseSec < 1.05) col = 1;
    else if (phaseSec < 2.25) {
      col = 2;
      sipping = true;
    } else if (phaseSec < 2.85) col = 3;
    else if (phaseSec < 3.35) col = 1;
    else if (phaseSec < 4.55) {
      col = 2;
      sipping = true;
    } else col = 3;

    const breathe = Math.sin(timeSec * 3.1) * 0.012;
    const tilt = (opts?.tilt ?? 0) * 0.45 + (sipping ? -0.028 : 0);
    drawRoutineAtlasFrame(ctx, opts.rotinaImg, 2, col, cx, floorY, {
      tilt,
      scaleX: (opts?.scaleX ?? 1) * (1 - breathe * 0.5),
      scaleY: (opts?.scaleY ?? 1) * (1 + breathe)
    });

    // Gotinhas e estrelinhas refrescantes discretas à direita da garrafa
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    const dropletCount = sipping ? 3 : 2;
    const baseDropX = cx + 17;
    const baseDropY = floorY - 42;
    for (let i = 0; i < dropletCount; i++) {
      const p = (timeSec * (sipping ? 1.15 : 0.72) + i * 0.31) % 1;
      const alpha = Math.sin(p * Math.PI) * (sipping ? 0.9 : 0.62);
      if (alpha <= 0.05) continue;
      const dx = Math.round(baseDropX + i * 3.5 + Math.sin(timeSec * 4.2 + i * 1.9) * 2);
      const dy = Math.round(baseDropY - 6 - p * 20);
      ctx.save();
      ctx.globalAlpha = alpha;
      if (i % 2 === 0) {
        ctx.fillStyle = "#0284c7";
        ctx.fillRect(dx, dy, 3, 3);
        ctx.fillStyle = "#bae6fd";
        ctx.fillRect(dx + 1, dy + 1, 1, 1);
      } else {
        drawPixelStar4(ctx, dx + 1, dy + 1, 2, "#38bdf8", "#ffffff");
      }
      ctx.restore();
    }
    ctx.restore();
    return;
  }

  const pal = CHIBI_PALETTE[outfit];

  // Ciclo suave de 2 goles (~6s): sobe (0..0.7s) -> gole 1 (0.7..2.25s) -> pausa (2.25..2.95s) -> gole 2 (2.95..4.55s) -> abaixa (4.55..5.65s)
  let raise = 0; // 0 = braço descansando ao lado, 1 = mão levando garrafa na boca
  let sipTilt = 0; // 0 = vertical, 1 = inclinando para beber
  if (phaseSec < 0.72) {
    const t = easeSmoothstep(clamp01(phaseSec / 0.72));
    raise = t;
    sipTilt = t * 0.25;
  } else if (phaseSec < 2.25) {
    const t = clamp01((phaseSec - 0.72) / 1.53);
    raise = 1;
    sipTilt = 0.25 + Math.sin(t * Math.PI) * 0.75;
  } else if (phaseSec < 2.95) {
    const t = easeSmoothstep(clamp01((phaseSec - 2.25) / 0.7));
    raise = 1 - Math.sin(t * Math.PI) * 0.34;
    sipTilt = 0.22 * (1 - Math.sin(t * Math.PI));
  } else if (phaseSec < 4.55) {
    const t = clamp01((phaseSec - 2.95) / 1.6);
    raise = 1;
    sipTilt = 0.25 + Math.sin(t * Math.PI) * 0.75;
  } else {
    const t = easeSmoothstep(clamp01((phaseSec - 4.55) / 0.95));
    raise = 1 - t;
    sipTilt = 0.2 * (1 - t);
  }

  const sipping = sipTilt > 0.52;
  const waterRatio = Math.max(0.26, 0.84 - clamp01(phaseSec / 4.8) * 0.58);

  const scaleX = opts?.scaleX ?? 1;
  const scaleY = opts?.scaleY ?? 1;
  const baseTilt = (opts?.tilt ?? 0) - sipTilt * 0.065;
  const headX = opts?.headX ?? 0;
  const headY = (opts?.headY ?? 0) - sipTilt * 3.2;

  ctx.save();
  ctx.translate(cx, floorY);
  ctx.rotate(baseTilt);
  ctx.scale(RIG_MOV_SCALE * scaleX, RIG_MOV_SCALE * scaleY);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  // 1) Corpo real do Mini-vnz1nxz com o braço direito parado mascarado limpo!
  if (opts?.movImg && opts.movImg.complete && opts.movImg.naturalWidth > 0) {
    const poseIdx = sipping ? MOV_POSE.relief : opts.frameIndex ?? MOV_POSE.idle;
    drawMovMaskedCell(ctx, opts.movImg, poseIdx, "right-arm", headX, headY, outfit);
  }

  // 2) Braço direito articulado (ombro real calibrado por roupa -> cotovelo -> mão levando garrafa até a boca!)
  const shoulderX = outfit === "casual" ? 22 : 26;
  const shoulderY = outfit === "casual" ? -94 : -96;
  // Mão percorre do lado do quadril até o cantinho da boca (sem cobrir os olhos!)
  const handTargetX = (outfit === "casual" ? 34 : 38) + (24 - (outfit === "casual" ? 34 : 38)) * raise - sipTilt * 4;
  const handTargetY = -50 + (-107 - -50) * raise - sipTilt * 4;

  // bendSign = -1 dobra o cotovelo para fora-baixo (direita) de forma super natural!
  const ik = solveTwoBoneIK(shoulderX, shoulderY, handTargetX, handTargetY, 26, 25, -1);

  // Primeiro desenha o braço (sem a mão ainda para a mão abraçar a garrafa por cima!)
  drawArticulatedChibiArm(ctx, outfit, shoulderX, shoulderY, ik.ex, ik.ey, ik.hx, ik.hy, {
    bicepFlex: raise * 0.35,
    drawHand: false
  });

  // 3) Garrafinha translúcida de água azulada encaixada na mão (coordenadas 176x228 -> super nítida!)
  const bottleAngle = -0.08 - raise * 0.24 - sipTilt * 0.44;
  ctx.save();
  ctx.translate(ik.hx - 2, ik.hy - 4);
  ctx.rotate(bottleAngle);

  // Aura refrescante suave em volta da garrafinha
  const glow = ctx.createRadialGradient(0, -6, 3, 0, -6, 34);
  glow.addColorStop(0, "rgba(56, 189, 248, 0.28)");
  glow.addColorStop(1, "rgba(56, 189, 248, 0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, -6, 34, 0, Math.PI * 2);
  ctx.fill();

  // Corpo translúcido da garrafinha esportiva (-11..+11, -24..+18)
  ctx.fillStyle = "#082f49";
  ctx.beginPath();
  ctx.roundRect(-12, -23, 24, 41, 7);
  ctx.fill();

  ctx.fillStyle = "rgba(224, 242, 254, 0.62)";
  ctx.beginPath();
  ctx.roundRect(-9.5, -20.5, 19, 36, 5);
  ctx.fill();

  // Água azulada lá dentro com menisco oscilando e nível baixando
  const maxWaterH = 31;
  const waterH = Math.max(8, maxWaterH * waterRatio);
  const waterTop = 14.5 - waterH;
  const slosh = Math.sin(timeSec * 8.5) * 1.4;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(-9.5, -20.5, 19, 36, 5);
  ctx.clip();
  ctx.fillStyle = "#0284c7";
  ctx.fillRect(-11, waterTop + 3, 22, waterH + 4);
  ctx.fillStyle = "#38bdf8";
  ctx.fillRect(-11, waterTop, 22, Math.min(8, waterH));
  ctx.fillStyle = "#bae6fd";
  ctx.fillRect(-8 + slosh, waterTop, 14, 2.5);
  // Bolhinhas internas
  ctx.fillStyle = "#ffffff";
  const b1 = ((timeSec * 14) % Math.max(6, waterH));
  ctx.beginPath();
  ctx.arc(-3, 13 - b1, 1.5, 0, Math.PI * 2);
  ctx.arc(3.5, 13 - ((b1 + 11) % Math.max(6, waterH)), 1.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Brilho especular vertical no vidro
  ctx.fillStyle = "rgba(255, 255, 255, 0.82)";
  ctx.beginPath();
  ctx.roundRect(-7, -17, 3, 26, 1.5);
  ctx.fill();

  // Tampa esportiva + biquinho virado para a boca
  ctx.fillStyle = "#0f172a";
  ctx.beginPath();
  ctx.roundRect(-9.5, -31, 19, 10, 3);
  ctx.fill();
  ctx.fillStyle = pal.accent;
  ctx.beginPath();
  ctx.roundRect(-7.5, -29, 15, 6, 2);
  ctx.fill();
  // Biquinho inclinado para o lado da boca (-X)
  ctx.fillStyle = "#0f172a";
  ctx.beginPath();
  ctx.roundRect(-6, -37, 8, 8, 2);
  ctx.fill();
  ctx.fillStyle = "#e0f2fe";
  ctx.fillRect(-4, -35, 4, 4);

  // Dedinhos da mão envolvendo a cintura da garrafa por cima!
  ctx.fillStyle = pal.skinOutline;
  ctx.beginPath();
  ctx.roundRect(-11, -3, 24, 15, 6);
  ctx.fill();
  ctx.fillStyle = pal.skinMid;
  ctx.beginPath();
  ctx.roundRect(-8.5, -0.5, 19, 10, 4.5);
  ctx.fill();
  ctx.fillStyle = pal.skinHi;
  ctx.beginPath();
  ctx.roundRect(-7, 0.5, 13, 3.5, 1.8);
  ctx.fill();
  // Divisória sutil entre os dedos
  ctx.fillStyle = pal.skinDark;
  ctx.fillRect(-3, 3.5, 1.6, 5.5);
  ctx.fillRect(3, 3.5, 1.6, 5.5);

  ctx.restore();
  ctx.restore();

  // 4) Gotinhas e estrelinhas refrescantes subindo ao lado direito (148x148, sem cobrir olhos!)
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  const dropletCount = sipping ? 4 : 2;
  const baseDropX = cx + 16;
  const baseDropY = floorY - 40;
  for (let i = 0; i < dropletCount; i++) {
    const p = (timeSec * (sipping ? 1.15 : 0.72) + i * 0.27) % 1;
    const alpha = Math.sin(p * Math.PI) * (sipping ? 0.92 : 0.65);
    if (alpha <= 0.05) continue;
    const dx = Math.round(baseDropX + i * 3.5 + Math.sin(timeSec * 4.5 + i * 1.9) * 2.5);
    const dy = Math.round(baseDropY - 8 - p * 22);
    ctx.save();
    ctx.globalAlpha = alpha;
    if (i % 2 === 0) {
      ctx.fillStyle = "#0284c7";
      ctx.fillRect(dx, dy, 3, 3);
      ctx.fillStyle = "#bae6fd";
      ctx.fillRect(dx + 1, dy + 1, 1, 1);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(dx, dy, 1, 1);
    } else {
      drawPixelStar4(ctx, dx + 1, dy + 1, 2, "#38bdf8", "#ffffff");
    }
    ctx.restore();
  }
  ctx.restore();
}

/**
 * Camada traseira da cena de leitura (`read`): pufe aconchegante + pilhinha de revistas.
 */
export function drawReadBack(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  outfit: OutfitKind
): void {
  const x = Math.round(cx);
  const y = Math.round(floorY);
  const isDigital = outfit === "digital";

  const outline = "#0f172a";
  const puffDark = isDigital ? "#134e4a" : "#1e3a5f";
  const puffMid = isDigital ? "#0f766e" : "#2563eb";
  const puffHi = isDigital ? "#2dd4bf" : "#60a5fa";
  const piping = isDigital ? "#99f6e4" : "#fde68a";

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // Sombra suave da almofada e livros no chão
  ctx.fillStyle = "rgba(7, 9, 16, 0.34)";
  ctx.fillRect(x - 36, y - 1, 66, 2);

  // Pilhinha fofa de 2 revistinhas no chão à esquerda
  const sx = x - 35;
  ctx.fillStyle = outline;
  ctx.fillRect(sx, y - 6, 15, 6);
  ctx.fillStyle = "#0284c7";
  ctx.fillRect(sx + 1, y - 5, 13, 4);
  ctx.fillStyle = "#e0f2fe";
  ctx.fillRect(sx + 3, y - 3, 10, 2);

  ctx.fillStyle = outline;
  ctx.fillRect(sx + 2, y - 10, 13, 5);
  ctx.fillStyle = "#059669";
  ctx.fillRect(sx + 3, y - 9, 11, 3);
  ctx.fillStyle = "#fef9c3";
  ctx.fillRect(sx + 4, y - 7, 9, 1);

  // Pufe/almofadão redondo aconchegante atrás dos quadris
  ctx.fillStyle = outline;
  ctx.fillRect(x - 22, y - 16, 44, 15);
  ctx.fillRect(x - 25, y - 13, 50, 10);
  ctx.fillStyle = puffDark;
  ctx.fillRect(x - 21, y - 15, 42, 13);
  ctx.fillRect(x - 24, y - 12, 48, 8);
  ctx.fillStyle = puffMid;
  ctx.fillRect(x - 20, y - 15, 40, 9);
  ctx.fillRect(x - 23, y - 12, 46, 5);
  ctx.fillStyle = puffHi;
  ctx.fillRect(x - 19, y - 15, 38, 2);
  ctx.fillStyle = piping;
  ctx.fillRect(x - 22, y - 8, 44, 1);

  ctx.restore();
}

export interface ReadSceneOpts {
  movImg?: HTMLImageElement | null;
  rotinaImg?: HTMLImageElement | null;
  frameIndex?: number;
  flip?: boolean;
  headX?: number;
  headY?: number;
  tilt?: number;
  scaleX?: number;
  scaleY?: number;
  isNullSignal?: boolean;
}

/**
 * Cena de Leitura (`read`) exclusiva do Mini-vnz1nxz (`digital` e `casual`):
 * Usa o atlas pixel-art dedicado `*-rotina.webp` (Row 4 Cols 0–1: sentado de pernas cruzadas na almofada
 * lendo e virando a página de verdade!) + estrelinhas discretas.
 */
export function drawReadScene(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  outfit: OutfitKind,
  timeSec: number,
  opts?: ReadSceneOpts
): void {
  if (opts?.isNullSignal) return;

  if (isRoutineAtlasReady(opts?.rotinaImg)) {
    const turnCycle = timeSec % 3.6;
    const col = turnCycle < 0.72 ? 1 : 0;
    const breathe = Math.sin(timeSec * 1.9) * 0.01;
    const accent = outfit === "digital" ? "#38bdf8" : "#6ee7b7";
    drawRoutineAtlasFrame(ctx, opts.rotinaImg, 4, col, cx, floorY, {
      tilt: (opts?.tilt ?? 0) * 0.4,
      scaleX: (opts?.scaleX ?? 1) * (1 - breathe * 0.4),
      scaleY: (opts?.scaleY ?? 1) * (1 + breathe)
    });
    // Estrelinhas discretas de leitura
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    for (let i = 0; i < 2; i++) {
      const p = (timeSec * 0.3 + i * 0.5) % 1;
      const alpha = Math.sin(p * Math.PI) * 0.6;
      if (alpha <= 0.05) continue;
      const side = i === 0 ? -1 : 1;
      const px = Math.round(cx + side * (23 + Math.sin(timeSec * 1.8 + i) * 2));
      const py = Math.round(floorY - 38 - p * 18);
      ctx.save();
      ctx.globalAlpha = alpha;
      drawPixelStar4(ctx, px, py, 1, accent, "#ffffff");
      ctx.restore();
    }
    ctx.restore();
    return;
  }

  const x = Math.round(cx);
  const y = Math.round(floorY);
  const isDigital = outfit === "digital";
  const turnCycle = timeSec % 3.8;
  const turning = turnCycle < 0.65;
  const turnU = turning ? turnCycle / 0.65 : 0;
  const bookBob = Math.sin(timeSec * 1.9) * 0.7;

  // Se movImg foi passado, desenha personagem SENTADO DE VERDADE no pufe (pernas em pé removidas + perninhas dobradas + ambos braços no livro!)
  const pal = CHIBI_PALETTE[outfit];
  const seatDrop = opts?.movImg ? 9 : 0;

  if (opts?.movImg && opts.movImg.complete && opts.movImg.naturalWidth > 0) {
    const scaleX = opts.scaleX ?? 1;
    const scaleY = opts.scaleY ?? 1;
    const tilt = opts.tilt ?? 0;
    const flip = Boolean(opts.flip);
    const frameIndex = opts.frameIndex ?? MOV_POSE.idle;

    // 1) Sombra suave de apoio no pufe + perninhas dobradas descansando na frente (antes do tronco para encaixar sob a roupa!)
    ctx.save();
    ctx.fillStyle = "rgba(8, 12, 22, 0.28)";
    ctx.beginPath();
    ctx.ellipse(cx, floorY - 12.5, 13, 2.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const drawSeatedLeg = (side: -1 | 1) => {
      const hipX = cx + side * 6.5;
      const hipY = floorY - 12;
      const kneeX = cx + side * 14.5;
      const kneeY = floorY - 7.5;
      const ankleX = cx + side * 12.2;
      const ankleY = floorY - 2.6;
      // Coxa saindo para fora + canela dobrada até o chão na frente do pufe
      drawCapsule(ctx, hipX, hipY, kneeX, kneeY, 5.2, 1.4, pal.outline, pal.pantsMid, undefined, pal.pantsDark);
      drawCapsule(ctx, kneeX, kneeY, ankleX, ankleY, 4.4, 1.4, pal.outline, pal.pantsMid, undefined, pal.pantsDark);
      // Tênis apoiado no chão à frente da almofada
      ctx.save();
      ctx.translate(ankleX + side * 1.2, ankleY + 0.6);
      ctx.rotate(side * 0.14);
      ctx.fillStyle = pal.outline;
      ctx.beginPath();
      ctx.roundRect(-4.6, -2.4, 9.2, 4.8, 2.1);
      ctx.fill();
      ctx.fillStyle = pal.shoeBody;
      ctx.beginPath();
      ctx.roundRect(-3.4, -1.4, 6.8, 2.4, 1.1);
      ctx.fill();
      ctx.fillStyle = pal.shoeSole;
      ctx.fillRect(-3.4, 0.8, 6.8, 1.1);
      ctx.restore();
    };
    drawSeatedLeg(-1);
    drawSeatedLeg(1);
    ctx.restore();

    // 2) Tronco e cabeça reais assentados sobre o pufe (braços e pernas em pé mascarados!)
    ctx.save();
    ctx.translate(cx, floorY + seatDrop);
    ctx.rotate(tilt);
    ctx.scale((flip ? -1 : 1) * RIG_MOV_SCALE * scaleX, RIG_MOV_SCALE * scaleY);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const offsetX = (opts.headX ?? 0) * (flip ? -1 : 1);
    drawMovMaskedCell(ctx, opts.movImg, frameIndex, "arms-and-legs", offsetX, opts.headY ?? 0, outfit);
    ctx.restore();

    // 3) Braços articulados em 176x228 trazendo as duas mãos exatamente para as bordas do livro!
    ctx.save();
    ctx.translate(cx, floorY + seatDrop);
    ctx.rotate(tilt);
    ctx.scale(RIG_MOV_SCALE * scaleX, RIG_MOV_SCALE * scaleY);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    const shX = outfit === "casual" ? 22 : 25;
    const shY = outfit === "casual" ? -94 : -96;
    const bookYCell = -83 + bookBob / RIG_MOV_SCALE;
    const leftIk = solveTwoBoneIK(-shX, shY, -44, bookYCell + 4, 25, 24, 1);
    drawArticulatedChibiArm(ctx, outfit, -shX, shY, leftIk.ex, leftIk.ey, leftIk.hx, leftIk.hy, { drawHand: false });

    // Mão direita vira a página suavemente da direita para o centro durante o page-turn!
    const rightHandX = turning ? 44 - Math.sin(turnU * Math.PI) * 32 : 44;
    const rightHandY = turning ? bookYCell + 4 - Math.sin(turnU * Math.PI) * 14 : bookYCell + 4;
    const rightIk = solveTwoBoneIK(shX, shY, rightHandX, rightHandY, 25, 24, -1);
    drawArticulatedChibiArm(ctx, outfit, shX, shY, rightIk.ex, rightIk.ey, rightIk.hx, rightIk.hy, { drawHand: false });
    ctx.restore();
  }

  // Livro aberto capa azul/esmeralda + mãozinhas segurando na frente
  const coverOut = "#071a1c";
  const coverDark = isDigital ? "#0f4c5c" : "#065f46";
  const coverMid = isDigital ? "#0d9488" : "#059669";
  const coverHi = isDigital ? "#2dd4bf" : "#34d399";
  const accent = isDigital ? "#38bdf8" : "#6ee7b7";

  const bookTop = Math.round(y - 34 + seatDrop * 0.72 + bookBob);

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // Abas laterais fallback apenas se drawReadBack não foi usado (sem movImg)
  if (!opts?.movImg) {
    const puffMid = isDigital ? "#0f766e" : "#2563eb";
    const puffHi = isDigital ? "#2dd4bf" : "#60a5fa";
    for (const side of [-1, 1]) {
      const px = side < 0 ? x - 25 : x + 15;
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(px, y - 11, 10, 9);
      ctx.fillStyle = puffMid;
      ctx.fillRect(px + 1, y - 10, 8, 7);
      ctx.fillStyle = puffHi;
      ctx.fillRect(px + 1, y - 10, 8, 2);
    }
  }

  // Brilho sereno azul-esmeralda irradiando das páginas abertas
  const glowR = 22;
  const glowGrad = ctx.createRadialGradient(x, bookTop + 4, 2, x, bookTop + 4, glowR);
  glowGrad.addColorStop(0, isDigital ? "rgba(45, 212, 191, 0.20)" : "rgba(52, 211, 153, 0.20)");
  glowGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = glowGrad;
  ctx.beginPath();
  ctx.arc(x, bookTop + 4, glowR, 0, Math.PI * 2);
  ctx.fill();

  // Capa dura aberta (x - 17 .. x + 17)
  ctx.fillStyle = coverOut;
  ctx.fillRect(x - 17, bookTop + 1, 17, 13);
  ctx.fillRect(x, bookTop + 1, 17, 13);
  ctx.fillRect(x - 2, bookTop + 2, 4, 13);

  ctx.fillStyle = coverDark;
  ctx.fillRect(x - 16, bookTop + 2, 15, 11);
  ctx.fillRect(x + 1, bookTop + 2, 15, 11);
  ctx.fillStyle = coverMid;
  ctx.fillRect(x - 16, bookTop + 2, 14, 9);
  ctx.fillRect(x + 2, bookTop + 2, 14, 9);
  ctx.fillStyle = coverHi;
  ctx.fillRect(x - 15, bookTop + 2, 13, 1);
  ctx.fillRect(x + 2, bookTop + 2, 13, 1);

  // Páginas abertas
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(x - 14, bookTop, 13, 10);
  ctx.fillStyle = "#cbd5e1";
  ctx.fillRect(x - 14, bookTop + 9, 13, 1);
  ctx.fillRect(x - 2, bookTop + 1, 1, 9);

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(x + 1, bookTop, 13, 10);
  ctx.fillStyle = "#cbd5e1";
  ctx.fillRect(x + 1, bookTop + 9, 13, 1);
  ctx.fillRect(x + 1, bookTop + 1, 1, 9);

  ctx.fillStyle = "#64748b";
  ctx.fillRect(x - 1, bookTop + 1, 2, 10);
  ctx.fillStyle = coverDark;
  ctx.fillRect(x - 1, bookTop + 11, 2, 3);

  // Ilustração e linhas de texto
  ctx.fillStyle = accent;
  ctx.fillRect(x - 12, bookTop + 2, 4, 3);
  ctx.fillStyle = "#0284c7";
  ctx.fillRect(x - 11, bookTop + 3, 2, 1);

  ctx.fillStyle = "rgba(30, 41, 59, 0.45)";
  ctx.fillRect(x - 7, bookTop + 2, 4, 1);
  ctx.fillRect(x - 7, bookTop + 4, 4, 1);
  ctx.fillRect(x - 12, bookTop + 6, 9, 1);
  ctx.fillRect(x - 12, bookTop + 8, 7, 1);
  ctx.fillRect(x + 3, bookTop + 2, 9, 1);
  ctx.fillRect(x + 3, bookTop + 4, 8, 1);
  ctx.fillRect(x + 3, bookTop + 6, 9, 1);
  ctx.fillRect(x + 3, bookTop + 8, 6, 1);

  // Folha virando da direita para a esquerda
  if (turning) {
    const flipX = Math.round(x + 11 - turnU * 22);
    const arcY = Math.round(Math.sin(turnU * Math.PI) * 4);
    const leafW = Math.max(2, Math.round(Math.abs(Math.cos(turnU * Math.PI)) * 6) + 2);
    ctx.fillStyle = "rgba(15, 23, 42, 0.22)";
    ctx.fillRect(flipX - 1, bookTop + 2, leafW + 1, 8);
    ctx.fillStyle = "#f1f5f9";
    ctx.fillRect(flipX, bookTop - arcY, leafW, 9);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(flipX, bookTop - arcY, Math.max(1, leafW - 1), 8);
    ctx.fillStyle = "rgba(56, 189, 248, 0.45)";
    ctx.fillRect(flipX + 1, bookTop - arcY + 2, Math.max(1, leafW - 2), 1);
  }

  // Marcador azul-turquesa
  ctx.fillStyle = "#0ea5e9";
  ctx.fillRect(x - 1, bookTop + 13, 2, 3);
  ctx.fillStyle = "#7dd3fc";
  ctx.fillRect(x - 1, bookTop + 15, 1, 1);

  // Mãozinha esquerda fixa na borda + mão direita acompanhando a virada de página!
  const drawGripHand = (hx: number, hy: number) => {
    ctx.fillStyle = pal.skinOutline;
    ctx.fillRect(hx, hy, 5, 5);
    ctx.fillStyle = pal.skinMid;
    ctx.fillRect(hx + 1, hy + 1, 3, 3);
    ctx.fillStyle = pal.skinHi;
    ctx.fillRect(hx + 1, hy + 1, 2, 1);
  };
  drawGripHand(x - 19, bookTop + 5);
  const rhX = turning ? Math.round(x + 14 - Math.sin(turnU * Math.PI) * 12) : x + 14;
  const rhY = turning ? Math.round(bookTop + 5 - Math.sin(turnU * Math.PI) * 5) : bookTop + 5;
  drawGripHand(rhX, rhY);

  // Estrelinhas discretas de leitura
  for (let i = 0; i < 2; i++) {
    const p = (timeSec * 0.32 + i * 0.5) % 1;
    const alpha = Math.sin(p * Math.PI) * 0.65;
    if (alpha <= 0.05) continue;
    const side = i === 0 ? -1 : 1;
    const px = Math.round(x + side * (22 + Math.sin(timeSec * 2 + i) * 2));
    const py = Math.round(bookTop - 2 - p * 18);
    ctx.save();
    ctx.globalAlpha = alpha;
    drawPixelStar4(ctx, px, py, 1, accent, "#ffffff");
    ctx.restore();
  }

  ctx.restore();
}

export type ClimbVisualPhase =
  | "inspect"
  | "move-to-base"
  | "climb-up"
  | "walk-word"
  | "ledge-sit"
  | "hop-word"
  | "descend";

export interface ClimbEffectsOpts {
  cx: number;
  floorY: number;
  outfit: OutfitKind;
  phase: ClimbVisualPhase;
  timeSec: number;
  dir?: 1 | -1;
  wallSide?: -1 | 1;
  liftPx?: number;
  label?: string;
  landFlash?: number;
  showDanglingFeet?: boolean;
  isNullSignal?: boolean;
}

/**
 * Efeitos visuais de escalada em palavras e bordas da tela (`Mini-vnz1nxz`).
 * Obs.: para sentar na borda sem duplicar pés, use `drawLedgeSitScene` (que oculta as pernas em pé)
 * e passe `showDanglingFeet: false` aqui!
 */
export function drawClimbEffects(ctx: CanvasRenderingContext2D, opts: ClimbEffectsOpts): void {
  if (opts.isNullSignal) return;

  const { cx, floorY, outfit, phase, timeSec } = opts;
  const x = Math.round(cx);
  const y = Math.round(floorY);
  const dir = opts.dir ?? 1;
  const wallSide = opts.wallSide ?? dir;
  const liftPx = opts.liftPx ?? 0;
  const landFlash = clamp01(opts.landFlash ?? 0);
  const accent = CHIBI_PALETTE[outfit].accent;

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  if (phase === "inspect") {
    const pulse = (timeSec * 1.9) % 1;
    const alpha = Math.sin(pulse * Math.PI) * 0.85;
    const ix = Math.round(x + dir * 18);
    const iy = Math.round(y - 76 - pulse * 7);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "#0b1020";
    ctx.fillRect(ix - 2, iy + 1, 5, 3);
    ctx.fillStyle = accent;
    ctx.fillRect(ix, iy, 1, 1);
    ctx.fillRect(ix - 1, iy + 1, 3, 1);
    ctx.fillRect(ix - 2, iy + 2, 1, 1);
    ctx.fillRect(ix + 2, iy + 2, 1, 1);
    ctx.restore();
  } else if (phase === "climb-up") {
    const cadence = timeSec * 7.5;
    const handStep = Math.sin(cadence);
    const gripX = x + wallSide * 17;
    const handY = Math.round(y - 40 + handStep * 7);
    const footY = Math.round(y - 12 - handStep * 5);

    ctx.fillStyle = accent;
    ctx.fillRect(gripX - 1, handY, 3, 2);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(gripX, handY, 1, 1);

    for (let i = 0; i < 4; i++) {
      const p = (timeSec * 2.4 + i * 0.25) % 1;
      const a = Math.sin(p * Math.PI) * 0.78;
      if (a <= 0.05) continue;
      const baseY = i < 2 ? handY : footY;
      const px = Math.round(gripX - wallSide * (2 + p * 9));
      const py = Math.round(baseY + p * 12);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = i % 2 === 0 ? "#e2e8f0" : accent;
      ctx.fillRect(px, py, i % 2 === 0 ? 2 : 1, i % 2 === 0 ? 2 : 1);
      ctx.restore();
    }

    const blink = Math.floor(timeSec * 10) % 2 === 0;
    const ex = x - wallSide * 21;
    const ey = y - 56;
    ctx.fillStyle = blink ? "#fef08a" : accent;
    ctx.fillRect(ex, ey, 3, 1);
    ctx.fillRect(ex - wallSide, ey + 2, 2, 1);
    ctx.fillRect(ex + wallSide, ey + 5, 3, 1);
  } else if (phase === "walk-word") {
    ctx.fillStyle = "rgba(10, 14, 24, 0.55)";
    ctx.fillRect(x - 19, y - 1, 38, 3);
    ctx.fillStyle = accent;
    ctx.fillRect(x - 17, y, 34, 1);
    const glintX = Math.round(x - 14 + ((timeSec * 26) % 28));
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(glintX, y, 2, 1);
  } else if (phase === "ledge-sit") {
    // Quando as pernas reais de drawLedgeSitScene pendem para frente da borda, deixa a barra atrás delas (oclusão 3D!)
    if (opts.showDanglingFeet === false) {
      ctx.fillStyle = "rgba(10, 14, 24, 0.65)";
      ctx.fillRect(x - 22, y - 1, 13, 3);
      ctx.fillRect(x + 9, y - 1, 13, 3);
      ctx.fillStyle = accent;
      ctx.fillRect(x - 21, y, 12, 1);
      ctx.fillRect(x + 9, y, 12, 1);
    } else {
      ctx.fillStyle = "rgba(10, 14, 24, 0.65)";
      ctx.fillRect(x - 21, y - 1, 42, 3);
      ctx.fillStyle = accent;
      ctx.fillRect(x - 20, y, 40, 1);
    }

    // Só desenha pezinhos fallback se explicitamente solicitado (drawLedgeSitScene já desenha as 2 pernas reais!)
    if (opts.showDanglingFeet === true) {
      const pal = CHIBI_PALETTE[outfit];
      const swingL = Math.round(Math.sin(timeSec * 3.8) * 2.2);
      const swingR = Math.round(Math.sin(timeSec * 3.8 + Math.PI) * 2.2);
      for (const [fx, sw] of [
        [x - 6, swingL],
        [x + 5, swingR]
      ] as const) {
        const sx = Math.round(fx + sw * 0.6);
        const sy = Math.min(y + 5, y + 2 + (sw > 0 ? 1 : 0));
        ctx.fillStyle = pal.outline;
        ctx.fillRect(sx - 2, y + 1, 4, 3);
        ctx.fillStyle = pal.pantsMid;
        ctx.fillRect(sx - 1, y + 1, 2, 2);
        ctx.fillStyle = pal.outline;
        ctx.fillRect(sx - 2, sy + 1, 6, 4);
        ctx.fillStyle = pal.shoeBody;
        ctx.fillRect(sx - 1, sy + 2, 4, 2);
        ctx.fillStyle = pal.shoeSole;
        ctx.fillRect(sx - 1, sy + 3, 4, 1);
      }
    }

    const chillP = (timeSec * 0.55) % 1;
    const chillA = Math.sin(chillP * Math.PI) * 0.72;
    if (chillA > 0.05) {
      ctx.save();
      ctx.globalAlpha = chillA;
      drawPixelStar4(ctx, x + 21, y - 62 - chillP * 10, 1, accent, "#ffffff");
      ctx.restore();
    }
  } else if (phase === "hop-word") {
    const footY = Math.round(y - liftPx);
    for (let i = 0; i < 3; i++) {
      const a = (0.7 - i * 0.2) * (liftPx > 1 ? 1 : 0.45);
      const tx = Math.round(x - dir * (6 + i * 7));
      const ty = Math.round(footY + 2 + i * 3);
      ctx.save();
      ctx.globalAlpha = Math.max(0, a);
      ctx.fillStyle = i === 0 ? "#ffffff" : accent;
      ctx.fillRect(tx, ty, 3 - Math.min(2, i), 2);
      ctx.restore();
    }
  } else if (phase === "descend") {
    const windAlpha = 0.55 + 0.25 * Math.sin(timeSec * 14);
    ctx.save();
    ctx.globalAlpha = windAlpha;
    ctx.fillStyle = "#e2e8f0";
    const shift = Math.round((timeSec * 36) % 12);
    ctx.fillRect(x - 22, y - 58 + shift, 1, 7);
    ctx.fillRect(x + 21, y - 52 + ((shift + 5) % 12), 1, 7);
    ctx.fillStyle = accent;
    ctx.fillRect(x - 19, y - 42 + ((shift + 3) % 10), 1, 5);
    ctx.fillRect(x + 18, y - 38 + ((shift + 8) % 10), 1, 5);
    ctx.restore();
  }

  if (landFlash > 0.02) {
    const spread = Math.round((1 - landFlash) * 16);
    ctx.save();
    ctx.globalAlpha = landFlash * 0.88;
    ctx.fillStyle = "#e2e8f0";
    ctx.fillRect(x - 8 - spread, y - 2, 4, 2);
    ctx.fillRect(x + 4 + spread, y - 2, 4, 2);
    ctx.fillStyle = accent;
    ctx.fillRect(x - 13 - spread, y - 4, 2, 2);
    ctx.fillRect(x + 11 + spread, y - 4, 2, 2);
    drawPixelStar4(ctx, x, y - 1, 2, accent, "#ffffff");
    ctx.restore();
  }

  const cleanLabel = opts.label?.trim().slice(0, 12) ?? "";
  if (cleanLabel && (phase === "walk-word" || phase === "ledge-sit" || phase === "climb-up")) {
    ctx.save();
    ctx.font = "bold 8px monospace";
    const textW = Math.min(70, Math.ceil(ctx.measureText(cleanLabel).width));
    const pillW = textW + 8;
    const pillH = 11;
    const rawPx = phase === "ledge-sit" ? x + 24 : Math.round(x - pillW / 2);
    const pillX = Math.max(4, Math.min(144 - pillW, rawPx));
    const pillY = phase === "ledge-sit" ? y - 14 : Math.min(136, y + 2);

    ctx.fillStyle = "rgba(10, 14, 24, 0.82)";
    ctx.fillRect(pillX, pillY, pillW, pillH);
    ctx.fillStyle = accent;
    ctx.fillRect(pillX, pillY, pillW, 1);
    ctx.fillRect(pillX, pillY + pillH - 1, pillW, 1);
    ctx.fillRect(pillX, pillY, 1, pillH);
    ctx.fillRect(pillX + pillW - 1, pillY, 1, pillH);

    ctx.fillStyle = "#f1f5f9";
    ctx.textBaseline = "top";
    ctx.fillText(cleanLabel, pillX + 4, pillY + 2, pillW - 6);
    ctx.restore();
  }

  ctx.restore();
}

export interface LedgeSitSceneOpts {
  movImg: HTMLImageElement;
  rotinaImg?: HTMLImageElement | null;
  frameIndex: number;
  flip?: boolean;
  headX?: number;
  headY?: number;
  tilt?: number;
  scaleX?: number;
  scaleY?: number;
  isNullSignal?: boolean;
}

/**
 * Cena completa de Sentar na Borda/Palavra (`ledge-sit`) exclusiva do Mini-vnz1nxz:
 * Usa o atlas pixel-art dedicado `*-rotina.webp` (Row 4 Cols 2–3: sentado apoiando as mãos
 * com as 2 pernas balançando alternadamente abaixo da palavra!).
 */
export function drawLedgeSitScene(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  outfit: OutfitKind,
  timeSec: number,
  opts: LedgeSitSceneOpts
): void {
  if (opts.isNullSignal) return;

  if (isRoutineAtlasReady(opts.rotinaImg)) {
    const col = Math.floor(timeSec * 2.1) % 2 === 0 ? 2 : 3;
    const sway = Math.sin(timeSec * 2.6) * 0.025;
    drawRoutineAtlasFrame(ctx, opts.rotinaImg, 4, col, cx, floorY, {
      tilt: (opts.tilt ?? 0) * 0.4 + sway,
      scaleX: opts.scaleX ?? 1,
      scaleY: opts.scaleY ?? 1,
      offsetY: 3
    });
    return;
  }

  if (!opts.movImg || !opts.movImg.complete || opts.movImg.naturalWidth === 0) return;

  const pal = CHIBI_PALETTE[outfit];
  const scaleX = opts.scaleX ?? 1;
  const scaleY = opts.scaleY ?? 1;
  const tilt = opts.tilt ?? 0;
  const flip = Boolean(opts.flip);

  // 1) Tronco, braços e cabeça reais do atlas com as pernas em pé removidas (y>=166) — quadril assentado firme na borda!
  const seatDropPx = 15;
  ctx.save();
  ctx.translate(cx, floorY + seatDropPx);
  ctx.rotate(tilt);
  ctx.scale((flip ? -1 : 1) * RIG_MOV_SCALE * scaleX, RIG_MOV_SCALE * scaleY);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const offsetX = (opts.headX ?? 0) * (flip ? -1 : 1);
  drawMovMaskedCell(ctx, opts.movImg, opts.frameIndex, "lower-legs", offsetX, opts.headY ?? 0, outfit);
  ctx.restore();

  // 2) Coxas apoiadas na borda + 2 perninhas dobradas balançando claramente abaixo de floorY (y <= 146px!)
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  const drawDanglingLeg = (hipX: number, phaseOffset: number) => {
    const swing = Math.sin(timeSec * 3.8 + phaseOffset);
    const kneeX = hipX + swing * 1.2;
    const kneeY = floorY + 0.6;
    const ankleX = hipX + swing * 3.8;
    const ankleY = floorY + 5.8 - Math.abs(swing) * 0.8;

    drawCapsule(ctx, hipX, floorY - 3.6, kneeX, kneeY, 4.8, 1.3, pal.outline, pal.pantsMid, undefined, pal.pantsDark);
    drawCapsule(ctx, kneeX, kneeY, ankleX, ankleY, 4.1, 1.3, pal.outline, pal.pantsMid, undefined, pal.pantsDark);

    const shoeDir = hipX < cx ? -1 : 1;
    ctx.save();
    ctx.translate(ankleX, ankleY + 0.9);
    ctx.rotate(swing * 0.26);
    ctx.fillStyle = pal.outline;
    ctx.beginPath();
    ctx.roundRect(-3.8 + shoeDir * 0.6, -2.0, 7.8, 4.4, 2);
    ctx.fill();
    ctx.fillStyle = pal.shoeBody;
    ctx.beginPath();
    ctx.roundRect(-2.7 + shoeDir * 0.6, -1.1, 5.6, 2.2, 1.1);
    ctx.fill();
    ctx.fillStyle = pal.shoeSole;
    ctx.fillRect(-2.7 + shoeDir * 0.6, 0.8, 5.6, 1.0);
    ctx.restore();
  };

  drawDanglingLeg(cx - 5.2, 0);
  drawDanglingLeg(cx + 5.2, Math.PI);
  ctx.restore();
}

export interface WallClimbSceneOpts {
  movImg: HTMLImageElement;
  rotinaImg?: HTMLImageElement | null;
  wallSide: -1 | 1;
  tilt?: number;
  scaleX?: number;
  scaleY?: number;
  isNullSignal?: boolean;
}

/**
 * Cena completa de Escalada na Parede/Borda (`climb-up` wall) exclusiva do Mini-vnz1nxz:
 * Usa o atlas pixel-art dedicado `*-rotina.webp` (Row 5 Cols 2–3: passada alternada esquerda/direita com sorriso confiante!).
 */
export function drawWallClimbScene(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  outfit: OutfitKind,
  timeSec: number,
  opts: WallClimbSceneOpts
): void {
  if (opts.isNullSignal) return;

  if (isRoutineAtlasReady(opts.rotinaImg)) {
    const stride = Math.floor(timeSec * 4.8) % 2;
    const col = stride === 0 ? 2 : 3;
    const bob = Math.sin(timeSec * 9.6) * 1.4;
    const tilt = (opts.tilt ?? 0) + (stride === 0 ? -0.035 : 0.035);
    drawRoutineAtlasFrame(ctx, opts.rotinaImg, 5, col, cx, floorY, {
      tilt,
      scaleX: opts.scaleX ?? 1,
      scaleY: opts.scaleY ?? 1,
      offsetY: bob
    });
    return;
  }

  if (!opts.movImg || !opts.movImg.complete || opts.movImg.naturalWidth === 0) return;

  const pal = CHIBI_PALETTE[outfit];
  const scaleX = opts.scaleX ?? 1;
  const scaleY = opts.scaleY ?? 1;
  const wallSide = opts.wallSide;
  const cadence = timeSec * 7.4;
  const phaseA = Math.sin(cadence);
  const phaseB = -phaseA;
  const shX = outfit === "casual" ? 22 : 25;
  const shY = outfit === "casual" ? -94 : -96;

  ctx.save();
  ctx.translate(cx, floorY);
  ctx.rotate((opts.tilt ?? 0) + wallSide * phaseA * 0.045);
  ctx.scale(wallSide * RIG_MOV_SCALE * scaleX, RIG_MOV_SCALE * scaleY);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  // Helper para perna escalando (joelho dobrando/estendendo com pé firme)
  const drawClimbLeg = (hipX: number, lift: number, sideSign: -1 | 1, darker: boolean) => {
    const footX = hipX + sideSign * 6 + lift * 4;
    const footY = -12 - lift * 26;
    const knee = solveTwoBoneIK(hipX, -54, footX, footY, 24, 24, sideSign);
    const body = darker ? pal.pantsDark : pal.pantsMid;
    drawCapsule(ctx, hipX, -52, knee.ex, knee.ey, 13.5, 3.2, pal.outline, body);
    drawCapsule(ctx, knee.ex, knee.ey, knee.hx, knee.hy, 12, 3.2, pal.outline, body);
    // Tênis apoiado no degrau
    ctx.save();
    ctx.translate(knee.hx + sideSign * 2, knee.hy + 1.5);
    ctx.fillStyle = pal.outline;
    ctx.beginPath();
    ctx.roundRect(-11, -7, 22, 13.5, 5);
    ctx.fill();
    ctx.fillStyle = pal.shoeBody;
    ctx.beginPath();
    ctx.roundRect(-8, -4.5, 16, 7, 3);
    ctx.fill();
    ctx.fillStyle = pal.shoeSole;
    ctx.fillRect(-8, 2.2, 16, 2.6);
    ctx.restore();
  };

  // 1) Pernas alternando por baixo do tronco (esquerda vs direita em oposição aos braços!)
  drawClimbLeg(-14, (phaseB + 1) * 0.5, -1, true);
  drawClimbLeg(14, (phaseA + 1) * 0.5, 1, false);

  // 2) Cabeça e tronco reais com expressão confiante (`smirk`) olhando para cima (sem cara de susto!)
  drawMovMaskedCell(ctx, opts.movImg, MOV_POSE.smirk, "arms-and-legs", 2, -5, outfit);

  // 3) Os dois braços articulados escalando pelos ombros reais (abertos para fora das bochechas, rosto 100% livre!)
  const leftHandY = -112 - phaseA * 26;
  const leftHandX = -shX - 18 + phaseA * 3;
  const leftArm = solveTwoBoneIK(-shX, shY, leftHandX, leftHandY, 26, 25, 1);
  drawArticulatedChibiArm(ctx, outfit, -shX, shY, leftArm.ex, leftArm.ey, leftArm.hx, leftArm.hy, {
    bicepFlex: Math.max(0, -phaseA) * 0.35
  });

  const rightHandY = -112 - phaseB * 26;
  const rightHandX = shX + 18 + phaseB * 3;
  const rightArm = solveTwoBoneIK(shX, shY, rightHandX, rightHandY, 26, 25, -1);
  drawArticulatedChibiArm(ctx, outfit, shX, shY, rightArm.ex, rightArm.ey, rightArm.hx, rightArm.hy, {
    bicepFlex: Math.max(0, -phaseB) * 0.35
  });

  ctx.restore();
}

/**
 * Efeito visual leve de bocejo/sonolência (`yawn`) exclusivo do Mini-vnz1nxz.
 */
export function drawYawnBubble(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  timeSec: number,
  opts?: { isNullSignal?: boolean }
): void {
  if (opts?.isNullSignal) return;
  const x = Math.round(cx);
  const y = Math.round(floorY);

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  const breath = (timeSec * 0.9) % 1;
  const puffAlpha = Math.sin(breath * Math.PI) * 0.65;
  if (puffAlpha > 0.05) {
    const px = Math.round(x + 15 + breath * 9);
    const py = Math.round(y - 44 - breath * 4);
    ctx.save();
    ctx.globalAlpha = puffAlpha;
    ctx.fillStyle = "#e0e7ff";
    ctx.fillRect(px, py, 2, 1);
    ctx.fillRect(px + 2, py - 1, 2, 1);
    ctx.fillRect(px + 1, py + 2, 3, 1);
    ctx.restore();
  }

  const zColors = ["#c4b5fd", "#bae6fd"];
  for (let i = 0; i < 2; i++) {
    const p = (timeSec * 0.28 + i * 0.5) % 1;
    const alpha = Math.sin(p * Math.PI) * 0.68;
    const zx = x + 16 + p * 12 + Math.sin(timeSec * 1.8 + i * 2) * 2;
    const zy = y - 62 - p * 22;
    drawPixelZ(ctx, zx, zy, i === 0 ? "sm" : "md", zColors[i], alpha);
  }

  const twinkle = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(timeSec * 2.6));
  ctx.save();
  ctx.globalAlpha = twinkle;
  const mx = x - 20;
  const my = y - 64;
  ctx.fillStyle = "#fde68a";
  ctx.fillRect(mx + 1, my, 2, 1);
  ctx.fillRect(mx, my + 1, 2, 3);
  ctx.fillRect(mx + 1, my + 4, 2, 1);
  ctx.restore();

  ctx.restore();
}

/**
 * Efeito visual estiloso de troca automática de roupa na rotina (`wardrobe`) — Mini-vnz1nxz.
 */
export function drawWardrobeSparkle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  outfit: OutfitKind,
  progress: number,
  opts?: { isNullSignal?: boolean }
): void {
  if (opts?.isNullSignal) return;
  const p = clamp01(progress);
  if (p <= 0.01 || p >= 0.99) return;

  const x = Math.round(cx);
  const y = Math.round(floorY);
  const isDigital = outfit === "digital";
  const primary = isDigital ? "#22d3ee" : "#fbbf24";
  const secondary = isDigital ? "#a855f7" : "#fb7185";
  const env = Math.sin(p * Math.PI);

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  const flashEnv = Math.exp(-Math.pow((p - 0.48) / 0.19, 2));
  if (flashEnv > 0.04) {
    const flashR = 26 + p * 10;
    const grad = ctx.createRadialGradient(x, y - 40, 2, x, y - 40, flashR);
    grad.addColorStop(
      0,
      isDigital
        ? `rgba(34, 211, 238, ${(flashEnv * 0.36).toFixed(3)})`
        : `rgba(251, 191, 36, ${(flashEnv * 0.36).toFixed(3)})`
    );
    grad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y - 40, flashR, 0, Math.PI * 2);
    ctx.fill();
  }

  for (let ring = 0; ring < 2; ring++) {
    const rp = clamp01(p * 1.25 - ring * 0.22);
    if (rp <= 0.02 || rp >= 0.98) continue;
    const ringAlpha = Math.sin(rp * Math.PI) * 0.85;
    const ringY = Math.round(y - 6 - rp * 68);
    const rx = 18 + Math.sin(rp * Math.PI) * 10;
    ctx.save();
    ctx.globalAlpha = ringAlpha;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + p * Math.PI * 4 + ring;
      const sx = Math.round(x + Math.cos(a) * rx);
      const sy = Math.round(ringY + Math.sin(a) * 4);
      ctx.fillStyle = i % 2 === 0 ? primary : secondary;
      ctx.fillRect(sx, sy, 2, 1);
    }
    ctx.restore();
  }

  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2 + p * Math.PI * 3.4;
    const radius = 14 + Math.sin(p * Math.PI) * 16 + (i % 2) * 4;
    const sx = Math.round(x + Math.cos(angle) * radius);
    const sy = Math.round(y - 12 - p * 56 + Math.sin(angle * 2) * 8 + ((i % 3) - 1) * 9);
    const starAlpha = env * (0.65 + 0.35 * Math.sin(angle + p * 8));
    if (starAlpha <= 0.05) continue;
    ctx.save();
    ctx.globalAlpha = Math.min(1, starAlpha);
    drawPixelStar4(ctx, sx, sy, i % 3 === 0 ? 2 : 1, i % 2 === 0 ? primary : secondary, "#ffffff");
    ctx.restore();
  }

  ctx.restore();
}

const PIXEL_NOTE_SINGLE = [
  "..XX",
  "..XX",
  "..X.",
  "..X.",
  "XXX.",
  "XXX."
];

const PIXEL_NOTE_DOUBLE = [
  "..XXXXX",
  "..XXXXX",
  "..X...X",
  "..X...X",
  "XXX.XXX",
  "XXX.XXX"
];

function drawPixelMusicNote(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  doubleNote: boolean,
  color: string,
  alpha: number
): void {
  if (alpha <= 0.03) return;
  const rx = Math.round(x);
  const ry = Math.round(y);
  const rows = doubleNote ? PIXEL_NOTE_DOUBLE : PIXEL_NOTE_SINGLE;

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = alpha * 0.78;
  ctx.fillStyle = "#0b1020";
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      if (rows[r][c] === "X") ctx.fillRect(rx + c + 1, ry + r + 1, 1, 1);
    }
  }
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      if (rows[r][c] === "X") ctx.fillRect(rx + c, ry + r, 1, 1);
    }
  }
  ctx.restore();
}

export interface MusicSceneOpts {
  headOffsetX?: number;
  headOffsetY?: number;
  bodyShiftX?: number;
  bodyShiftY?: number;
  tilt?: number;
  scaleX?: number;
  scaleY?: number;
  isNullSignal?: boolean;
}

/**
 * Cena de Música (`music`) exclusiva do Mini-vnz1nxz (`digital` e `casual`):
 * Fone over-ear calibrado pixel a pixel sobre as orelhas reais (`±14.6px, -51.8px`) e topo do cabelo (`-73.6px`),
 * acompanhando exatamente a ordem de transform do sprite (bodyShift -> rotate -> scale -> headOffset) sem nunca flutuar!
 */
export function drawMusicScene(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  outfit: OutfitKind,
  timeSec: number,
  opts?: MusicSceneOpts
): void {
  if (opts?.isNullSignal) return;

  const pal = CHIBI_PALETTE[outfit];
  const isDigital = outfit === "digital";
  const accent = pal.accent;
  const accent2 = pal.accent2;
  const bandOut = "#0b0f19";
  const bandMid = isDigital ? "#273147" : "#3d312e";
  const bandHi = isDigital ? "#526382" : "#6b5954";

  const tilt = opts?.tilt ?? 0;
  const scaleX = opts?.scaleX ?? 1;
  const scaleY = opts?.scaleY ?? 1;
  const bx = opts?.bodyShiftX ?? 0;
  const by = opts?.bodyShiftY ?? 0;
  const hx = opts?.headOffsetX ?? 0;
  const hy = opts?.headOffsetY ?? 0;
  // Digital tem cabelo 0.6px mais alto que Casual no atlas (idle top: -75.2 vs -73.8)
  const crownY = isDigital ? -74.0 : -73.2;
  const earY = isDigital ? -52.2 : -52.0;

  // 1) Fone de ouvido na MESMA ordem de transform do sprite em pé (translate body -> rotate -> scale -> translate head)!
  ctx.save();
  ctx.translate(cx + bx, floorY + by);
  ctx.rotate(tilt);
  ctx.scale(scaleX, scaleY);
  ctx.translate(hx, hy);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  // Arco superior bem colado no contorno real do cabelo/têmporas (ZERO vão de ar!)
  ctx.strokeStyle = bandOut;
  ctx.lineWidth = 4.4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-14.6, earY - 3.0);
  ctx.bezierCurveTo(-15.0, crownY + 2.5, -8.5, crownY, 0, crownY);
  ctx.bezierCurveTo(8.5, crownY, 15.0, crownY + 2.5, 14.6, earY - 3.0);
  ctx.stroke();

  ctx.strokeStyle = bandMid;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(-14.6, earY - 3.0);
  ctx.bezierCurveTo(-15.0, crownY + 2.5, -8.5, crownY, 0, crownY);
  ctx.bezierCurveTo(8.5, crownY, 15.0, crownY + 2.5, 14.6, earY - 3.0);
  ctx.stroke();

  // Destaque acolchoado colorido no topo do arco
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(-5.8, crownY + 0.1);
  ctx.lineTo(5.8, crownY + 0.1);
  ctx.stroke();

  // Conchas over-ear encaixadas diretamente sobre as orelhas reais (±14.6, earY = -52)
  const pulseOn = Math.sin(timeSec * 8.2) > -0.15;
  for (const side of [-1, 1]) {
    const cupW = 5.4;
    const cupH = 10.2;
    const ex = side < 0 ? -17.4 : 12.0;
    const ey = earY - cupH * 0.5;
    ctx.fillStyle = bandOut;
    ctx.beginPath();
    ctx.roundRect(ex, ey, cupW, cupH, 2.4);
    ctx.fill();

    // Almofadinha colada na orelha
    ctx.fillStyle = "#1a2234";
    ctx.fillRect(side < 0 ? ex + 3.6 : ex + 0.7, ey + 1.2, 1.1, cupH - 2.4);

    // Carcaça principal
    ctx.fillStyle = bandMid;
    ctx.beginPath();
    ctx.roundRect(side < 0 ? ex + 0.9 : ex + 1.5, ey + 0.9, 3.0, cupH - 1.8, 1.4);
    ctx.fill();

    ctx.fillStyle = bandHi;
    ctx.fillRect(side < 0 ? ex + 1.1 : ex + 1.7, ey + 1.2, 2.4, 1.6);

    // LED lateral pulsando na batida
    ctx.fillStyle = pulseOn ? accent : accent2;
    ctx.beginPath();
    ctx.roundRect(side < 0 ? ex + 1.5 : ex + 2.3, ey + 3.4, 1.6, 3.8, 0.8);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(side < 0 ? ex + 1.7 : ex + 2.5, ey + 3.8, 0.8, 1.0);
  }

  // Ondinhas sonoras sutis saindo dos fones
  const wavePhase = (timeSec * 3.2) % 1;
  const waveAlpha = Math.sin(wavePhase * Math.PI) * 0.72;
  if (waveAlpha > 0.05) {
    const spread = wavePhase * 4.5;
    ctx.save();
    ctx.globalAlpha = waveAlpha;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.3;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(-18.2 - spread, earY, 3.6, Math.PI * 0.72, Math.PI * 1.28);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(18.2 + spread, earY, 3.6, -Math.PI * 0.28, Math.PI * 0.28);
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();

  // 2) Notas musicais flutuando + mini equalizador discreto em espaço de tela (sem bater no balão!)
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  const noteColors = [accent, accent2, "#fef08a"];
  for (let i = 0; i < 3; i++) {
    const p = (timeSec * 0.46 + i * 0.34) % 1;
    const alpha = Math.sin(p * Math.PI) * 0.92;
    const side = i === 1 ? -1 : 1;
    const nx = cx + bx + hx + side * (20 + p * 10) + Math.sin(timeSec * 3.8 + i * 2.1) * 3;
    const ny = floorY + by + hy - 66 - p * 22;
    drawPixelMusicNote(ctx, nx, ny, i !== 0, noteColors[i], alpha);
  }

  const eqX = Math.round(cx + 24);
  const eqBaseY = Math.round(floorY - 2);
  ctx.fillStyle = "rgba(10, 14, 24, 0.58)";
  ctx.fillRect(eqX - 1, eqBaseY - 11, 17, 12);
  for (let i = 0; i < 5; i++) {
    const h = 2 + Math.round((0.5 + 0.5 * Math.sin(timeSec * (8.5 + i * 1.9) + i * 1.3)) * 7);
    const bx = eqX + i * 3;
    ctx.fillStyle = i % 2 === 0 ? accent : accent2;
    ctx.fillRect(bx, eqBaseY - h, 2, h);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(bx, eqBaseY - h, 2, 1);
  }
  ctx.restore();
}

export interface BicepsSceneOpts {
  movImg?: HTMLImageElement | null;
  rotinaImg?: HTMLImageElement | null;
  frameIndex?: number;
  headX?: number;
  headY?: number;
  tilt?: number;
  scaleX?: number;
  scaleY?: number;
  isNullSignal?: boolean;
  dir?: 1 | -1;
}

/**
 * Cena de Rosca Bíceps (`biceps`) exclusiva do Mini-vnz1nxz (`digital` e `casual`):
 * Usa o atlas pixel-art dedicado `*-rotina.webp` (Row 1: 4 quadros — estendido, subindo, pico sorrindo, descendo)
 * com proporção 100% real do braço + faíscas de contração no pico e gotinha de suor.
 */
export function drawBicepsScene(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  outfit: OutfitKind,
  phaseSec: number,
  timeSec: number,
  opts?: BicepsSceneOpts
): void {
  if (opts?.isNullSignal) return;

  if (isRoutineAtlasReady(opts?.rotinaImg)) {
    const pal = CHIBI_PALETTE[outfit];
    const accent = pal.accent;
    const dir = opts?.dir ?? 1;
    // Ciclo suave de 4 fases (~1.4s por rep): 0 (embaixo) -> 1 (subindo) -> 2 (pico!) -> 3 (descendo)
    const cycle = ((phaseSec % 1.4) + 1.4) % 1.4;
    const u = cycle / 1.4;
    const col = u < 0.24 ? 0 : u < 0.46 ? 1 : u < 0.76 ? 2 : 3;
    const isPeak = col === 2;
    const repPulse = Math.sin(u * Math.PI);

    drawRoutineAtlasFrame(ctx, opts.rotinaImg, 1, col, cx, floorY, {
      flip: dir === -1,
      tilt: -dir * 0.024 * repPulse,
      scaleX: (opts?.scaleX ?? 1) * (1 + repPulse * 0.016),
      scaleY: (opts?.scaleY ?? 1) * (1 - repPulse * 0.012)
    });

    // Faíscas discretas no pico da contração + gotinha de suor
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (isPeak) {
      drawPixelStar4(ctx, cx + dir * 24, floorY - 46, 2, "#fef08a", "#ffffff");
      drawPixelStar4(ctx, cx + dir * 16, floorY - 52, 1, accent, "#ffffff");
    }
    const sweatP = (timeSec * 1.05) % 1;
    const sweatA = Math.sin(sweatP * Math.PI) * 0.8;
    if (sweatA > 0.08) {
      const sx = Math.round(cx - dir * (16 + sweatP * 6));
      const sy = Math.round(floorY - 62 - Math.sin(sweatP * Math.PI) * 4 + sweatP * sweatP * 8);
      ctx.globalAlpha = sweatA;
      ctx.fillStyle = "#0c4a6e";
      ctx.fillRect(sx, sy, 3, 4);
      ctx.fillStyle = "#38bdf8";
      ctx.fillRect(sx + 1, sy + 1, 1, 2);
    }
    ctx.restore();
    return;
  }

  const pal = CHIBI_PALETTE[outfit];
  const isDigital = outfit === "digital";
  const accent = pal.accent;
  const dir = opts?.dir ?? 1;

  // Ciclo suave de repetição (~1.35s por rep): 0 = braço estendido embaixo, 1 = contraído lá em cima!
  const repPhase = (phaseSec * (Math.PI * 2)) / 1.35;
  const curl = 0.5 - 0.5 * Math.cos(repPhase);

  const x = Math.round(cx);
  const y = Math.round(floorY);

  // 1) Toalhinha dobrada + segundo haltere descansando no chão à esquerda
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  const propX = x - dir * 32;
  ctx.fillStyle = "rgba(7, 9, 16, 0.34)";
  ctx.fillRect(propX - 9, y - 1, 18, 2);

  ctx.fillStyle = "#0f172a";
  ctx.fillRect(propX - 8, y - 5, 16, 5);
  ctx.fillStyle = isDigital ? "#0e7490" : "#e2e8f0";
  ctx.fillRect(propX - 7, y - 4, 14, 3);
  ctx.fillStyle = accent;
  ctx.fillRect(propX - 6, y - 3, 12, 1);

  ctx.fillStyle = "#090d16";
  ctx.fillRect(propX - 7, y - 10, 4, 6);
  ctx.fillRect(propX + 3, y - 10, 4, 6);
  ctx.fillRect(propX - 3, y - 8, 6, 2);
  ctx.fillStyle = "#475569";
  ctx.fillRect(propX - 6, y - 9, 2, 4);
  ctx.fillRect(propX + 4, y - 9, 2, 4);
  ctx.fillStyle = "#cbd5e1";
  ctx.fillRect(propX - 3, y - 8, 6, 1);
  ctx.restore();

  // 2) Personagem real (braço direito mascarado!) + braço direito articulado fazendo rosca bíceps!
  const scaleX = opts?.scaleX ?? 1;
  const scaleY = opts?.scaleY ?? 1;
  const tilt = (opts?.tilt ?? 0) - dir * 0.045 * curl;
  const headX = opts?.headX ?? 0;
  const headY = (opts?.headY ?? 0) + curl * 1.4;

  ctx.save();
  ctx.translate(cx, floorY);
  ctx.rotate(tilt);
  ctx.scale(dir * RIG_MOV_SCALE * scaleX, RIG_MOV_SCALE * scaleY);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  if (opts?.movImg && opts.movImg.complete && opts.movImg.naturalWidth > 0) {
    // Nunca usar MOV_POSE.focus (que é pose de digitar!): usa smirk/idle/look frontal limpo!
    const safePose =
      opts.frameIndex !== undefined && opts.frameIndex !== MOV_POSE.focus && opts.frameIndex !== MOV_POSE.typing
        ? opts.frameIndex
        : MOV_POSE.smirk;
    drawMovMaskedCell(ctx, opts.movImg, safePose, "right-arm", headX * dir, headY, outfit);
  }

  // Articulação anatômica real da rosca bíceps em 176x228 com escorço frontal natural:
  // Ombro calibrado por roupa; cotovelo firme perto da cintura; mão sobe em arco curto para o ombro (nunca vareta horizontal!)
  const shoulderX = outfit === "casual" ? 22 : 26;
  const shoulderY = outfit === "casual" ? -94 : -96;
  const elbowX = shoulderX + 10 + curl * 2.5;
  const elbowY = -63 - curl * 4.5;
  // Escorço natural: embaixo (+12, -37), meio (+20, -64 — vindo pra frente!), topo (+10, -96 — contraído no ombro!)
  const arcSwing = Math.sin(curl * Math.PI);
  const handX = shoulderX + 12 + arcSwing * 9 - curl * 2;
  const handY = -37 - curl * 59;
  const forearmAngle = Math.atan2(handY - elbowY, handX - elbowX);

  // Braço + antebraço com bíceps inchando na contração (mão desenhada em volta da barra do haltere!)
  drawArticulatedChibiArm(ctx, outfit, shoulderX, shoulderY, elbowX, elbowY, handX, handY, {
    bicepFlex: curl,
    drawHand: false
  });

  // Haltere metálico proporcional preso exatamente no punho fechado!
  ctx.save();
  ctx.translate(handX, handY);
  ctx.rotate(0.22 - curl * 0.40);

  // Barra cromada central (-21..+21)
  ctx.fillStyle = "#090d16";
  ctx.beginPath();
  ctx.roundRect(-22, -5, 44, 10, 3);
  ctx.fill();
  ctx.fillStyle = "#94a3b8";
  ctx.fillRect(-18, -2.5, 36, 5);
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(-17, -2.2, 34, 1.8);

  // Anilhas duplas proporcionais nos dois lados do haltere
  for (const side of [-1, 1]) {
    // Anilha interna
    const ix = side < 0 ? -16 : 9;
    ctx.fillStyle = "#090d16";
    ctx.beginPath();
    ctx.roundRect(ix, -14, 7.5, 28, 3);
    ctx.fill();
    ctx.fillStyle = "#334155";
    ctx.beginPath();
    ctx.roundRect(ix + 1.6, -11.8, 4.3, 23.6, 2);
    ctx.fill();
    ctx.fillStyle = accent;
    ctx.fillRect(side < 0 ? -9.5 : 8.0, -8, 2.0, 16);

    // Anilha externa
    const ox = side < 0 ? -23 : 15.5;
    ctx.fillStyle = "#090d16";
    ctx.beginPath();
    ctx.roundRect(ox, -11.5, 7.8, 23, 3);
    ctx.fill();
    ctx.fillStyle = "#475569";
    ctx.beginPath();
    ctx.roundRect(ox + 1.8, -9.2, 4.2, 18.4, 2);
    ctx.fill();
    ctx.fillStyle = "#94a3b8";
    ctx.fillRect(ox + 2.0, -8, 1.6, 10);
  }

  // Punho fechado abraçando a barra por cima!
  ctx.fillStyle = pal.skinOutline;
  ctx.beginPath();
  ctx.roundRect(-8.8, -8.4, 17.6, 16.8, 5.6);
  ctx.fill();
  ctx.fillStyle = pal.skinMid;
  ctx.beginPath();
  ctx.roundRect(-6.4, -6.0, 12.8, 12.0, 4.2);
  ctx.fill();
  ctx.fillStyle = pal.skinHi;
  ctx.beginPath();
  ctx.roundRect(-5.0, -4.8, 9.2, 3.6, 1.8);
  ctx.fill();
  // Linhas dos dedos fechados
  ctx.fillStyle = pal.skinDark;
  ctx.fillRect(-2.2, -0.8, 1.4, 5.4);
  ctx.fillRect(1.8, -0.8, 1.4, 5.4);
  ctx.restore();
  void forearmAngle;

  ctx.restore();

  // 3) Faíscas de contração máxima + gotinha de suor em coordenadas de tela 148x148
  const screenHandX = cx + dir * handX * RIG_MOV_SCALE;
  const screenHandY = floorY + handY * RIG_MOV_SCALE;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  if (curl > 0.78) {
    const peak = (curl - 0.78) / 0.22;
    ctx.globalAlpha = Math.min(1, peak * 1.15);
    drawPixelStar4(ctx, screenHandX + dir * 10, screenHandY - 9, 2, "#fef08a", "#ffffff");
    drawPixelStar4(ctx, screenHandX - dir * 2, screenHandY - 13, 1, accent, "#ffffff");
    ctx.fillStyle = accent;
    ctx.fillRect(Math.round(screenHandX + dir * 12), Math.round(screenHandY - 2), 3, 1);
    ctx.fillRect(Math.round(screenHandX + dir * 13), Math.round(screenHandY + 1), 2, 1);
  }

  const sweatP = (timeSec * 1.1) % 1;
  const sweatA = Math.sin(sweatP * Math.PI) * 0.85;
  if (sweatA > 0.08) {
    const sx = Math.round(cx + dir * (16 + sweatP * 8));
    const sy = Math.round(floorY - 60 - Math.sin(sweatP * Math.PI) * 5 + sweatP * sweatP * 9);
    ctx.globalAlpha = sweatA;
    ctx.fillStyle = "#0c4a6e";
    ctx.fillRect(sx, sy, 3, 4);
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(sx + 1, sy + 1, 1, 2);
  }
  ctx.restore();
}

export interface PushupSceneOpts {
  movImg?: HTMLImageElement | null;
  rotinaImg?: HTMLImageElement | null;
  isNullSignal?: boolean;
  dir?: 1 | -1;
}

/**
 * Cena completa de Flexões no Chão (`pushup`) exclusiva do Mini-vnz1nxz (`digital` e `casual`):
 * Usa o atlas pixel-art dedicado `*-rotina.webp` (Row 0: 4 quadros — prancha alta, descendo, baixo com suor, subindo)
 * com rosto/queixo completos e proporções idênticas aos sprites oficiais!
 */
export function drawPushupScene(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  outfit: OutfitKind,
  phaseSec: number,
  timeSec: number,
  opts?: PushupSceneOpts
): void {
  if (opts?.isNullSignal) return;

  if (isRoutineAtlasReady(opts?.rotinaImg)) {
    const pal = CHIBI_PALETTE[outfit];
    const accent = pal.accent;
    const dir = opts?.dir ?? 1;
    // Ciclo natural de flexão (~1.36s por rep): 0 (alta) -> 1 (descendo) -> 2 (baixo + esforço) -> 3 (subindo!)
    const cycle = ((phaseSec % 1.36) + 1.36) % 1.36;
    const u = cycle / 1.36;
    const col = u < 0.25 ? 0 : u < 0.48 ? 1 : u < 0.74 ? 2 : 3;
    const isTop = col === 0 && phaseSec > 0.6;
    const micro = Math.sin(u * Math.PI * 2) * 0.012;

    drawRoutineAtlasFrame(ctx, opts.rotinaImg, 0, col, cx, floorY, {
      flip: dir === -1,
      scaleX: 1 + micro,
      scaleY: 1 - micro
    });

    if (isTop) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.globalAlpha = 0.82;
      drawPixelStar4(ctx, cx + dir * 24, floorY - 52, 2, accent, "#ffffff");
      ctx.restore();
    }
    return;
  }

  const pal = CHIBI_PALETTE[outfit];
  const isDigital = outfit === "digital";
  const accent = pal.accent;
  const dir = opts?.dir ?? 1;

  // Ciclo rítmico da flexão (~1.28s por rep): 0 = prancha alta (braços esticados), 1 = peito baixo (cotovelos dobrados!)
  const repPhase = (phaseSec * (Math.PI * 2)) / 1.28;
  const down = 0.5 - 0.5 * Math.cos(repPhase);
  const strain = down > 0.66 ? (down - 0.66) / 0.34 : 0;
  const topPop = down < 0.16 ? 1 - down / 0.16 : 0;

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  // 1) Colchonete fitness suave e proporcional sobre o FLOOR_Y (x = cx - 48 .. cx + 48)
  ctx.fillStyle = "rgba(7, 9, 16, 0.36)";
  ctx.beginPath();
  ctx.ellipse(cx, floorY + 0.5, 48, 3.2, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#090d16";
  ctx.beginPath();
  ctx.roundRect(cx - 46, floorY - 5.5, 92, 6.2, 3);
  ctx.fill();
  ctx.fillStyle = isDigital ? "#134e4a" : "#1e3a5f";
  ctx.beginPath();
  ctx.roundRect(cx - 44.5, floorY - 4.3, 89, 3.8, 2);
  ctx.fill();
  ctx.fillStyle = isDigital ? "#14b8a6" : "#3b82f6";
  ctx.fillRect(cx - 43, floorY - 4.2, 86, 1.3);

  // 2) Rig completo da flexão no plano local (origem no centro do colchonete: cx, floorY - 3)
  ctx.save();
  ctx.translate(cx, floorY - 3);
  ctx.scale(dir, 1);

  // Sombra de contato do corpo sobre o colchonete (escurece quando o peito desce!)
  ctx.fillStyle = `rgba(7, 9, 16, ${(0.24 + down * 0.28).toFixed(2)})`;
  ctx.beginPath();
  ctx.ellipse(-4, -0.5, 31 + down * 4, 2.2 + down * 0.8, 0, 0, Math.PI * 2);
  ctx.fill();

  // Pontos plantados firmes no colchonete (proporções chibi mais robustas e compactas!)
  const toeX = -32;
  const toeY = -1.5;
  const handX = 8.5;
  const handY = -1.5;

  // Prancha articulada: sobe até -0.46 rad (ombro alto y=-22) e desce até -0.17 rad (peito perto do colchonete!)
  const plankAngle = -0.46 + down * 0.29;
  const cosP = Math.cos(plankAngle);
  const sinP = Math.sin(plankAngle);

  const hipDist = 19;
  const shoulderDist = 38;
  const hipX = toeX + cosP * hipDist;
  const hipY = toeY + sinP * hipDist - 2;
  const shoulderX = toeX + cosP * shoulderDist;
  const shoulderY = toeY + sinP * shoulderDist - 3.5;

  // 2-Bone IK para os braços (L1=11.5, L2=11.0 -> bendSign=+1 dobra cotovelos naturalmente PARA TRÁS!)
  const backIk = solveTwoBoneIK(shoulderX + 2.5, shoulderY + 1.5, handX + 5.0, handY - 1, 11.4, 11.0, 1);
  const frontIk = solveTwoBoneIK(shoulderX - 1.0, shoulderY + 2.5, handX, handY, 11.8, 11.4, 1);

  // 2a) Braço de trás (mais escuro para profundidade real)
  drawCapsule(ctx, shoulderX + 2.5, shoulderY + 1.5, backIk.ex, backIk.ey, 4.6, 1.3, pal.outline, pal.sleeveDark);
  drawCapsule(
    ctx,
    backIk.ex,
    backIk.ey,
    backIk.hx,
    backIk.hy,
    4.2,
    1.3,
    pal.shortSleeve ? pal.skinOutline : pal.outline,
    pal.shortSleeve ? pal.skinDark : pal.sleeveDark
  );
  // Mão de trás plantada no colchonete
  ctx.fillStyle = pal.skinOutline;
  ctx.beginPath();
  ctx.roundRect(backIk.hx - 2.5, backIk.hy - 1.8, 7.2, 3.6, 1.5);
  ctx.fill();
  ctx.fillStyle = pal.skinDark;
  ctx.fillRect(backIk.hx - 1.2, backIk.hy - 0.8, 4.8, 1.8);

  // 2b) Perna de trás + tênis apoiado na ponta
  drawCapsule(ctx, toeX + 3, toeY - 3, hipX + 2, hipY + 1, 7.0, 1.5, pal.outline, pal.pantsDark);

  // 2c) Pernas da frente + tênis fiel ao outfit + tronco chibi proporcional em prancha
  ctx.save();
  ctx.translate(toeX, toeY - 1);
  ctx.rotate(plankAngle * 0.45);
  ctx.fillStyle = pal.outline;
  ctx.beginPath();
  ctx.roundRect(-4.8, -9.0, 9.6, 11.0, 3);
  ctx.fill();
  ctx.fillStyle = pal.shoeBody;
  ctx.beginPath();
  ctx.roundRect(-3.4, -7.6, 6.8, 7.6, 2);
  ctx.fill();
  ctx.fillStyle = pal.shoeSole;
  ctx.fillRect(-3.4, -1.2, 6.8, 2.0);
  ctx.restore();

  // Perna da frente (calça chibi encorpada + friso roxo no Digital!)
  drawCapsule(ctx, toeX + 1.5, toeY - 3.6, hipX, hipY, 8.2, 1.6, pal.outline, pal.pantsMid, undefined, pal.pantsDark);
  if (isDigital) {
    ctx.strokeStyle = pal.stripe;
    ctx.lineWidth = 1.6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(toeX + 5, toeY - 4.8);
    ctx.lineTo(hipX - 1, hipY - 0.6);
    ctx.stroke();
  }

  // Tronco / moletom Digital ou camiseta Casual em prancha chibi robusta
  drawCapsule(ctx, hipX, hipY, shoulderX, shoulderY, 13.0, 1.7, pal.outline, pal.torsoMid, pal.torsoHi, pal.torsoDark);
  if (isDigital) {
    ctx.strokeStyle = pal.stripe;
    ctx.lineWidth = 1.7;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(hipX + 3.5, hipY - 1.5);
    ctx.lineTo(shoulderX - 3, shoulderY - 1.5);
    ctx.stroke();
    ctx.strokeStyle = pal.cuff;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(shoulderX - 5, shoulderY + 2.0);
    ctx.lineTo(shoulderX - 1.5, shoulderY + 3.8);
    ctx.stroke();
  }

  // Pescoço e gola/capuz conectando perfeitamente o ombro ao queixo (zero fenda!)
  const neckX = shoulderX + cosP * 6.0;
  const neckY = shoulderY + sinP * 6.0 - 1.5;
  drawCapsule(ctx, shoulderX + 1, shoulderY - 1.5, neckX + 3.5, neckY - 3.5, 5.2, 1.3, pal.skinOutline, pal.skinMid, undefined, pal.skinDark);
  // Gola da camiseta ou capuz atrás da nuca
  ctx.fillStyle = pal.outline;
  ctx.beginPath();
  ctx.ellipse(shoulderX + 2.2, shoulderY - 3.2, 5.2, 3.6, plankAngle, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = isDigital ? pal.torsoDark : pal.torsoMid;
  ctx.beginPath();
  ctx.ellipse(shoulderX + 2.2, shoulderY - 3.2, 3.8, 2.4, plankAngle, 0, Math.PI * 2);
  ctx.fill();

  // 2d) CABEÇA REAL DE PERFIL recortada com clip oval limpo de `walk0` (sem snap nem linha reta de corte!)
  if (opts?.movImg && opts.movImg.complete && opts.movImg.naturalWidth > 0) {
    const headFrame = MOV_ATLAS.walk;
    const hsx = (headFrame % MOV_CELL.columns) * MOV_CELL.width;
    const hsy = Math.floor(headFrame / MOV_CELL.columns) * MOV_CELL.height;
    const headCropH = 97; // estritamente cabeça+queixo de walk0 (y=7..96)
    const headScale = RIG_MOV_SCALE * 0.92;

    ctx.save();
    ctx.translate(neckX + 4.5, neckY - 2.5);
    // Cabeça mantém olhar natural para frente durante a flexão (leve aceno suave no esforço)
    ctx.rotate(0.10 + down * 0.14);
    ctx.scale(headScale, headScale);
    // Máscara oval ao redor da cabeça elimina 100% qualquer resto de gola/ombro de pé do quadro
    ctx.beginPath();
    ctx.ellipse(0, -44, 56, 48, 0, 0, Math.PI * 2);
    ctx.clip();
    const srcScale = getMovAtlasScale(opts.movImg);
    ctx.drawImage(
      opts.movImg,
      hsx * srcScale,
      hsy * srcScale,
      MOV_CELL.width * srcScale,
      headCropH * srcScale,
      -MOV_CELL.width / 2,
      -headCropH + 8,
      MOV_CELL.width,
      headCropH
    );
    ctx.restore();
  } else {
    ctx.fillStyle = pal.outline;
    ctx.beginPath();
    ctx.arc(neckX + 8, neckY - 8, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = pal.skinMid;
    ctx.beginPath();
    ctx.arc(neckX + 8, neckY - 8, 10, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2e) Braço da frente articulado por cima do ombro (2-bone IK real + junção suave no ombro + mão plantada no colchonete!)
  if (pal.shortSleeve) {
    drawCapsule(ctx, shoulderX - 1.0, shoulderY + 2.5, frontIk.ex, frontIk.ey, 4.8, 1.3, pal.skinOutline, pal.skinMid, pal.skinHi, pal.skinDark);
    const slX = shoulderX - 1.0 + (frontIk.ex - (shoulderX - 1.0)) * 0.54;
    const slY = shoulderY + 2.5 + (frontIk.ey - (shoulderY + 2.5)) * 0.54;
    drawCapsule(ctx, shoulderX - 1.0, shoulderY + 2.5, slX, slY, 6.4, 1.4, pal.outline, pal.sleeveMid, pal.sleeveHi, pal.sleeveDark);
    // Mescla suave da manga no ombro da camiseta Casual
    ctx.fillStyle = pal.sleeveMid;
    ctx.beginPath();
    ctx.arc(shoulderX - 1.4, shoulderY + 1.6, 3.2, 0, Math.PI * 2);
    ctx.fill();
    drawCapsule(ctx, frontIk.ex, frontIk.ey, frontIk.hx, frontIk.hy, 4.5, 1.3, pal.skinOutline, pal.skinMid, pal.skinHi, pal.skinDark);
  } else {
    drawCapsule(ctx, shoulderX - 1.0, shoulderY + 2.5, frontIk.ex, frontIk.ey, 5.6, 1.4, pal.outline, pal.sleeveMid, pal.sleeveHi, pal.sleeveDark);
    ctx.fillStyle = pal.sleeveMid;
    ctx.beginPath();
    ctx.arc(shoulderX - 1.4, shoulderY + 1.6, 2.9, 0, Math.PI * 2);
    ctx.fill();
    drawCapsule(ctx, frontIk.ex, frontIk.ey, frontIk.hx, frontIk.hy, 5.0, 1.4, pal.outline, pal.sleeveMid, pal.sleeveHi, pal.sleeveDark);
    ctx.strokeStyle = pal.stripe;
    ctx.lineWidth = 1.2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(shoulderX - 0.8, shoulderY + 3.2);
    ctx.lineTo(frontIk.ex, frontIk.ey);
    ctx.lineTo(frontIk.ex + (frontIk.hx - frontIk.ex) * 0.72, frontIk.ey + (frontIk.hy - frontIk.ey) * 0.72);
    ctx.stroke();
    const cuffX = frontIk.ex + (frontIk.hx - frontIk.ex) * 0.84;
    const cuffY = frontIk.ey + (frontIk.hy - frontIk.ey) * 0.84;
    ctx.fillStyle = pal.cuff;
    ctx.beginPath();
    ctx.arc(cuffX, cuffY, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Mão da frente plantada firme no colchonete
  ctx.fillStyle = pal.skinOutline;
  ctx.beginPath();
  ctx.roundRect(frontIk.hx - 2.6, frontIk.hy - 1.8, 8.2, 3.8, 1.6);
  ctx.fill();
  ctx.fillStyle = pal.skinMid;
  ctx.beginPath();
  ctx.roundRect(frontIk.hx - 1.4, frontIk.hy - 0.8, 5.8, 2.0, 1);
  ctx.fill();

  // 3) Efeitos de esforço (gotinha de suor + linhas de força embaixo + estrelinha no topo)
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  if (strain > 0.2) {
    ctx.globalAlpha = Math.min(1, strain * 1.2);
    ctx.fillStyle = "#fef08a";
    ctx.fillRect(Math.round(neckX + 16), Math.round(neckY - 22), 3, 1);
    ctx.fillRect(Math.round(neckX + 18), Math.round(neckY - 25), 2, 1);
    ctx.fillRect(Math.round(neckX + 4), Math.round(neckY - 28), 2, 1);
  }

  const sweatP = (timeSec * 1.45) % 1;
  const sweatA = Math.sin(sweatP * Math.PI) * 0.9;
  if (sweatA > 0.08) {
    const sx = Math.round(neckX + 15 + sweatP * 9);
    const sy = Math.round(neckY - 18 - Math.sin(sweatP * Math.PI) * 6 + sweatP * sweatP * 11);
    ctx.globalAlpha = sweatA;
    ctx.fillStyle = "#0c4a6e";
    ctx.fillRect(sx, sy, 3, 4);
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(sx + 1, sy + 1, 1, 2);
    ctx.fillStyle = "#e0f2fe";
    ctx.fillRect(sx + 1, sy + 1, 1, 1);
  }

  if (topPop > 0.1 && phaseSec > 0.6) {
    ctx.globalAlpha = topPop * 0.9;
    drawPixelStar4(ctx, Math.round(neckX + 20), Math.round(neckY - 28), 2, accent, "#ffffff");
    drawPixelStar4(ctx, Math.round(shoulderX - 10), Math.round(shoulderY - 14), 1, "#fef08a", "#ffffff");
  }
  ctx.restore();

  ctx.restore();
  ctx.restore();
}

export interface MovieWatchSceneOpts {
  rotinaImg?: HTMLImageElement | null;
  dir?: 1 | -1;
  isNullSignal?: boolean;
}

/**
 * Cena de Assistir Filme/Série (`watch-movie`) exclusiva do Mini-vnz1nxz (`digital` e `casual`):
 * Deitado de bruços na almofada com baldinho de pipoca ao lado, alternando entre assistir concentrado,
 * pegar pipoca, comer pipoca sorrindo e balançar os pezinhos, com reflexo sutil de tela de cinema!
 */
export function drawMovieWatchScene(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  outfit: OutfitKind,
  phaseSec: number,
  timeSec: number,
  opts?: MovieWatchSceneOpts
): void {
  if (opts?.isNullSignal) return;
  const dir = opts?.dir ?? 1;

  // Reflexo sutil e calmo da tela de cinema iluminando o chão (nunca pisca forte nem distrai!)
  ctx.save();
  const flicker = 0.5 + 0.5 * Math.sin(timeSec * 1.8) * Math.cos(timeSec * 0.73);
  const glowColor =
    outfit === "digital"
      ? `rgba(56, 189, 248, ${(0.08 + flicker * 0.06).toFixed(3)})`
      : `rgba(251, 191, 36, ${(0.08 + flicker * 0.05).toFixed(3)})`;
  const grad = ctx.createRadialGradient(cx, floorY - 18, 4, cx, floorY - 18, 44);
  grad.addColorStop(0, glowColor);
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, floorY - 18, 44, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  if (isRoutineAtlasReady(opts?.rotinaImg)) {
    // Ciclo relaxado de ~8.4s: assistindo focado (3.2s) -> pegando pipoca (0.9s) -> comendo feliz (1.5s) -> balançando pés (2.8s)
    const t = ((phaseSec % 8.4) + 8.4) % 8.4;
    const col = t < 3.2 ? 0 : t < 4.1 ? 1 : t < 5.6 ? 2 : 3;
    const breathe = Math.sin(timeSec * 1.7) * 0.008;
    drawRoutineAtlasFrame(ctx, opts.rotinaImg, 3, col, cx, floorY, {
      flip: dir === -1,
      scaleX: 1 - breathe * 0.5,
      scaleY: 1 + breathe
    });
  }
}

export interface CalmNapSceneOpts {
  rotinaImg?: HTMLImageElement | null;
  dir?: 1 | -1;
  isNullSignal?: boolean;
}

/**
 * Cena de Cochilo Ouvindo Música Calma (`nap`) exclusiva do Mini-vnz1nxz (`digital` e `casual`):
 * Enroladinho dormindo tranquilo na almofada COM FONE DE OUVIDO, respiração lenta, Zzz suaves
 * e notinhas musicais lentas flutuando em paz.
 */
export function drawCalmNapScene(
  ctx: CanvasRenderingContext2D,
  cx: number,
  floorY: number,
  outfit: OutfitKind,
  phaseSec: number,
  timeSec: number,
  opts?: CalmNapSceneOpts
): void {
  if (opts?.isNullSignal) return;
  const pal = CHIBI_PALETTE[outfit];
  const dir = opts?.dir ?? 1;
  const breath = Math.sin(timeSec * 1.25);

  if (isRoutineAtlasReady(opts?.rotinaImg)) {
    const col = breath > 0.15 ? 1 : 0;
    drawRoutineAtlasFrame(ctx, opts.rotinaImg, 5, col, cx, floorY, {
      flip: dir === -1,
      scaleX: 1 - breath * 0.012,
      scaleY: 1 + breath * 0.018
    });
  }

  // Zzz lentos e serenos + 1 notinha calma flutuando
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  const zColors = outfit === "digital" ? ["#bae6fd", "#c4b5fd"] : ["#fde68a", "#bae6fd"];
  for (let i = 0; i < 2; i++) {
    const p = (timeSec * 0.22 + i * 0.5) % 1;
    const alpha = Math.sin(p * Math.PI) * 0.72;
    const zx = cx + dir * (12 + p * 12) + Math.sin(timeSec * 1.3 + i * 2) * 2;
    const zy = floorY - 46 - p * 22;
    drawPixelZ(ctx, zx, zy, i === 0 ? "sm" : "md", zColors[i], alpha);
  }
  const np = (timeSec * 0.26 + 0.25) % 1;
  const na = Math.sin(np * Math.PI) * 0.78;
  drawPixelMusicNote(
    ctx,
    cx - dir * (18 + np * 8) + Math.sin(timeSec * 1.4) * 2,
    floorY - 48 - np * 18,
    false,
    pal.accent,
    na
  );
  ctx.restore();
  void phaseSec;
}
