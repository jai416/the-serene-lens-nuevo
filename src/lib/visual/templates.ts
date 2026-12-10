/**
 * M3.5.31 — Plantillas HTML de las diapositivas (1080×1350, 4:5).
 *
 * Cinco composiciones distintas por rol (cover / intro / content /
 * recommendation / close): portada, introducción, explicación,
 * recomendación y cierre — nunca seis imágenes idénticas.
 *
 * INTEGRIDAD EDITORIAL:
 *  - `title` y `text` del borrador se insertan VERBATIM (solo escape HTML):
 *    no se reescriben, no se truncan, no se añaden cifras ni consejos.
 *  - El chip de estado NO se renderiza en las piezas por defecto (M3.5.33):
 *    el estado editorial vive en metadatos y reportes internos
 *    (editorial-status.json, production-report.json, metadatos del PDF).
 *    `showStatus: true` lo habilita solo para QA interna.
 *  - Si la diapositiva trae `scientificRef`, la URL se muestra como
 *    procedencia en el pie (no se elimina referencia alguna).
 *
 * Anti-desborde: cada bloque de texto lleva `data-fit` con tamaño base y
 * mínimo (THEME.minFont); un script inline reduce el tamaño de fuente hasta
 * que `scrollHeight <= clientHeight`. Si aun así desborda, el renderer lo
 * detecta y la producción FALLA (nunca corta texto en silencio).
 */

import { THEME } from "./theme"
import { resolveBrand, type BrandPalette, type ResolvedBrand } from "./brand"
import { isCtaRedundant } from "./integrity"
import type { CarouselSlide } from "@/lib/editorial/content-writer"

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

export interface BuildSlideOptions {
  /** 1-based número de diapositiva (para el pie "01 / 06"). */
  number: number
  total: number
  /** Chip de estado editorial. M3.5.33: por defecto NO se renderiza en la
   *  pieza (estado en metadatos/reportes); `true` solo para QA interna. */
  showStatus?: boolean
  statusLabel: string
  statusKind: "amber" | "sage" | "gray"
  /** CTA del borrador (solo en la plantilla de cierre). */
  cta?: string | null
  /** Kicker superior del cover (default "Instagram · Carrusel"). */
  kicker?: string
  /**
   * Fuentes a mostrar en el pie (procedencia): scientificRef del slide +
   * sourceUrl de sus claimLinks (deduplicadas). Si se omite, se usa
   * `slide.scientificRef`.
   */
  sources?: string[]
  /**
   * Identidad de marca resuelta (M3.5.32). Si se omite se usan los
   * defaults históricos (The Serene Lens) — compatibilidad M3.5.31.
   */
  brand?: ResolvedBrand
}

//── Decoraciones SVG (skincare / protección solar, sin assets externos) ─────
// M3.5.32: cada decoración es una FUNCIÓN de la paleta de marca, para que
// los colores configurados por cliente se apliquen también al arte.

function sunburst(c: BrandPalette): string {
  return `
<svg class="deco deco-sun" viewBox="0 0 400 400" aria-hidden="true">
  <circle cx="200" cy="200" r="78" fill="none" stroke="${c.gold}" stroke-width="3" opacity="0.55"/>
  <circle cx="200" cy="200" r="52" fill="${c.gold}" opacity="0.16"/>
  ${Array.from({ length: 16 }, (_, i) => {
    const a = (i * Math.PI * 2) / 16
    const x1 = 200 + Math.cos(a) * 96
    const y1 = 200 + Math.sin(a) * 96
    const x2 = 200 + Math.cos(a) * (i % 2 === 0 ? 140 : 118)
    const y2 = 200 + Math.sin(a) * (i % 2 === 0 ? 140 : 118)
    return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${c.gold}" stroke-width="${i % 2 === 0 ? 4 : 2.5}" opacity="0.5" stroke-linecap="round"/>`
  }).join("")}
</svg>`
}

function droplet(c: BrandPalette): string {
  return `
<svg class="deco deco-droplet" viewBox="0 0 120 160" aria-hidden="true">
  <path d="M60 8 C60 8 18 62 18 100 a42 42 0 0 0 84 0 C102 62 60 8 60 8 Z"
    fill="none" stroke="${c.sage}" stroke-width="3.5" opacity="0.5"/>
  <path d="M44 96 a16 16 0 0 0 16 16" fill="none" stroke="${c.sage}" stroke-width="3" opacity="0.4" stroke-linecap="round"/>
</svg>`
}

function leaf(c: BrandPalette): string {
  return `
<svg class="deco deco-leaf" viewBox="0 0 160 160" aria-hidden="true">
  <path d="M28 132 C28 62 76 24 136 24 C136 92 92 136 28 132 Z" fill="${c.sageLight}" opacity="0.85"/>
  <path d="M34 126 C70 92 100 62 128 36" fill="none" stroke="${c.sageDeep}" stroke-width="3" opacity="0.55" stroke-linecap="round"/>
</svg>`
}

function shield(c: BrandPalette): string {
  return `
<svg class="deco deco-shield" viewBox="0 0 140 160" aria-hidden="true">
  <path d="M70 8 L128 32 V84 C128 120 102 144 70 152 C38 144 12 120 12 84 V32 Z"
    fill="none" stroke="${c.sage}" stroke-width="3.5" opacity="0.55"/>
  <path d="M44 82 L64 102 L98 62" fill="none" stroke="${c.sageDeep}" stroke-width="5"
    opacity="0.7" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`
}

function checklist(c: BrandPalette): string {
  return `
<svg class="deco deco-check" viewBox="0 0 160 160" aria-hidden="true">
  <rect x="20" y="14" width="120" height="132" rx="12" fill="none" stroke="${c.sageDeep}" stroke-width="3.5" opacity="0.55"/>
  <line x1="44" y1="52" x2="116" y2="52" stroke="${c.sageDeep}" stroke-width="3" opacity="0.4"/>
  <line x1="44" y1="80" x2="116" y2="80" stroke="${c.sageDeep}" stroke-width="3" opacity="0.4"/>
  <line x1="44" y1="108" x2="96" y2="108" stroke="${c.sageDeep}" stroke-width="3" opacity="0.4"/>
  <path d="M30 46 l8 8 l14 -16" fill="none" stroke="${c.sage}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M30 74 l8 8 l14 -16" fill="none" stroke="${c.sage}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`
}

const DECOR: Record<string, (c: BrandPalette) => string> = {
  cover: sunburst,
  intro: droplet,
  content: shield,
  recommendation: leaf,
  close: checklist,
}

/** Motivos disponibles para `brand.motif` (identidad fija en todas las piezas). */
const MOTIF: Record<string, (c: BrandPalette) => string> = {
  sun: sunburst,
  droplet,
  leaf,
  shield,
  checklist,
}

//── CSS compartido ──────────────────────────────────────────────────────────

function baseCss(brand: ResolvedBrand): string {
  const c = brand.colors
  const f = brand.fonts
  return `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: ${THEME.canvas.width}px; height: ${THEME.canvas.height}px; }
  body {
    font-family: ${f.sans};
    background: ${c.cream};
    color: ${c.body};
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }
  .canvas {
    position: relative;
    width: ${THEME.canvas.width}px;
    height: ${THEME.canvas.height}px;
    padding: ${THEME.spacing.padY}px ${THEME.spacing.padX}px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .topbar {
    display: flex; justify-content: space-between; align-items: center;
    z-index: 3; flex: 0 0 auto;
  }
  .brand {
    font-family: ${f.serif};
    font-size: 24px; letter-spacing: 6px; text-transform: uppercase;
    color: ${c.sageDeep}; font-weight: 600;
    display: flex; align-items: center; gap: 14px;
  }
  .brand-logo { display: flex; }
  .brand-logo svg { display: block; height: 44px; width: auto; }
  .chip {
    font-size: 20px; font-weight: 700; letter-spacing: 1.5px;
    padding: 10px 22px; border-radius: 999px; text-transform: uppercase;
  }
  .chip.amber { background: ${c.chipAmberBg}; color: ${c.chipAmberInk}; border: 2px solid ${c.chipAmberInk}33; }
  .chip.sage  { background: ${c.chipSageBg};  color: ${c.chipSageInk};  border: 2px solid ${c.chipSageInk}33; }
  .chip.gray  { background: ${c.chipGrayBg};  color: ${c.chipGrayInk};  border: 2px solid ${c.chipGrayInk}33; }
  .stage {
    position: relative; z-index: 2; flex: 1 1 auto;
    display: flex; flex-direction: column; justify-content: center;
    min-height: 0; overflow: hidden; gap: 34px;
  }
  /* Hijos a tamaño natural: si el contenido NO cabe, stage.scrollHeight lo
     revela (con flex-shrink los hijos se encogerían y enmascararían el
     desborde). El auto-ajuste reduce fuentes hasta que CAE dentro. */
  .stage > * { flex: 0 0 auto; }
  .kicker {
    font-size: 26px; font-weight: 700; letter-spacing: 5px;
    /* M3.5.33: sage (#88B078, contraste2.21 FAIL) → sageDeep (4.29 AA). */
    text-transform: uppercase; color: ${c.sageDeep};
  }
  h1 {
    /* line-height ≥ área de glifos de Noto Serif (~1.25em): si es menor,
       scrollHeight supera clientHeight aunque NO haya recorte real
       (falso positivo del detector). 1.35 da margen en ambas direcciones. */
    font-family: ${f.serif}; color: ${c.ink};
    font-weight: 700; line-height: 1.35; letter-spacing: -0.5px;
  }
  .body-text {
    font-size: 36px; line-height: 1.62; color: ${c.body}; font-weight: 400;
  }
  .rule { height: 4px; width: 132px; background: ${c.sage}; border-radius: 2px; }
  .cta-pill {
    display: inline-block; align-self: flex-start;
    background: ${c.sageDeep}; color: ${c.white};
    font-size: 32px; font-weight: 700; line-height: 1.45;
    padding: 26px 44px; border-radius: 18px; letter-spacing: 0.3px;
  }
  .foot {
    z-index: 3; flex: 0 0 auto; display: flex; flex-direction: column; gap: 12px;
  }
  /* M3.5.32 fix: la regla .source de abajo usa overflow-wrap:anywhere en
     lugar de word-break:break-all, que partía URLs a mitad de palabra
     ("how-to-app/ly-sunscreen"); ahora prefiere cortes naturales. */
  .source {
    /* M3.5.33:20px era ilegible en móvil (≈7px reales al escalar1080→390).
       Sube a24px + muted AA (5.31) → referencias siempre legibles. */
    font-size: 24px; color: ${c.muted}; line-height: 1.5; font-weight: 500;
    overflow-wrap: anywhere; word-break: normal;
    border-left: 4px solid ${c.sageLight}; padding-left: 16px;
  }
  .pagenum {
    display: flex; justify-content: space-between; align-items: center;
    /* M3.5.33:24px mínimo legible en móvil (antes22). */
    font-size: 24px; letter-spacing: 3px; color: ${c.muted}; font-weight: 600;
  }
  .pagenum .n { color: ${c.sageDeep}; font-family: ${f.serif}; font-size: 28px; }
  .deco { position: absolute; z-index: 1; pointer-events: none; }
  .deco-sun    { width: 560px; height: 560px; top: -150px; right: -170px; }
  .deco-droplet{ width: 210px; height: 280px; bottom: 150px; right: 70px; opacity: 0.9; }
  .deco-shield { width: 230px; height: 264px; top: 130px; right: 64px; }
  .deco-leaf   { width: 300px; height: 300px; bottom: -60px; right: -60px; }
  .deco-check  { width: 250px; height: 250px; top: 120px; right: 70px; }
  .panel {
    background: ${c.ivory}; border: 2px solid ${c.sageLight};
    border-radius: 28px; padding: 52px 56px; z-index: 2;
    box-shadow: 0 18px 44px rgba(32, 38, 31, 0.07);
  }
  .panel.sage { background: ${c.sagePanel}; border-color: ${c.sage}44; }
`
}

//── Composiciones por rol ───────────────────────────────────────────────────

function stageFor(role: string, slide: CarouselSlide, opts: BuildSlideOptions): string {
  const title = escapeHtml(slide.title ?? "")
  const text = escapeHtml(slide.text ?? "")
  const pad = opts.number < 10 ? `0${opts.number}` : `${opts.number}`
  const tot = opts.total < 10 ? `0${opts.total}` : `${opts.total}`

  switch (role) {
    case "cover":
      // Portada: título hero enorme + sol decorativo + regla de acento.
      return `
      <div class="stage">
        <div class="kicker" data-fit data-base="26" data-min="22">${escapeHtml(opts.kicker ?? "Instagram · Carrusel")}</div>
        <h1 data-fit data-base="96" data-min="56" style="font-size:96px">${title}</h1>
        <div class="rule"></div>
        <p class="body-text" data-fit data-base="36" data-min="28">${text}</p>
      </div>`

    case "intro":
      // Introducción: bloque centrado con gota decorativa.
      return `
      <div class="stage" style="text-align:center; align-items:center;">
        <div class="kicker" data-fit data-base="26" data-min="22">${pad} / ${tot}</div>
        <h1 data-fit data-base="74" data-min="48" style="font-size:74px">${title}</h1>
        <div class="rule" style="align-self:center"></div>
        <p class="body-text" data-fit data-base="38" data-min="28">${text}</p>
      </div>`

    case "content":
      // Explicación: panel con texto + escudo.
      // M3.5.32 fix1: se ELIMINÓ el número gigante de fondo (num-badge) —
      // el panel lo recortaba y asomaban fragmentos que parecían residuos.
      // El kicker posicional "03 / 06" conserva la orientación sin artefactos.
      return `
      <div class="stage">
        <div class="kicker" data-fit data-base="26" data-min="22">${pad} / ${tot}</div>
        <h1 data-fit data-base="78" data-min="48" style="font-size:78px">${title}</h1>
        <div class="rule"></div>
        <div class="panel">
          <p class="body-text" data-fit data-base="37" data-min="27">${text}</p>
        </div>
      </div>`

    case "recommendation":
      // Recomendación: panel salvia destacado + hoja decorativa.
      return `
      <div class="stage">
        <div class="kicker" data-fit data-base="26" data-min="22">Recomendación</div>
        <h1 data-fit data-base="74" data-min="48" style="font-size:74px">${title}</h1>
        <div class="panel sage">
          <p class="body-text" data-fit data-base="38" data-min="28">${text}</p>
        </div>
      </div>`

    case "close":
    default:
      // Cierre: texto + CTA del borrador en píldora + checklist.
      // M3.5.33 fix3: padding-right inicial + límite geométrico adaptativo
      // en FIT_SCRIPT (mide texto real vs .deco y reserva margen).
      // M3.5.33 req5: si el texto ya desarrolla el CTA (redundancia ≥60%),
      // la píldora se OMITE — el contenido sigue completo y sin duplicarse.
      const ctaRedundant = opts.cta ? isCtaRedundant(slide.text ?? "", opts.cta) : false
      return `
      <div class="stage">
        <div class="kicker" data-fit data-base="26" data-min="22">Para recordar</div>
        <h1 data-fit data-base="72" data-min="46" style="font-size:72px; padding-right:260px">${title}</h1>
        <div class="rule"></div>
        <p class="body-text" data-fit data-base="36" data-min="27">${text}</p>
        ${opts.cta && !ctaRedundant ? `<div class="cta-pill" data-fit data-base="32" data-min="24">${escapeHtml(opts.cta)}</div>` : ""}
      </div>`
  }
}

//── Script anti-desborde (inline, sin red) ──────────────────────────────────
//
// Nivel de medición: `.stage` (altura fija por flex). Los bloques de texto
// tienen altura auto, así que individualmente scrollH==clientH siempre;
// el exceso real lo acumula el contenedor. Estrategia: partir de los
// tamaños base y reducir de2 en2 el bloque de FUENTE MÁS GRANDE que aún
// supere su mínimo, hasta que el stage quepa (o no queda margen → el
// renderer lo detecta y la producción falla; nunca se corta texto).

const FIT_SCRIPT = `
<script>
(function () {
  var stage = document.querySelector(".stage");
  var nodes = Array.prototype.slice.call(document.querySelectorAll("[data-fit]"));
  var sizes = nodes.map(function (el) {
    var base = parseInt(el.getAttribute("data-base"), 10) || 36;
    el.style.fontSize = base + "px";
    return { el: el, size: base, min: parseInt(el.getAttribute("data-min"), 10) || 24 };
  });
  function fitFonts() {
    var guard = 0;
    while (stage.scrollHeight > stage.clientHeight + 1 && guard < 300) {
      var target = null;
      for (var i = 0; i < sizes.length; i++) {
        var s = sizes[i];
        if (s.size > s.min && (target === null || s.size > target.size)) target = s;
      }
      if (!target) break;
      target.size -= 2;
      target.el.style.fontSize = target.size + "px";
      guard++;
    }
  }
  fitFonts();
  // M3.5.33: LÍMITE GEOMÉTRICO ADAPTIVO texto↔decoración.
  // Se mide el rango real de TEXTO de cada bloque contra la caja de cada
  // .deco; si lo invade (>8px en ambos ejes), se reserva padding-right
  // incremental (+20px, tope420) y se reajustan las fuentes en cada paso.
  // Determinista, sin red, funciona con cualquier marca/motivo (M3.5.32).
  var decos = Array.prototype.slice.call(document.querySelectorAll(".deco"));
  if (decos.length) {
    var GAP = 8;
    function textRect(el) {
      var r = document.createRange();
      r.selectNodeContents(el);
      return r.getBoundingClientRect();
    }
    function hits(el) {
      var t = textRect(el);
      if (t.width === 0 && t.height === 0) return false;
      for (var d = 0; d < decos.length; d++) {
        var g = decos[d].getBoundingClientRect();
        if (t.right > g.left + GAP && t.left < g.right - GAP &&
            t.bottom > g.top + GAP && t.top < g.bottom - GAP) return true;
      }
      return false;
    }
    for (var n = 0; n < nodes.length; n++) {
      var el2 = nodes[n];
      var pad = parseInt(el2.style.paddingRight, 10) || 0;
      var g2 = 0;
      while (hits(el2) && g2 < 40) {
        pad += 20;
        if (pad > 420) break;
        el2.style.paddingRight = pad + "px";
        fitFonts();
        g2++;
      }
    }
    fitFonts();
  }
  document.documentElement.setAttribute("data-fit-done", "1");
})();
</script>`

/**
 * Construye el HTML completo de una diapositiva.
 * El contenido (`title`/`text`/`cta`) se inserta verbatim (escaped).
 * La marca (M3.5.32) es independiente del contenido: defaults históricos
 * cuando no se provee `opts.brand`.
 */
export function buildSlideHtml(
  role: string,
  slide: CarouselSlide,
  opts: BuildSlideOptions
): string {
  const brand = opts.brand ?? resolveBrand()
  // Procedencia visible: fuentes del slide (scientificRef + claimLinks del
  // slide). Nunca se elimina una referencia presente en el borrador.
  const urls = (opts.sources ?? [(slide.scientificRef ?? "").trim()].filter(Boolean))
    .map((u) => u.trim())
    .filter(Boolean)
  const uniq = [...new Set(urls)]
  const label = uniq.length > 1 ? "Fuentes" : "Fuente"
  const sourceHtml =
    uniq.length > 0
      ? `<div class="source">${label}:<br/>${uniq.map((u) => escapeHtml(u)).join("<br/>")}</div>`
      : ""

  // Decoración: motif fijo de marca si lo hay; si no, variedad por rol.
  const decorFn = brand.motif ? MOTIF[brand.motif] ?? DECOR[role] ?? DECOR.content : DECOR[role] ?? DECOR.content
  const decorHtml = decorFn(brand.colors)

  // Cabecera: logo opcional (SVG validado en resolveBrand) + nombre comercial.
  const brandHtml = `${brand.logoSvg ? `<span class="brand-logo">${brand.logoSvg}</span>` : ""}<span>${escapeHtml(brand.name)}</span>`

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8"/>
<style>${baseCss(brand)}
  /* Sin overflow:hidden en bloques de texto: recortaría acentos/áreas de
     glifo cuando line-height es justo. El recorte real lo previene el
     auto-ajuste a nivel de .stage y lo detecta el renderer. */
</style>
</head>
<body>
  <div class="canvas" id="canvas">
    ${decorHtml}
    <div class="topbar">
      <div class="brand">${brandHtml}</div>
      ${opts.showStatus ? `<div class="chip ${opts.statusKind}">${escapeHtml(opts.statusLabel)}</div>` : ""}
    </div>
    ${stageFor(role, slide, opts)}
    <div class="foot">
      ${sourceHtml}
      <div class="pagenum">
        <span>${brand.handle ? escapeHtml(brand.handle) : ""}</span>
        <span class="n">${pad2(opts.number)} / ${pad2(opts.total)}</span>
      </div>
    </div>
  </div>
  ${FIT_SCRIPT}
</body>
</html>`
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${String(n)}`
}
