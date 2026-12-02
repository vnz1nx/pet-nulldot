import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type DesignThemeId =
  | "editorial-paper"
  | "swiss-bold"
  | "botanical-craft"
  | "obsidian-minimal"
  | "terracotta-warm"
  | "blueprint-tech";

export type DesignFormat = "presentation" | "post" | "story" | "banner" | "poster";

export type SlideLayout =
  | "cover"
  | "bullets"
  | "split"
  | "metrics"
  | "comparison"
  | "timeline"
  | "quote"
  | "closing";

export interface SlideMetric {
  value: string;
  label: string;
  note?: string;
}

export interface SlideColumn {
  title: string;
  items: string[];
}

export interface SlideSpec {
  layout?: SlideLayout;
  kicker?: string;
  title: string;
  subtitle?: string;
  body?: string;
  bullets?: string[];
  metrics?: SlideMetric[];
  left?: SlideColumn;
  right?: SlideColumn;
  steps?: Array<{ label: string; title: string; detail?: string }>;
  quote?: string;
  author?: string;
  highlight?: string;
  footer?: string;
}

export interface DesignRequest {
  title: string;
  subtitle?: string;
  author?: string;
  format?: DesignFormat;
  theme?: DesignThemeId;
  slides?: SlideSpec[];
  // Para peças únicas (post/story/banner/poster) quando não enviar array slides
  kicker?: string;
  body?: string;
  bullets?: string[];
  cta?: string;
  outputDir?: string;
  exportPdf?: boolean;
  exportPng?: boolean;
}

export interface DesignResult {
  folder: string;
  htmlPath: string;
  pdfPath?: string;
  pngPath?: string;
  theme: DesignThemeId;
  format: DesignFormat;
  slideCount: number;
  warnings: string[];
}

interface ThemeTokens {
  label: string;
  bg: string;
  surface: string;
  surfaceAlt: string;
  ink: string;
  muted: string;
  accent: string;
  accentInk: string;
  border: string;
  displayFont: string;
  bodyFont: string;
  monoFont: string;
  bgPatternCss: string;
}

const THEMES: Record<DesignThemeId, ThemeTokens> = {
  "editorial-paper": {
    label: "Editorial Papel",
    bg: "#F6F2E9",
    surface: "#FFFDF8",
    surfaceAlt: "#ECE5D5",
    ink: "#181715",
    muted: "#5A554C",
    accent: "#C83E2B",
    accentInk: "#FFFDF8",
    border: "rgba(24, 23, 21, 0.14)",
    displayFont: "'Georgia', 'Liberation Serif', 'DejaVu Serif', serif",
    bodyFont: "'Inter', 'Ubuntu', 'Liberation Sans', system-ui, sans-serif",
    monoFont: "'JetBrains Mono', 'Ubuntu Mono', 'DejaVu Sans Mono', monospace",
    bgPatternCss:
      "radial-gradient(circle at 88% 14%, rgba(200, 62, 43, 0.08) 0%, transparent 42%), linear-gradient(180deg, #F6F2E9 0%, #EFE9DC 100%)"
  },
  "swiss-bold": {
    label: "Suíço Tipográfico",
    bg: "#F7F8FA",
    surface: "#FFFFFF",
    surfaceAlt: "#EAECEF",
    ink: "#0B0C0E",
    muted: "#4A505C",
    accent: "#0047FF",
    accentInk: "#FFFFFF",
    border: "rgba(11, 12, 14, 0.15)",
    displayFont: "'Ubuntu', 'Liberation Sans', 'DejaVu Sans', sans-serif",
    bodyFont: "'Ubuntu', 'Liberation Sans', system-ui, sans-serif",
    monoFont: "'Ubuntu Mono', 'DejaVu Sans Mono', monospace",
    bgPatternCss:
      "linear-gradient(90deg, rgba(11,12,14,0.03) 1px, transparent 1px) 0 0 / 80px 80px, linear-gradient(180deg, rgba(11,12,14,0.03) 1px, transparent 1px) 0 0 / 80px 80px, #F7F8FA"
  },
  "botanical-craft": {
    label: "Botânico Orgânico",
    bg: "#13221C",
    surface: "#1B3028",
    surfaceAlt: "#223B31",
    ink: "#F3EFE6",
    muted: "#B6C2BA",
    accent: "#D9A86C",
    accentInk: "#13221C",
    border: "rgba(243, 239, 230, 0.14)",
    displayFont: "'Georgia', 'Liberation Serif', 'DejaVu Serif', serif",
    bodyFont: "'Ubuntu', 'Liberation Sans', system-ui, sans-serif",
    monoFont: "'Ubuntu Mono', 'DejaVu Sans Mono', monospace",
    bgPatternCss:
      "radial-gradient(circle at 12% 88%, rgba(217, 168, 108, 0.14) 0%, transparent 44%), radial-gradient(circle at 90% 10%, rgba(115, 165, 128, 0.14) 0%, transparent 40%), #13221C"
  },
  "obsidian-minimal": {
    label: "Obsidiana Minimal",
    bg: "#0E1014",
    surface: "#161920",
    surfaceAlt: "#1E222B",
    ink: "#F4F2EC",
    muted: "#9FA5B2",
    accent: "#E39B4B",
    accentInk: "#0E1014",
    border: "rgba(244, 242, 236, 0.12)",
    displayFont: "'Ubuntu', 'Liberation Sans', system-ui, sans-serif",
    bodyFont: "'Ubuntu', 'Liberation Sans', system-ui, sans-serif",
    monoFont: "'Ubuntu Mono', 'DejaVu Sans Mono', monospace",
    bgPatternCss:
      "radial-gradient(circle at 82% 18%, rgba(227, 155, 75, 0.10) 0%, transparent 45%), #0E1014"
  },
  "terracotta-warm": {
    label: "Terracota Quente",
    bg: "#F4EAE0",
    surface: "#FBF6F0",
    surfaceAlt: "#E8D9C8",
    ink: "#231914",
    muted: "#655347",
    accent: "#B84A27",
    accentInk: "#FBF6F0",
    border: "rgba(35, 25, 20, 0.14)",
    displayFont: "'Georgia', 'Liberation Serif', 'DejaVu Serif', serif",
    bodyFont: "'Ubuntu', 'Liberation Sans', system-ui, sans-serif",
    monoFont: "'Ubuntu Mono', 'DejaVu Sans Mono', monospace",
    bgPatternCss:
      "radial-gradient(circle at 86% 85%, rgba(184, 74, 39, 0.11) 0%, transparent 45%), #F4EAE0"
  },
  "blueprint-tech": {
    label: "Blueprint Técnico",
    bg: "#0B1626",
    surface: "#122238",
    surfaceAlt: "#182D49",
    ink: "#F2F7FC",
    muted: "#9AB4CE",
    accent: "#38BDF8",
    accentInk: "#08121E",
    border: "rgba(154, 180, 206, 0.22)",
    displayFont: "'Ubuntu', 'Liberation Sans', system-ui, sans-serif",
    bodyFont: "'Ubuntu', 'Liberation Sans', system-ui, sans-serif",
    monoFont: "'Ubuntu Mono', 'DejaVu Sans Mono', monospace",
    bgPatternCss:
      "linear-gradient(90deg, rgba(56,189,248,0.06) 1px, transparent 1px) 0 0 / 48px 48px, linear-gradient(180deg, rgba(56,189,248,0.06) 1px, transparent 1px) 0 0 / 48px 48px, #0B1626"
  }
};

const FORMAT_DIMENSIONS: Record<DesignFormat, { width: number; height: number; cssPage: string }> = {
  presentation: { width: 1280, height: 720, cssPage: "1280px 720px" },
  banner: { width: 1920, height: 1080, cssPage: "1920px 1080px" },
  post: { width: 1080, height: 1080, cssPage: "1080px 1080px" },
  story: { width: 1080, height: 1920, cssPage: "1080px 1920px" },
  poster: { width: 1240, height: 1754, cssPage: "1240px 1754px" }
};

function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "design-offline";
}

export function normalizeTheme(raw?: string): DesignThemeId {
  const v = (raw ?? "").trim().toLowerCase();
  if (v in THEMES) return v as DesignThemeId;
  if (/(papel|paper|editorial|jornal|livro|revista|academ)/i.test(v)) return "editorial-paper";
  if (/(suic|swiss|minimal|limpo|corporat|modern)/i.test(v)) return "swiss-bold";
  if (/(botan|verde|natur|organ|igrej|saude|ecolog)/i.test(v)) return "botanical-craft";
  if (/(dark|escuro|obsid|preto|luxo|cinema)/i.test(v)) return "obsidian-minimal";
  if (/(terra|quente|warm|cafe|areia|criativ)/i.test(v)) return "terracotta-warm";
  if (/(tech|azul|blue|engenh|codigo|dev|dados|ti)/i.test(v)) return "blueprint-tech";
  return "editorial-paper";
}

export function normalizeFormat(raw?: string): DesignFormat {
  const v = (raw ?? "").trim().toLowerCase();
  if (v === "post" || /insta|feed|quadrado|square/i.test(v)) return "post";
  if (v === "story" || /stories|reels|vertical|status/i.test(v)) return "story";
  if (v === "banner" || /capa|youtube|thumb|header/i.test(v)) return "banner";
  if (v === "poster" || /cartaz|flyer|a4|panfleto/i.test(v)) return "poster";
  return "presentation";
}

function inferSlideLayout(slide: SlideSpec, idx: number, total: number): SlideLayout {
  if (slide.layout) return slide.layout;
  if (idx === 0) return "cover";
  if (slide.quote) return "quote";
  if (slide.metrics && slide.metrics.length > 0) return "metrics";
  if (slide.steps && slide.steps.length > 0) return "timeline";
  if (slide.left && slide.right) return "comparison";
  if (idx === total - 1 && total >= 3 && (!slide.bullets || slide.bullets.length <= 2)) return "closing";
  if (slide.highlight || (slide.body && slide.bullets && slide.bullets.length > 0)) return "split";
  return "bullets";
}

function renderSlideBody(slide: SlideSpec, layout: SlideLayout, idx: number, total: number, deckAuthor?: string): string {
  const numStr = String(idx + 1).padStart(2, "0");
  const totalStr = String(total).padStart(2, "0");
  const kicker = slide.kicker ? `<div class="kicker">${esc(slide.kicker)}</div>` : "";
  const footerLeft = slide.footer || deckAuthor || "Null Dot Studio Offline";

  if (layout === "cover") {
    return `
      <div class="slide-inner layout-cover">
        <div class="cover-top">
          ${kicker || `<div class="kicker">APRESENTAÇÃO</div>`}
          <div class="slide-index">${numStr} / ${totalStr}</div>
        </div>
        <div class="cover-main">
          <div class="accent-bar"></div>
          <h1 class="display-xl">${esc(slide.title)}</h1>
          ${slide.subtitle ? `<p class="lead">${esc(slide.subtitle)}</p>` : ""}
          ${slide.body ? `<p class="body-text">${esc(slide.body)}</p>` : ""}
        </div>
        <div class="cover-footer">
          <span>${esc(footerLeft)}</span>
          <span>${new Date().toLocaleDateString("pt-BR")}</span>
        </div>
      </div>
    `;
  }

  if (layout === "metrics") {
    const metrics = (slide.metrics ?? []).slice(0, 4);
    return `
      <div class="slide-inner layout-metrics">
        <div class="slide-header">
          <div>
            ${kicker}
            <h2 class="display-md">${esc(slide.title)}</h2>
            ${slide.subtitle ? `<p class="subtitle">${esc(slide.subtitle)}</p>` : ""}
          </div>
          <div class="slide-index">${numStr} / ${totalStr}</div>
        </div>
        <div class="metrics-grid cols-${Math.max(1, Math.min(4, metrics.length))}">
          ${metrics
            .map(
              (m) => `
            <div class="metric-card">
              <div class="metric-value">${esc(m.value)}</div>
              <div class="metric-label">${esc(m.label)}</div>
              ${m.note ? `<div class="metric-note">${esc(m.note)}</div>` : ""}
            </div>`
            )
            .join("")}
        </div>
        ${slide.body ? `<p class="footnote">${esc(slide.body)}</p>` : ""}
        <div class="slide-footer"><span>${esc(footerLeft)}</span><span>${numStr}</span></div>
      </div>
    `;
  }

  if (layout === "comparison") {
    const left = slide.left ?? { title: "Antes", items: (slide.bullets ?? []).slice(0, 3) };
    const right = slide.right ?? { title: "Depois", items: (slide.bullets ?? []).slice(3, 6) };
    return `
      <div class="slide-inner layout-comparison">
        <div class="slide-header">
          <div>
            ${kicker}
            <h2 class="display-md">${esc(slide.title)}</h2>
          </div>
          <div class="slide-index">${numStr} / ${totalStr}</div>
        </div>
        <div class="compare-grid">
          <div class="compare-card">
            <div class="compare-tag">01</div>
            <h3>${esc(left.title)}</h3>
            <ul>${left.items.map((it) => `<li>${esc(it)}</li>`).join("")}</ul>
          </div>
          <div class="compare-card compare-card-accent">
            <div class="compare-tag">02</div>
            <h3>${esc(right.title)}</h3>
            <ul>${right.items.map((it) => `<li>${esc(it)}</li>`).join("")}</ul>
          </div>
        </div>
        <div class="slide-footer"><span>${esc(footerLeft)}</span><span>${numStr}</span></div>
      </div>
    `;
  }

  if (layout === "timeline") {
    const steps = (slide.steps ?? []).slice(0, 5);
    return `
      <div class="slide-inner layout-timeline">
        <div class="slide-header">
          <div>
            ${kicker}
            <h2 class="display-md">${esc(slide.title)}</h2>
            ${slide.subtitle ? `<p class="subtitle">${esc(slide.subtitle)}</p>` : ""}
          </div>
          <div class="slide-index">${numStr} / ${totalStr}</div>
        </div>
        <div class="timeline-track">
          ${steps
            .map(
              (st, i) => `
            <div class="timeline-item">
              <div class="timeline-dot">${esc(st.label || String(i + 1).padStart(2, "0"))}</div>
              <h4>${esc(st.title)}</h4>
              ${st.detail ? `<p>${esc(st.detail)}</p>` : ""}
            </div>`
            )
            .join("")}
        </div>
        <div class="slide-footer"><span>${esc(footerLeft)}</span><span>${numStr}</span></div>
      </div>
    `;
  }

  if (layout === "quote") {
    return `
      <div class="slide-inner layout-quote">
        <div class="cover-top">
          ${kicker || `<div class="kicker">DESTAQUE</div>`}
          <div class="slide-index">${numStr} / ${totalStr}</div>
        </div>
        <div class="quote-wrap">
          <div class="quote-mark">“</div>
          <blockquote>${esc(slide.quote || slide.title)}</blockquote>
          ${slide.author || slide.subtitle ? `<cite>— ${esc(slide.author || slide.subtitle)}</cite>` : ""}
        </div>
        <div class="slide-footer"><span>${esc(footerLeft)}</span><span>${numStr}</span></div>
      </div>
    `;
  }

  if (layout === "closing") {
    return `
      <div class="slide-inner layout-closing">
        <div class="cover-top">
          ${kicker || `<div class="kicker">ENCERRAMENTO</div>`}
          <div class="slide-index">${numStr} / ${totalStr}</div>
        </div>
        <div class="closing-center">
          <h2 class="display-xl">${esc(slide.title)}</h2>
          ${slide.subtitle ? `<p class="lead">${esc(slide.subtitle)}</p>` : ""}
          ${slide.highlight ? `<div class="cta-pill">${esc(slide.highlight)}</div>` : ""}
          ${slide.body ? `<p class="body-text">${esc(slide.body)}</p>` : ""}
        </div>
        <div class="slide-footer"><span>${esc(footerLeft)}</span><span>${numStr} / ${totalStr}</span></div>
      </div>
    `;
  }

  if (layout === "split") {
    const bullets = slide.bullets ?? [];
    return `
      <div class="slide-inner layout-split">
        <div class="slide-header">
          <div>
            ${kicker}
            <h2 class="display-md">${esc(slide.title)}</h2>
          </div>
          <div class="slide-index">${numStr} / ${totalStr}</div>
        </div>
        <div class="split-grid">
          <div class="split-left">
            ${slide.highlight ? `<div class="highlight-box">${esc(slide.highlight)}</div>` : ""}
            ${slide.subtitle ? `<p class="lead-sm">${esc(slide.subtitle)}</p>` : ""}
            ${slide.body ? `<p class="body-text">${esc(slide.body)}</p>` : ""}
          </div>
          <div class="split-right">
            ${
              bullets.length > 0
                ? `<ol class="editorial-list">${bullets
                    .map((b, i) => `<li><span class="num">${String(i + 1).padStart(2, "0")}</span><span>${esc(b)}</span></li>`)
                    .join("")}</ol>`
                : ""
            }
          </div>
        </div>
        <div class="slide-footer"><span>${esc(footerLeft)}</span><span>${numStr}</span></div>
      </div>
    `;
  }

  // Default: bullets (grade editorial limpa)
  const bullets = slide.bullets ?? [];
  return `
    <div class="slide-inner layout-bullets">
      <div class="slide-header">
        <div>
          ${kicker}
          <h2 class="display-md">${esc(slide.title)}</h2>
          ${slide.subtitle ? `<p class="subtitle">${esc(slide.subtitle)}</p>` : ""}
        </div>
        <div class="slide-index">${numStr} / ${totalStr}</div>
      </div>
      <div class="bullets-wrap">
        ${slide.body ? `<p class="body-text" style="margin-bottom: 24px;">${esc(slide.body)}</p>` : ""}
        <ol class="editorial-list ${bullets.length >= 4 ? "two-col" : ""}">
          ${bullets
            .map(
              (b, i) =>
                `<li><span class="num">${String(i + 1).padStart(2, "0")}</span><span>${esc(b)}</span></li>`
            )
            .join("")}
        </ol>
      </div>
      <div class="slide-footer"><span>${esc(footerLeft)}</span><span>${numStr}</span></div>
    </div>
  `;
}

function buildPresentationHtml(req: DesignRequest, themeId: DesignThemeId, format: DesignFormat): string {
  const t = THEMES[themeId];
  const dim = FORMAT_DIMENSIONS[format];
  const slides: SlideSpec[] =
    req.slides && req.slides.length > 0
      ? req.slides
      : [
          {
            layout: "cover",
            kicker: req.kicker || (format === "presentation" ? "APRESENTAÇÃO" : format.toUpperCase()),
            title: req.title,
            subtitle: req.subtitle,
            body: req.body,
            bullets: req.bullets,
            highlight: req.cta
          }
        ];

  const isSingleArtwork = format !== "presentation";
  const slidesHtml = slides
    .map((s, idx) => {
      const layout = isSingleArtwork && idx === 0 && (s.bullets?.length || s.highlight) ? "split" : inferSlideLayout(s, idx, slides.length);
      return `<section class="slide ${idx === 0 ? "active" : ""}" data-index="${idx}">${renderSlideBody(s, layout, idx, slides.length, req.author)}</section>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(req.title)}</title>
  <style>
    :root {
      --bg: ${t.bg};
      --surface: ${t.surface};
      --surface-alt: ${t.surfaceAlt};
      --ink: ${t.ink};
      --muted: ${t.muted};
      --accent: ${t.accent};
      --accent-ink: ${t.accentInk};
      --border: ${t.border};
      --font-display: ${t.displayFont};
      --font-body: ${t.bodyFont};
      --font-mono: ${t.monoFont};
      --slide-w: ${dim.width}px;
      --slide-h: ${dim.height}px;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }

    html, body {
      width: 100%;
      height: 100%;
      background: #0a0b0e;
      color: var(--ink);
      font-family: var(--font-body);
      -webkit-font-smoothing: antialiased;
      overflow: hidden;
    }

    .stage {
      width: 100vw;
      height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
    }

    .slide {
      width: var(--slide-w);
      height: var(--slide-h);
      background: ${t.bgPatternCss};
      color: var(--ink);
      position: absolute;
      transform-origin: center center;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.28s ease;
      overflow: hidden;
      box-shadow: 0 32px 90px rgba(0, 0, 0, 0.45);
    }

    .slide.active {
      opacity: 1;
      pointer-events: auto;
    }

    .slide-inner {
      width: 100%;
      height: 100%;
      padding: ${isSingleArtwork ? "76px" : "60px 72px"};
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: 28px;
    }

    .cover-top, .slide-header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 24px;
    }

    .slide-index {
      font-family: var(--font-mono);
      font-size: 15px;
      letter-spacing: 0.14em;
      color: var(--muted);
      border: 1px solid var(--border);
      padding: 6px 12px;
      border-radius: 999px;
      flex-shrink: 0;
    }

    .kicker {
      font-family: var(--font-mono);
      font-size: 13px;
      font-weight: 700;
      letter-spacing: 0.2em;
      text-transform: uppercase;
      color: var(--accent);
      margin-bottom: 10px;
    }

    .accent-bar {
      width: 76px;
      height: 6px;
      background: var(--accent);
      margin-bottom: 24px;
    }

    .display-xl {
      font-family: var(--font-display);
      font-size: ${format === "story" || format === "poster" ? "84px" : "68px"};
      line-height: 1.04;
      letter-spacing: -0.025em;
      font-weight: 700;
      max-width: 18ch;
    }

    .display-md {
      font-family: var(--font-display);
      font-size: ${format === "story" || format === "poster" ? "58px" : "44px"};
      line-height: 1.1;
      letter-spacing: -0.02em;
      font-weight: 700;
      max-width: 24ch;
    }

    .lead {
      font-size: ${format === "story" || format === "poster" ? "30px" : "24px"};
      line-height: 1.45;
      color: var(--muted);
      max-width: 48ch;
      margin-top: 22px;
    }

    .lead-sm {
      font-size: 22px;
      line-height: 1.45;
      color: var(--ink);
      font-weight: 500;
    }

    .subtitle {
      font-size: 20px;
      color: var(--muted);
      margin-top: 10px;
      max-width: 56ch;
    }

    .body-text {
      font-size: 20px;
      line-height: 1.55;
      color: var(--muted);
      max-width: 56ch;
    }

    .cover-main {
      margin: auto 0;
    }

    .cover-footer, .slide-footer {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-top: 1px solid var(--border);
      padding-top: 16px;
      font-family: var(--font-mono);
      font-size: 13px;
      color: var(--muted);
      letter-spacing: 0.06em;
    }

    /* Editorial numbered list */
    .bullets-wrap { margin: auto 0; }
    .editorial-list {
      list-style: none;
      display: grid;
      grid-template-columns: 1fr;
      gap: 18px;
    }
    .editorial-list.two-col {
      grid-template-columns: 1fr 1fr;
      gap: 20px 32px;
    }
    .editorial-list li {
      display: flex;
      align-items: flex-start;
      gap: 16px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 20px 22px;
      font-size: 20px;
      line-height: 1.4;
    }
    .editorial-list .num {
      font-family: var(--font-mono);
      font-size: 14px;
      font-weight: 700;
      color: var(--accent);
      background: var(--surface-alt);
      padding: 5px 9px;
      border-radius: 8px;
      flex-shrink: 0;
      margin-top: 2px;
    }

    /* Split */
    .split-grid {
      display: grid;
      grid-template-columns: ${format === "story" || format === "poster" ? "1fr" : "0.95fr 1.05fr"};
      gap: 36px;
      align-items: center;
      margin: auto 0;
    }
    .split-left { display: flex; flex-direction: column; gap: 18px; }
    .highlight-box {
      background: var(--accent);
      color: var(--accent-ink);
      font-family: var(--font-display);
      font-size: 28px;
      line-height: 1.25;
      font-weight: 700;
      padding: 28px;
      border-radius: 16px;
    }

    /* Metrics */
    .metrics-grid {
      display: grid;
      gap: 22px;
      margin: auto 0;
    }
    .metrics-grid.cols-1 { grid-template-columns: 1fr; }
    .metrics-grid.cols-2 { grid-template-columns: repeat(2, 1fr); }
    .metrics-grid.cols-3 { grid-template-columns: repeat(3, 1fr); }
    .metrics-grid.cols-4 { grid-template-columns: repeat(4, 1fr); }
    .metric-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-top: 4px solid var(--accent);
      border-radius: 16px;
      padding: 30px 26px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .metric-value {
      font-family: var(--font-display);
      font-size: 56px;
      font-weight: 700;
      line-height: 1;
      color: var(--ink);
    }
    .metric-label {
      font-size: 18px;
      font-weight: 600;
      color: var(--ink);
    }
    .metric-note {
      font-size: 15px;
      color: var(--muted);
      line-height: 1.4;
    }
    .footnote {
      font-size: 16px;
      color: var(--muted);
    }

    /* Comparison */
    .compare-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 28px;
      margin: auto 0;
    }
    .compare-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 32px;
    }
    .compare-card-accent {
      border-color: var(--accent);
      box-shadow: inset 0 4px 0 0 var(--accent);
    }
    .compare-tag {
      font-family: var(--font-mono);
      font-size: 13px;
      font-weight: 700;
      color: var(--accent);
      margin-bottom: 10px;
    }
    .compare-card h3 {
      font-family: var(--font-display);
      font-size: 28px;
      margin-bottom: 18px;
    }
    .compare-card ul {
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .compare-card li {
      font-size: 19px;
      line-height: 1.4;
      padding-left: 18px;
      position: relative;
      color: var(--muted);
    }
    .compare-card li::before {
      content: "—";
      position: absolute;
      left: 0;
      color: var(--accent);
      font-weight: 700;
    }

    /* Timeline */
    .timeline-track {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 20px;
      margin: auto 0;
      position: relative;
    }
    .timeline-item {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 24px 20px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .timeline-dot {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      align-self: flex-start;
      padding: 6px 12px;
      border-radius: 999px;
      background: var(--accent);
      color: var(--accent-ink);
      font-family: var(--font-mono);
      font-size: 13px;
      font-weight: 700;
    }
    .timeline-item h4 {
      font-family: var(--font-display);
      font-size: 22px;
      line-height: 1.2;
    }
    .timeline-item p {
      font-size: 16px;
      line-height: 1.45;
      color: var(--muted);
    }

    /* Quote */
    .quote-wrap {
      margin: auto 0;
      max-width: 960px;
    }
    .quote-mark {
      font-family: var(--font-display);
      font-size: 110px;
      line-height: 0.6;
      color: var(--accent);
      margin-bottom: 14px;
    }
    blockquote {
      font-family: var(--font-display);
      font-size: 46px;
      line-height: 1.22;
      font-weight: 700;
      letter-spacing: -0.015em;
    }
    cite {
      display: block;
      margin-top: 24px;
      font-style: normal;
      font-family: var(--font-mono);
      font-size: 16px;
      color: var(--muted);
    }

    /* Closing */
    .closing-center {
      margin: auto 0;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 18px;
    }
    .cta-pill {
      display: inline-block;
      margin-top: 10px;
      padding: 14px 28px;
      border-radius: 999px;
      background: var(--accent);
      color: var(--accent-ink);
      font-weight: 700;
      font-size: 20px;
    }

    /* Controles flutuantes discretos para apresentação */
    .hud {
      position: fixed;
      bottom: 18px;
      right: 22px;
      display: ${slides.length > 1 ? "flex" : "none"};
      align-items: center;
      gap: 8px;
      background: rgba(15, 17, 22, 0.78);
      border: 1px solid rgba(255, 255, 255, 0.14);
      backdrop-filter: blur(8px);
      padding: 6px 10px;
      border-radius: 999px;
      color: #f3f4f6;
      font-family: var(--font-mono);
      font-size: 12px;
      z-index: 99;
    }
    .hud button {
      background: transparent;
      border: 1px solid rgba(255, 255, 255, 0.18);
      color: #fff;
      border-radius: 999px;
      padding: 4px 10px;
      cursor: pointer;
      font-size: 12px;
    }
    .hud button:hover { background: rgba(255, 255, 255, 0.14); }

    @media print {
      @page { size: ${dim.cssPage}; margin: 0; }
      html, body {
        width: var(--slide-w);
        height: auto;
        overflow: visible;
        background: none;
      }
      .stage {
        display: block;
        width: var(--slide-w);
        height: auto;
      }
      .slide {
        position: relative !important;
        opacity: 1 !important;
        transform: none !important;
        box-shadow: none !important;
        page-break-after: always;
        break-after: page;
      }
      .hud { display: none !important; }
    }
  </style>
</head>
<body>
  <main class="stage" id="stage">
    ${slidesHtml}
  </main>

  <div class="hud" id="hud">
    <button type="button" id="btnPrev">←</button>
    <span id="counter">1 / ${slides.length}</span>
    <button type="button" id="btnNext">→</button>
    <button type="button" id="btnFs" title="Tela cheia (F)">⛶</button>
  </div>

  <script>
    (function() {
      const slides = Array.from(document.querySelectorAll('.slide'));
      const counter = document.getElementById('counter');
      const W = ${dim.width};
      const H = ${dim.height};
      let current = 0;

      function fit() {
        const scale = Math.min(window.innerWidth / W, window.innerHeight / H);
        slides.forEach((s) => {
          s.style.transform = 'scale(' + scale + ')';
        });
      }

      function show(idx) {
        current = Math.max(0, Math.min(slides.length - 1, idx));
        slides.forEach((s, i) => s.classList.toggle('active', i === current));
        if (counter) counter.textContent = (current + 1) + ' / ' + slides.length;
      }

      document.getElementById('btnPrev')?.addEventListener('click', () => show(current - 1));
      document.getElementById('btnNext')?.addEventListener('click', () => show(current + 1));
      document.getElementById('btnFs')?.addEventListener('click', () => {
        if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
        else document.exitFullscreen?.();
      });

      window.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); show(current + 1); }
        if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); show(current - 1); }
        if (e.key === 'Home') { e.preventDefault(); show(0); }
        if (e.key === 'End') { e.preventDefault(); show(slides.length - 1); }
        if (e.key.toLowerCase() === 'f') {
          if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
          else document.exitFullscreen?.();
        }
      });

      window.addEventListener('resize', fit);
      fit();
      show(0);
    })();
  </script>
</body>
</html>`;
}

async function findChromeBinary(): Promise<string | null> {
  const candidates = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export async function createOfflineDesign(req: DesignRequest): Promise<DesignResult> {
  const title = String(req.title || "Apresentação Offline").trim();
  const theme = normalizeTheme(req.theme);
  const format = normalizeFormat(req.format);
  const dim = FORMAT_DIMENSIONS[format];

  const stamp = new Date().toISOString().slice(0, 10);
  const baseDir = req.outputDir
    ? path.resolve(req.outputDir.replace(/^~(?=\/|$)/, os.homedir()))
    : path.join(os.homedir(), "Documentos", "NullDot-Designs");
  const folder = path.join(baseDir, `${slugify(title)}-${stamp}`);
  fs.mkdirSync(folder, { recursive: true });

  const html = buildPresentationHtml({ ...req, title }, theme, format);
  const htmlPath = path.join(folder, format === "presentation" ? "apresentacao.html" : `${format}.html`);
  fs.writeFileSync(htmlPath, html, "utf-8");

  const warnings: string[] = [];
  let pdfPath: string | undefined;
  let pngPath: string | undefined;

  const wantPdf = req.exportPdf ?? format === "presentation";
  const wantPng = req.exportPng ?? format !== "presentation";
  const chrome = await findChromeBinary();

  if (!chrome) {
    warnings.push("Google Chrome não encontrado para exportar PDF/PNG; HTML interativo salvo normalmente.");
  } else {
    const fileUrl = `file://${htmlPath}`;
    if (wantPdf) {
      const targetPdf = path.join(folder, format === "presentation" ? "apresentacao.pdf" : `${format}.pdf`);
      try {
        await execFileAsync(
          chrome,
          [
            "--headless=new",
            "--no-sandbox",
            "--disable-gpu",
            "--no-pdf-header-footer",
            `--print-to-pdf=${targetPdf}`,
            fileUrl
          ],
          { timeout: 25_000 }
        );
        if (fs.existsSync(targetPdf)) pdfPath = targetPdf;
      } catch (err) {
        warnings.push(`Falha ao gerar PDF via Chrome headless: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (wantPng) {
      const targetPng = path.join(folder, `${format}.png`);
      try {
        await execFileAsync(
          chrome,
          [
            "--headless=new",
            "--no-sandbox",
            "--disable-gpu",
            `--window-size=${dim.width},${dim.height}`,
            "--hide-scrollbars",
            `--screenshot=${targetPng}`,
            fileUrl
          ],
          { timeout: 25_000 }
        );
        if (fs.existsSync(targetPng)) pngPath = targetPng;
      } catch (err) {
        warnings.push(`Falha ao gerar PNG via Chrome headless: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  return {
    folder,
    htmlPath,
    pdfPath,
    pngPath,
    theme,
    format,
    slideCount: req.slides && req.slides.length > 0 ? req.slides.length : 1,
    warnings
  };
}
