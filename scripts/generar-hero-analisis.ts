/**
 * Generador del hero "análisis de piel" (M3.6 · fase de diseño).
 *
 * Contexto: el hero actual (`/images/hero-skincare.webp`) es una foto genérica
 * de skincare en un rectángulo redondeado: no muestra el producto (el análisis)
 * y `object-cover` recorta la imagen. Este script renderiza un visual nuevo y
 * realista: un mockup de móvil con una FOTO REAL de rostro analyzed (recortada
 * de `public/images/before-after-before.png`, que el repo ya usa), overlay de
 * zonas detectadas, métricas del análisis y una tarjeta Antes/Después.
 *
 * - Render: Playwright + Chromium local (mismo motor que `src/lib/visual`),
 *   con los tokens de marca de `src/lib/visual/theme.ts`.
 * - Salida: `public/images/hero-analisis.png` (1200×1500, deviceScaleFactor 1)
 *   y `public/images/hero-analisis.webp` (sólo si `sharp` está disponible;
 *   `sharp` NO es dependencia declarada del repo, llega transitiva de Next).
 * - NO toca la base de datos ni hace red.
 *
 * Uso:  npx tsx scripts/generar-hero-analisis.ts
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { launchBrowser } from "../src/lib/visual/renderer"

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, "..")
const PUBLIC_IMAGES = join(ROOT, "public", "images")

const CANVAS_W = 1200
const CANVAS_H = 1500

/** Tokens de marca (mismos valores que src/lib/visual/theme.ts). */
const C = {
  cream: "#F7F2E7",
  ivory: "#FBF8F1",
  sage: "#88B078",
  sageDeep: "#5E7A52",
  sageLight: "#E2ECE0",
  sagePanel: "#EDF3EA",
  ink: "#20261F",
  body: "#3E463D",
  muted: "#5C6759",
  gold: "#D9A441",
  white: "#FFFFFF",
} as const

function dataUri(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase()
  const mime = ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "webp" ? "image/webp" : "image/png"
  return `data:${mime};base64,${readFileSync(path).toString("base64")}`
}

function buildHtml(photo: string): string {
  // `before-after-before.png` = 1152×864 con 2 paneles de 576×864.
  //  - panel izquierdo (0..576)  = rostro con acné
  //  - panel derecho  (576..1152) = rostro con piel limpia
  const photoUrl = dataUri(photo)

  const metrics = [
    { label: "Hidratación", value: 72, tone: C.sage },
    { label: "Textura", value: 64, tone: "#7FA3C4" },
    { label: "Poros", value: 58, tone: C.gold },
  ]

  const metricRows = metrics
    .map(
      (m) => `
      <div class="metric">
        <div class="metric-head"><span>${m.label}</span><b>${m.value}%</b></div>
        <div class="bar"><span style="width:${m.value}%;background:${m.tone}"></span></div>
      </div>`
    )
    .join("")

  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8" />
<style>
  @font-face { font-family: 'Noto Serif'; src: local('Noto Serif'); }
  * { margin:0; padding:0; box-sizing:border-box; }
  body {
    width:${CANVAS_W}px; height:${CANVAS_H}px; overflow:hidden;
    font-family:'Noto Sans','Liberation Sans',Arial,sans-serif;
    background:
      radial-gradient(760px 620px at 88% 6%, ${C.sageLight} 0%, rgba(226,236,224,0) 62%),
      radial-gradient(620px 520px at 4% 92%, #EFE6D4 0%, rgba(239,230,212,0) 60%),
      linear-gradient(168deg, ${C.ivory} 0%, ${C.cream} 58%, #F1EADB 100%);
    color:${C.ink};
    -webkit-font-smoothing:antialiased;
  }
  .wrap { position:relative; width:${CANVAS_W}px; height:${CANVAS_H}px; }

  /* ── badge superior derecho ── */
  .chip {
    display:inline-flex; align-items:center; gap:9px;
    padding:11px 20px; border-radius:999px;
    font-size:19px; font-weight:700; letter-spacing:.2px;
    box-shadow:0 10px 26px rgba(32,38,31,.10);
  }
  .chip.sage { background:${C.sage}; color:${C.ink}; }
  .chip.amber { background:#F6E4C3; color:#7A5A16; }
  .chip .dot { width:9px; height:9px; border-radius:50%; background:${C.ink}; opacity:.75; }
  .chip.amber .dot { background:#A87A20; }
  .chiprow { position:absolute; top:52px; right:56px; display:flex; gap:12px; z-index:6; }

  /* ── mockup de móvil ── */
  .phone {
    position:absolute; left:392px; top:150px; width:416px; height:900px;
    background:${C.ink}; border-radius:46px; padding:12px;
    box-shadow:0 46px 90px rgba(32,38,31,.26), 0 8px 22px rgba(32,38,31,.16);
    z-index:3;
  }
  .screen {
    position:relative; width:100%; height:100%; border-radius:36px; overflow:hidden;
    background:${C.white}; display:flex; flex-direction:column;
  }
  .notch {
    position:absolute; top:10px; left:50%; transform:translateX(-50%);
    width:96px; height:20px; border-radius:12px; background:${C.ink}; opacity:.85; z-index:5;
  }
  .shot { position:relative; width:392px; height:585px; background-image:url("${photoUrl}");
    background-size:784px 588px; background-position:0 0; background-repeat:no-repeat; }
  .shot::after { content:""; position:absolute; inset:0;
    background:linear-gradient(180deg, rgba(32,38,31,.30) 0%, rgba(32,38,31,0) 34%, rgba(32,38,31,.16) 100%); }
  .scanline { position:absolute; left:0; right:0; top:236px; height:3px;
    background:linear-gradient(90deg, rgba(136,176,120,0), ${C.sage}, rgba(136,176,120,0));
    box-shadow:0 0 16px rgba(136,176,120,.85); z-index:4; }
  .zone { position:absolute; width:52px; height:52px; margin:-26px 0 0 -26px; border-radius:50%;
    border:3px solid rgba(255,255,255,.92); background:rgba(136,176,120,.20);
    box-shadow:0 0 0 6px rgba(136,176,120,.28); z-index:4; }
  .zone.gold { background:rgba(217,164,65,.22); box-shadow:0 0 0 6px rgba(217,164,65,.26); }
  .zone-tag { position:absolute; z-index:5; padding:5px 11px; border-radius:999px;
    background:rgba(32,38,31,.82); color:#fff; font-size:14px; font-weight:700; white-space:nowrap; }

  .panel { padding:20px 22px 24px; }
  .panel h4 { font-size:20px; font-weight:800; letter-spacing:.2px; margin-bottom:4px; }
  .panel .sub { font-size:15px; color:${C.muted}; margin-bottom:16px; }
  .metric { margin-bottom:14px; }
  .metric-head { display:flex; justify-content:space-between; font-size:15px; color:${C.body}; margin-bottom:6px; }
  .metric-head b { color:${C.ink}; }
  .bar { height:9px; border-radius:6px; background:#EDEAE1; overflow:hidden; }
  .bar span { display:block; height:100%; border-radius:6px; }
  .cta { margin-top:16px; background:${C.sage}; color:${C.ink}; text-align:center;
    padding:14px; border-radius:999px; font-weight:800; font-size:17px; }

  /* ── tarjeta antes/después ── */
  .card-ba {
    position:absolute; left:52px; bottom:150px; width:430px; z-index:5;
    background:${C.white}; border-radius:26px; padding:20px;
    box-shadow:0 30px 60px rgba(32,38,31,.18);
  }
  .card-ba h5 { font-size:19px; font-weight:800; margin-bottom:14px; display:flex; align-items:center; gap:9px; }
  .card-ba h5 i { width:10px; height:10px; border-radius:50%; background:${C.gold}; display:inline-block; }
  .ba-row { display:flex; gap:14px; }
  .ba { flex:1; }
  .ba .ph { width:100%; height:184px; border-radius:16px; background-image:url("${photoUrl}");
    background-size:416px 312px; background-repeat:no-repeat; background-position:0 -60px; }
  .ba.after .ph { background-position:-208px -60px; }
  .ba .lbl { margin-top:9px; font-size:14px; color:${C.muted}; display:flex; justify-content:space-between; }
  .ba .lbl b { color:${C.ink}; font-size:15px; }
  .pill { display:inline-block; margin-top:12px; background:${C.sagePanel}; color:${C.sageDeep};
    border-radius:999px; padding:7px 14px; font-size:14px; font-weight:700; }

  /* ── marca ── */
  .brand { position:absolute; left:56px; top:64px; z-index:5; }
  .brand .name { font-family:'Noto Serif',Georgia,serif; font-size:23px; font-weight:700; letter-spacing:3.4px; }
  .brand .tag { font-size:15px; color:${C.muted}; letter-spacing:.4px; margin-top:4px; }
  .foot { position:absolute; bottom:56px; left:56px; right:56px; display:flex; gap:26px; z-index:5; }
  .foot div { font-size:16px; color:${C.muted}; display:flex; align-items:center; gap:8px; }
  .foot div i { width:8px; height:8px; border-radius:50%; background:${C.sage}; display:inline-block; }
</style></head>
<body><div class="wrap">
  <div class="brand">
    <div class="name">THE SERENE LENS</div>
    <div class="tag">Análisis de piel con IA</div>
  </div>

  <div class="chiprow">
    <span class="chip sage"><span class="dot"></span>Análisis con IA</span>
    <span class="chip amber"><span class="dot"></span>En 30 s</span>
  </div>

  <div class="phone">
    <div class="screen">
      <div class="notch"></div>
      <div class="shot">
        <div class="scanline"></div>
        <div class="zone gold" style="left:157px;top:126px"></div>
        <div class="zone" style="left:75px;top:286px"></div>
        <div class="zone" style="left:194px;top:385px"></div>
        <span class="zone-tag" style="left:222px;top:368px">Acné leve · barbilla</span>
      </div>
      <div class="panel">
        <h4>Tu piel hoy</h4>
        <div class="sub">Tipo mixto con tendencia a grasa en zona T</div>
        ${metricRows}
        <div class="cta">Ver mi rutina personalizada</div>
      </div>
    </div>
  </div>

  <div class="card-ba">
    <h5><i></i>Antes y después · 12 semanas</h5>
    <div class="ba-row">
      <div class="ba"><div class="ph"></div><div class="lbl"><span>Antes</span><b>Acné leve</b></div></div>
      <div class="ba after"><div class="ph"></div><div class="lbl"><span>Después</span><b>Piel pareja</b></div></div>
    </div>
    <span class="pill">+34% en uniformidad de tono</span>
  </div>

  <div class="foot">
    <div><i></i>Privacidad protegida</div>
    <div><i></i>Sin tarjeta de crédito</div>
    <div><i></i>Recomendaciones personalizadas</div>
  </div>
</div></body></html>`
}

async function main() {
  const photo = join(PUBLIC_IMAGES, "before-after-before.png")
  if (!existsSync(photo)) {
    throw new Error(`Falta la foto base: ${photo}`)
  }

  const browser = await launchBrowser()
  try {
    const page = await browser.newPage({
      viewport: { width: CANVAS_W, height: CANVAS_H },
      deviceScaleFactor: 1,
    })
    await page.setContent(buildHtml(photo), { waitUntil: "load" })
    await page.waitForTimeout(400)

    const outPng = join(PUBLIC_IMAGES, "hero-analisis.png")
    await page.screenshot({ path: outPng, clip: { x: 0, y: 0, width: CANVAS_W, height: CANVAS_H } })
    console.log(`[hero] PNG generado: ${outPng}`)

    // WebP sólo si sharp está disponible (dependencia transitiva, no declarada).
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const sharp = require("sharp")
      const outWebp = join(PUBLIC_IMAGES, "hero-analisis.webp")
      await sharp(outPng).webp({ quality: 86 }).toFile(outWebp)
      console.log(`[hero] WebP generado: ${outWebp}`)
    } catch {
      console.log("[hero] sharp no disponible: se deja sólo el PNG (next/image lo optimiza en runtime)")
    }
  } finally {
    await browser.close()
  }
}

main().catch((e) => {
  console.error("[hero] error:", e)
  process.exit(1)
})
