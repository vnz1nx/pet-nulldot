// Atlas de movimento completo (257 quadros: 24 poses + 81 olhares 9x9 + 32 andar + 32 correr + 88 transições)
// Copiado de forma isolada de "Mini-vnz1nxz - Comparação" sem alterar a pasta original do GPT.

export type PetSkinId = "vnz-auto" | "vnz-digital" | "vnz-casual" | "null-signal";
export type OutfitKind = "digital" | "casual";
export type PetActivity = "walk" | "pc" | "devotional" | "prayer" | "bed" | "study";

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
