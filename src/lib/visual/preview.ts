/**
 * M3.5.31 — Vista previa del carrusel completo (contact sheet).
 *
 * Compone TODAS las diapositivas renderizadas en una sola imagen HTML+
 * Chromium (sin sharp ni dependencias nuevas): rejilla 3×2 con número de
 * orden, título y badge de estado. La preview usa los PNGs ya verificados
 * (embebidos en base64), por lo que refleja exactamente lo que se entrega.
 */

import { THEME } from "./theme"
import { escapeHtml } from "./templates"

export interface PreviewSlideInput {
  number: number
  title: string
  pngPath: string
  /** data URI base64 del PNG. */
  dataUri: string
}

export interface PreviewOptions {
  statusLabel: string
  statusKind: "amber" | "sage" | "gray"
  /** Título del carrusel (p. ej. primer slide o topic). */
  heading: string
  /** Marca para el pie (M3.5.32). Default: nombre histórico. */
  brandName?: string
}

const THUMB_W = 440
const THUMB_H = 550 // 4:5 exacto
const GAP = 40
const PAD = 56
const COLS = 3

/** Construye el HTML del contact sheet. */
export function buildPreviewHtml(slides: PreviewSlideInput[], opts: PreviewOptions): string {
  const rows = Math.ceil(slides.length / COLS)
  const width = PAD * 2 + COLS * THUMB_W + (COLS - 1) * GAP
  const headerH = 150
  const height = PAD * 2 + headerH + rows * (THUMB_H + 74) + (rows - 1) * GAP + 40

  const cells = slides
    .map(
      (s, i) => `
    <figure class="cell">
      <img src="${s.dataUri}" width="${THUMB_W}" height="${THUMB_H}" alt="Diapositiva ${s.number}"/>
      <figcaption>
        <span class="idx">${s.number < 10 ? `0${s.number}` : s.number}</span>
        <span class="ttl">${escapeHtml(s.title)}</span>
      </figcaption>
    </figure>`
    )
    .join("")

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8"/>
<style>
  * { margin:0; padding:0; box-sizing:border-box; }
  body {
    width:${width}px; height:${height}px; background:#ECE7DC;
    font-family:${THEME.fonts.sans}; color:${THEME.colors.ink};
    padding:${PAD}px; overflow:hidden;
  }
  header { display:flex; justify-content:space-between; align-items:flex-start;
           margin-bottom:36px; height:${headerH - 36}px; }
  h1 { font-family:${THEME.fonts.serif}; font-size:44px; line-height:1.2; max-width:${width - PAD * 2 - 360}px; }
  .sub { font-size:20px; color:${THEME.colors.muted}; margin-top:10px; letter-spacing:2px; text-transform:uppercase; }
  .chip { font-size:20px; font-weight:700; letter-spacing:1.5px; padding:10px 22px;
          border-radius:999px; text-transform:uppercase; white-space:nowrap; }
  .chip.amber { background:${THEME.colors.chipAmberBg}; color:${THEME.colors.chipAmberInk}; border:2px solid ${THEME.colors.chipAmberInk}33; }
  .chip.sage  { background:${THEME.colors.chipSageBg};  color:${THEME.colors.chipSageInk};  border:2px solid ${THEME.colors.chipSageInk}33; }
  .chip.gray  { background:${THEME.colors.chipGrayBg};  color:${THEME.colors.chipGrayInk};  border:2px solid ${THEME.colors.chipGrayInk}33; }
  .grid { display:grid; grid-template-columns:repeat(${COLS}, ${THUMB_W}px); gap:${GAP}px; }
  .cell { width:${THUMB_W}px; }
  .cell img { display:block; border-radius:14px; box-shadow:0 14px 34px rgba(32,38,31,0.18); }
  figcaption { display:flex; align-items:baseline; gap:12px; margin-top:14px; }
  .idx { font-family:${THEME.fonts.serif}; font-size:30px; font-weight:700; color:${THEME.colors.sageDeep}; }
  .ttl { font-size:21px; color:${THEME.colors.body}; line-height:1.3; }
  footer { position:absolute; bottom:${PAD - 18}px; left:${PAD}px; right:${PAD}px;
           display:flex; justify-content:space-between; font-size:19px; color:${THEME.colors.muted};
           letter-spacing:2px; }
</style>
</head>
<body>
  <header>
    <div>
      <h1>${escapeHtml(opts.heading)}</h1>
      <div class="sub">Vista previa del carrusel · ${slides.length} diapositivas · 1080 × 1350 (4:5)</div>
    </div>
  </header>
  <div class="grid">${cells}</div>
  <footer>
    <span>${escapeHtml(opts.brandName ?? "The Serene Lens")} · Growth Engine</span>
    <span>La calidad visual no implica validación científica</span>
  </footer>
</body>
</html>`
}
