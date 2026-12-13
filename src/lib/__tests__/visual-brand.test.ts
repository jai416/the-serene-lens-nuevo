/**
 * M3.5.32 — Pruebas de hardening del motor visual:
 *
 * A) Los TRES defectos visuales documentados en la revisión de M3.5.31:
 *    1. num-badge gigante recortado por el panel (fragmentos tipo residuo)
 *       → eliminado; el kicker posicional conserva la orientación.
 *    2. `word-break: break-all` partía URLs a mitad de palabra
 *       → `overflow-wrap: anywhere` (cortes naturales guion/slash).
 *    3. El "+" del título de cierre choca con el grafismo checklist
 *       → padding-right en el h1 del cierre; verificación GEOMÉTRICA en
 *         Chromium (rect del texto vs rect del deco, sin intersección).
 *
 * B) Configuración de marca independiente del contenido (brand.ts):
 *    defaults históricos, overrides de nombre/handle/paleta/tipografía,
 *    motivo gráfico, validación de logotipo y compatibilidad.
 *
 * C) Producción end-to-end con marca custom (informe + PNG).
 *
 * Sin red: Chromium local de Playwright para las mediciones.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { Browser, Page } from "@playwright/test"
import { resolveBrand, assertValidLogoSvg, DEFAULT_BRAND, type BrandIdentity } from "../visual/brand"
import { buildSlideHtml } from "../visual/templates"
import { THEME } from "../visual/theme"
import { launchBrowser, newSlidePage } from "../visual/renderer"
import { hasChromium } from "./visual-env"
import { produceCarouselVisuals } from "../visual/production"
import type { CarouselSlide } from "@/lib/editorial/content-writer"

//── Fixtures ────────────────────────────────────────────────────────────────

const SLIDE_CONTENT: CarouselSlide = {
  number: 3,
  title: "Error uno: poca cantidad",
  text: "Usar muy poco protector deja zonas de la piel sin cubrir.",
  objective: "explicar",
  visualIdea: ""
}

const SLIDE_CLOSE: CarouselSlide = {
  number: 6,
  // Título largo con "+" final: era el que chocaba con el checklist
  title: "Errores cuatro y cinco + resumen",
  text: "Cubre las orejas, el cuello y el cuero cabelludo.",
  objective: "cerrar",
  visualIdea: ""
}

const SLIDE_WITH_URL: CarouselSlide = {
  ...SLIDE_CONTENT,
  scientificRef:
    "https://www.aad.org/public/everyday-care/sun-protection/shade-clothing-sunscreen/how-to-apply-sunscreen"
}

const baseOpts = {
  number: 3,
  total: 6,
  statusLabel: "Revisión pendiente",
  statusKind: "amber" as const
}

//── A) Defectos ─────────────────────────────────────────────────────────────

describe("M3.5.32 · defecto1 — num-badge recortado eliminado", () => {
  it("el template 'content' ya NO contiene num-badge (sin fragmentos residuales)", () => {
    const html = buildSlideHtml("content", SLIDE_CONTENT, baseOpts)
    expect(html).not.toContain("num-badge")
    expect(html).not.toContain('aria-hidden="true">' + "03")
  })

  it("la orientación se conserva en el kicker posicional", () => {
    const html = buildSlideHtml("content", SLIDE_CONTENT, baseOpts)
    expect(html).toContain("03 / 06")
  })
})

describe("M3.5.32 · defecto2 — corte de URLs a mitad de palabra", () => {
  it("la regla ACTIVA de .source usa overflow-wrap:anywhere (no break-all)", () => {
    const html = buildSlideHtml("content", SLIDE_WITH_URL, baseOpts)
    // La regla efectiva (dentro del bloque .source), no el comentario
    expect(html).toMatch(/\.source \{[^}]*overflow-wrap: anywhere/s)
    expect(html).toMatch(/\.source \{[^}]*word-break: normal/s)
    // La regla efectiva NO aplica break-all
    expect(html).not.toMatch(/\.source \{[^}]*break-all/s)
  })

  it("la URL completa se muestra íntegra en el pie (procedencia)", () => {
    const html = buildSlideHtml("content", SLIDE_WITH_URL, baseOpts)
    expect(html).toContain(SLIDE_WITH_URL.scientificRef!)
  })
})

describe("M3.5.32 · defecto3 — título de cierre vs grafismo checklist", () => {
  it("el h1 del cierre reserva padding-right para no invadir el deco", () => {
    const html = buildSlideHtml("close", SLIDE_CLOSE, { ...baseOpts, number: 6 })
    expect(html).toMatch(/<h1[^>]*padding-right:\s*260px/)
  })
})

//── Mediciones geométricas reales en Chromium ───────────────────────────────

describe.skipIf(!hasChromium())("M3.5.32 · verificación geométrica en navegador (defectos1 y3)", () => {
  let browser: Browser
  let page: Page

  beforeAll(async () => {
    browser = await launchBrowser()
    page = await newSlidePage(browser)
  }, 60000)

  afterAll(async () => {
    await page?.close()
    await browser?.close()
  })

  it("defecto1: el DOM del slide 'content' no tiene elemento num-badge", async () => {
    const html = buildSlideHtml("content", SLIDE_CONTENT, baseOpts)
    await page.setContent(html, { waitUntil: "load" })
    await page.waitForSelector("html[data-fit-done='1']", { timeout: 3000 })
    const count = await page.evaluate(() => document.querySelectorAll(".num-badge").length)
    expect(count).toBe(0)
    // el kicker posicional sí está presente
    const kicker = await page.evaluate(() => document.querySelector(".kicker")?.textContent ?? "")
    expect(kicker).toContain("03 / 06")
  })

  it("defecto2: el CSS computado de .source es overflow-wrap:anywhere", async () => {
    const html = buildSlideHtml("content", SLIDE_WITH_URL, baseOpts)
    await page.setContent(html, { waitUntil: "load" })
    await page.waitForSelector("html[data-fit-done='1']", { timeout: 3000 })
    const style = await page.evaluate(() => {
      const el = document.querySelector(".source")
      if (!el) return null
      const cs = window.getComputedStyle(el)
      return { overflowWrap: cs.overflowWrap, wordBreak: cs.wordBreak }
    })
    expect(style).not.toBeNull()
    expect(style!.overflowWrap).toBe("anywhere")
    expect(style!.wordBreak).toBe("normal")
  })

  it("defecto3: el rectángulo del TEXTO del título no intersecciona con el checklist", async () => {
    const html = buildSlideHtml("close", SLIDE_CLOSE, { ...baseOpts, number: 6 })
    await page.setContent(html, { waitUntil: "load" })
    await page.waitForSelector("html[data-fit-done='1']", { timeout: 3000 })

    const geom = await page.evaluate(() => {
      const h1 = document.querySelector("h1")
      const deco = document.querySelector(".deco-check")
      if (!h1 || !deco) return null
      // Rect del CONTENIDO DE TEXTO (líneas reales), no de la caja block
      // (la caja ocupa el ancho completo aunque el texto no llegue ahí).
      const range = document.createRange()
      range.selectNodeContents(h1)
      const t = range.getBoundingClientRect()
      const d = deco.getBoundingClientRect()
      return {
        text: { left: t.left, right: t.right, top: t.top, bottom: t.bottom },
        deco: { left: d.left, right: d.right, top: d.top, bottom: d.bottom }
      }
    })
    expect(geom).not.toBeNull()

    const { text, deco } = geom!
    // Sin intersección en ALGÚN eje (horizontal o vertical)
    const separated =
      text.right <= deco.left || text.left >= deco.right || text.bottom <= deco.top || text.top >= deco.bottom
    expect(
      separated,
      `texto(${Math.round(text.left)}-${Math.round(text.right)},${Math.round(text.top)}-${Math.round(text.bottom)}) ` +
        `vs deco(${Math.round(deco.left)}-${Math.round(deco.right)},${Math.round(deco.top)}-${Math.round(deco.bottom)})`
    ).toBe(true)
  })
})

//── B) Configuración de marca ───────────────────────────────────────────────

describe("M3.5.32 · resolveBrand — compatibilidad con defaults históricos", () => {
  it("sin identity conserva EXACTAMENTE la configuración previa a M3.5.32", () => {
    const b = resolveBrand()
    expect(b.name).toBe("The Serene Lens")
    expect(b.handle).toBe("the-serene-lens")
    expect(b.logoSvg).toBeNull()
    expect(b.motif).toBeNull()
    expect(b.colors).toEqual(THEME.colors)
    expect(b.fonts).toEqual(THEME.fonts)
    // También con null explícito
    expect(resolveBrand(null)).toEqual(b)
    // Y el DEFAULT_BRAND declarado coincide
    expect(DEFAULT_BRAND.name).toBe("The Serene Lens")
  })

  it("overrides parciales: lo no especificado mantiene el default", () => {
    const b = resolveBrand({ name: "Marca Custom" })
    expect(b.name).toBe("Marca Custom")
    expect(b.colors).toEqual(THEME.colors) // paleta intacta
    expect(b.fonts).toEqual(THEME.fonts) // tipografía intacta
    expect(b.handle).toBeNull() // marca custom SIN handle → no se inventa uno
  })

  it("paleta custom: solo las claves overrideadas cambian", () => {
    const b = resolveBrand({ name: "X", palette: { cream: "#FFFDF5" } })
    expect(b.colors.cream).toBe("#FFFDF5")
    expect(b.colors.sage).toBe(THEME.colors.sage) // resto idéntico
    expect(Object.keys(b.colors).sort()).toEqual(Object.keys(THEME.colors).sort())
  })

  it("tipografía custom: solo las familias overrideadas cambian", () => {
    const b = resolveBrand({ name: "X", fonts: { serif: "'Mi Serif', serif" } })
    expect(b.fonts.serif).toBe("'Mi Serif', serif")
    expect(b.fonts.sans).toBe(THEME.fonts.sans)
  })

  it("handle explícito (string o null) se respeta siempre", () => {
    expect(resolveBrand({ name: "X", handle: "@custom" }).handle).toBe("@custom")
    expect(resolveBrand({ name: "X", handle: null }).handle).toBeNull()
  })

  it("motif se propaga", () => {
    expect(resolveBrand({ name: "X", motif: "leaf" }).motif).toBe("leaf")
    expect(resolveBrand({ name: "X" }).motif).toBeNull()
  })
})

describe("M3.5.32 · validación de logotipo (fail-closed)", () => {
  const valid = '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="16" fill="#88B078"/></svg>'

  it("SVG válido → aceptado", () => {
    expect(() => assertValidLogoSvg(valid)).not.toThrow()
    const b = resolveBrand({ name: "X", logoSvg: valid })
    expect(b.logoSvg).toBe(valid)
  })

  it("sin elemento <svg> → rechazado", () => {
    expect(() => assertValidLogoSvg("<img src=x>")).toThrow(/<svg/)
    expect(() => assertValidLogoSvg("logo plano")).toThrow(/<svg/)
  })

  it("con <script> → rechazado", () => {
    expect(() => assertValidLogoSvg("<svg><script>alert(1)</script></svg>")).toThrow(/script/)
  })

  it("con atributos de evento (on…) → rechazado", () => {
    expect(() => assertValidLogoSvg('<svg onload="x()"></svg>')).toThrow(/evento/)
    expect(() => assertValidLogoSvg('<svg onclick="x()"></svg>')).toThrow(/evento/)
  })
})

describe("M3.5.32 · buildSlideHtml aplica la marca (independiente del contenido)", () => {
  const custom: BrandIdentity = {
    name: "Cliente Demo",
    handle: "@clientdemo",
    palette: { cream: "#FFFDF5", sageDeep: "#3D5A34" },
    fonts: { serif: "'Mi Serif', Georgia, serif" },
    motif: "leaf"
  }

  it("marca custom: nombre en cabecera, default ausente", () => {
    const html = buildSlideHtml("cover", SLIDE_CONTENT, {
      ...baseOpts,
      brand: resolveBrand(custom)
    })
    expect(html).toContain("Cliente Demo")
    expect(html).not.toContain("The Serene Lens")
    expect(html).toContain("@clientdemo")
    // colores y tipografía custom presentes en el CSS
    expect(html).toContain("#FFFDF5")
    expect(html).toContain("'Mi Serif', Georgia, serif")
    // motif fijo: la pieza RENDERIZA la hoja (elemento svg), no el sol
    expect(html).toMatch(/<svg class="deco deco-leaf"/)
    expect(html).not.toMatch(/<svg class="deco deco-sun"/)
  })

  it("logo SVG se renderiza en la cabecera", () => {
    const logo = '<svg viewBox="0 0 40 40"><rect width="40" height="40" fill="#3D5A34"/></svg>'
    const html = buildSlideHtml("close", SLIDE_CLOSE, {
      ...baseOpts,
      brand: resolveBrand({ name: "Con Logo", logoSvg: logo })
    })
    expect(html).toContain("brand-logo")
    expect(html).toContain('<rect width="40" height="40" fill="#3D5A34"/>')
    expect(html).toContain("Con Logo")
  })

  it("handle null → pie sin handle (no se inventa)", () => {
    const html = buildSlideHtml("content", SLIDE_CONTENT, {
      ...baseOpts,
      brand: resolveBrand({ name: "Sin Handle" })
    })
    // el span del pagenum izquierdo queda vacío
    expect(html).toMatch(/<div class="pagenum">\s*<span><\/span>/)
    expect(html).not.toContain("the-serene-lens")
  })

  it("compatibilidad: SIN brand → idéntico al comportamiento M3.5.31", () => {
    const html = buildSlideHtml("content", SLIDE_CONTENT, baseOpts)
    expect(html).toContain("The Serene Lens")
    expect(html).toContain("the-serene-lens")
    expect(html).toContain(THEME.colors.cream) // paleta histórica
    // sin logo NO se renderiza el span de logo (la clase CSS existe en base)
    expect(html).not.toContain('<span class="brand-logo">')
  })

  it("el CONTENIDO editorial no cambia con la marca (verbatim)", () => {
    const a = buildSlideHtml("content", SLIDE_CONTENT, baseOpts)
    const b = buildSlideHtml("content", SLIDE_CONTENT, {
      ...baseOpts,
      brand: resolveBrand(custom)
    })
    expect(b).toContain(escapeForTest(SLIDE_CONTENT.title))
    expect(b).toContain(escapeForTest(SLIDE_CONTENT.text))
    expect(a).toContain(escapeForTest(SLIDE_CONTENT.title))
  })
})

function escapeForTest(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

//── C) Producción end-to-end con marca custom ───────────────────────────────

describe.skipIf(!hasChromium())("M3.5.32 · producción con marca custom (informe + PNG)", () => {
  let outRoot: string
  let result: Awaited<ReturnType<typeof produceCarouselVisuals>>

  beforeAll(async () => {
    outRoot = fs.mkdtempSync(path.join(os.tmpdir(), "visual-brand-"))
    const draft = {
      format: "CAROUSEL",
      slides: [
        {
          number: 1,
          title: "Portada de prueba",
          text: "Texto de portada para la prueba de marca.",
          objective: "presentar portada",
          visualIdea: ""
        },
        {
          number: 2,
          title: "Cierre de prueba",
          text: "Texto de cierre para la prueba de marca.",
          objective: "cierre resumen",
          visualIdea: ""
        }
      ],
      cta: "Guarda esta publicación.",
      claimLinks: []
    }
    result = await produceCarouselVisuals(draft, {
      outRoot,
      productionId: "brand-custom-test",
      brand: {
        name: "Marca Prueba M3532",
        handle: "@prueba",
        palette: { cream: "#FFFDF5" },
        motif: "leaf"
      },
      editorialStatus: { validationStatus: "NEEDS_REVIEW" },
      withPreview: true,
      withPdf: true
    })
  }, 180000)

  afterAll(() => {
    if (outRoot) fs.rmSync(outRoot, { recursive: true, force: true })
  })

  it("el informe registra la marca aplicada", () => {
    const report = JSON.parse(fs.readFileSync(result.reportPath, "utf8"))
    expect(report.brand.name).toBe("Marca Prueba M3532")
    expect(report.brand.handle).toBe("@prueba")
    expect(report.brand.customPalette).toBe(true)
    expect(report.brand.motif).toBe("leaf")
    expect(report.brand.logo).toBe(false)
    expect(report.engine).toMatch(/^Growth Engine · visual \(M3\.5\.\d+\)$/)
  })

  it("genera las2 imágenes + preview + PDF con la marca", () => {
    expect(result.slides).toHaveLength(2)
    for (const s of result.slides) {
      expect(fs.existsSync(s.path)).toBe(true)
      expect(s.width).toBe(1080)
      expect(s.height).toBe(1350)
      expect(s.overflow).toEqual([])
    }
    expect(result.previewPath && fs.existsSync(result.previewPath)).toBe(true)
    expect(result.pdfPath && fs.existsSync(result.pdfPath)).toBe(true)
    expect(result.checks.noOverflow).toBe(true)
  }, 60000)

  it("la entrada editorial NO se alteró por la marca", () => {
    const input = JSON.parse(fs.readFileSync(result.inputPath, "utf8"))
    expect(input.slideCount).toBe(2)
    expect(input.draft.slides[0].title).toBe("Portada de prueba")
    // el estado editorial se conserva (NEEDS_REVIEW)
    const status = JSON.parse(fs.readFileSync(result.statusPath, "utf8"))
    expect(status.validationStatus).toBe("NEEDS_REVIEW")
  })
})
