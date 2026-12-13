/**
 * M3.5.33 — Pruebas de calidad comercial del motor visual:
 *
 * 1. Chip REVIEW PENDING fuera de los PNG/PDF finales (default); showStatus
 *    solo para QA; estado preservado en reportes/metadatos.
 * 2. Límites geométricos adaptativos: ningún título invade una decoración
 *    (medición real en Chromium para los5 roles con títulos largos).
 * 3. Legibilidad: referencias ≥24px y contraste WCAG AA (muted5.31,
 *    kicker sageDeep4.29, cuerpo8.76, títulos13.85).
 * 4. Integridad editorial: promesa de elementos (5 errores →5 desarrollados
 *    → ok;3 prometidos/2 desarrollados → faltan3,4,5 → no ok).
 * 5. CTA no redundante: píldora omitida si el texto ya desarrolla el CTA;
 *    píldora presente si el CTA es distinto.
 * 6. Producción end-to-end: informe con integrity + PDF con estado en
 *    METADATOS (subject) + PNG sin chip (píxel verificado en Chromium).
 *
 * Sin red: Chromium local de Playwright.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { Browser, Page } from "@playwright/test"
import {
  checkElementPromise,
  isCtaRedundant,
  buildSlideHtml,
  buildPreviewHtml,
  produceCarouselVisuals,
  assignSlideRoles,
  resolveBrand
} from "../visual"
import { launchBrowser, newSlidePage } from "../visual/renderer"
import { hasChromium } from "./visual-env"
import { PDFDocument } from "pdf-lib"
import type { EditorialCarouselDraft } from "../visual"

//── Contraste WCAG (mismo cálculo que la evaluación de la fase) ─────────────

function relLuminance(hex: string): number {
  const ch = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * ch(1) + 0.7152 * ch(3) + 0.0722 * ch(5)
}
function contrast(a: string, b: string): number {
  const [la, lb] = [relLuminance(a), relLuminance(b)]
  const [hi, lo] = la > lb ? [la, lb] : [lb, la]
  return (hi + 0.05) / (lo + 0.05)
}

const CREAM = "#F7F2E7"

//── Fixtures ────────────────────────────────────────────────────────────────

const LONG_TITLE = "Error uno: poca cantidad del protector solar aplicado en todas las zonas expuestas de la cara"

function slide(over: Partial<EditorialCarouselDraft["slides"][number]>): EditorialCarouselDraft["slides"][number] {
  return {
    number: 1,
    title: "Título",
    text: "Texto de la diapositiva para la prueba de calidad comercial del motor visual.",
    objective: "",
    visualIdea: "",
    ...over
  }
}

//──1/4) Integridad editorial: promesa de elementos ─────────────────────────

describe("M3.5.33 · integridad — promesa de elementos", () => {
  it("M3.5.30 real: '5 errores' →3 individuales +2 SOLO en resumen (M3.5.34: NEEDS_REVIEW)", () => {
    const draft: EditorialCarouselDraft = {
      format: "CAROUSEL",
      slides: [
        slide({ number: 1, title: "5 errores al usar protector solar", objective: "presentar portada" }),
        slide({ number: 2, title: "¿Te ha pasado?", objective: "contexto" }),
        slide({ number: 3, title: "Error uno: poca cantidad", objective: "explicar error" }),
        slide({ number: 4, title: "Error dos: aplicarlo tarde", objective: "explicar error" }),
        slide({ number: 5, title: "Error tres: no reaplicar", objective: "explicar error" }),
        slide({ number: 6, title: "Errores cuatro y cinco + resumen", objective: "cerrar resumen" })
      ],
      claimLinks: []
    }
    const r = checkElementPromise(draft)
    expect(r.promised).toBe(5)
    expect(r.noun).toBe("errores")
    // M3.5.34 reality check: "Errores cuatro y cinco + resumen" tiene DOS
    // ordinales en UN título → resumen, no desarrollo individual.
    expect(r.developed).toEqual([1, 2, 3])
    expect(r.summaryOnly).toEqual([4, 5])
    expect(r.missing).toEqual([])
    expect(r.present).toEqual([1, 2, 3, 4, 5])
    // Antes (M3.5.33) esto era ok:true — ahora exige revisión humana.
    expect(r.status).toBe("NEEDS_REVIEW")
    expect(r.ok).toBe(false)
  })

  it("promesa incumplida: '3 pasos' con solo2 desarrollados → faltan2,3", () => {
    const draft: EditorialCarouselDraft = {
      format: "CAROUSEL",
      slides: [
        slide({ number: 1, title: "3 pasos para tu rutina", objective: "presentar portada" }),
        slide({ number: 2, title: "Paso uno: limpia", objective: "explicar paso" }),
        slide({ number: 3, title: "Paso dos: hidrata", objective: "explicar paso" })
      ],
      claimLinks: []
    }
    const r = checkElementPromise(draft)
    expect(r.promised).toBe(3)
    expect(r.developed).toEqual([1, 2])
    expect(r.missing).toEqual([3])
    expect(r.ok).toBe(false)
  })

  it("sin promesa numérica en títulos → ok (nada que verificar)", () => {
    const draft: EditorialCarouselDraft = {
      format: "CAROUSEL",
      slides: [
        slide({ number: 1, title: "Rutina de cuidado facial", objective: "presentar portada" }),
        slide({ number: 2, title: "Limpieza diaria", objective: "explicar" })
      ],
      claimLinks: []
    }
    const r = checkElementPromise(draft)
    expect(r.promised).toBeNull()
    expect(r.ok).toBe(true)
    expect(r.missing).toEqual([])
  })

  it("listas '1.' en títulos cuentan como desarrollados", () => {
    const draft: EditorialCarouselDraft = {
      format: "CAROUSEL",
      slides: [
        slide({ number: 1, title: "2 consejos rápidos", objective: "presentar portada" }),
        slide({ number: 2, title: "1. Aplica con generosidad", objective: "consejo" }),
        slide({ number: 3, title: "2. Reaplica cada dos horas", objective: "consejo" })
      ],
      claimLinks: []
    }
    const r = checkElementPromise(draft)
    expect(r.ok).toBe(true)
    expect(r.developed).toEqual([1, 2])
  })
})

//──5) CTA no redundante ────────────────────────────────────────────────────

describe("M3.5.33 · CTA no redundante", () => {
  const closeText =
    "Cubre las orejas, el cuello y el cuero cabelludo. Guarda este carrusel y consulta a un profesional si tienes dudas sobre tu piel."

  it("CTA sustancialmente idéntico al texto → redundante", () => {
    const cta = "Guarda esta publicación y consulta a un profesional si tienes dudas sobre tu piel."
    expect(isCtaRedundant(closeText, cta)).toBe(true)
  })

  it("CTA distinto (reserva por DM) → NO redundante", () => {
    const cta = "Escríbenos al DM para reservar tu cita de valoración con el equipo."
    expect(isCtaRedundant(closeText, cta)).toBe(false)
  })

  it("CTA muy corto (<3 palabras contento) → nunca se declara redundante", () => {
    expect(isCtaRedundant(closeText, "Síguenos")).toBe(false)
  })

  it("la plantilla de cierre omite la píldora redundante y conserva el texto", () => {
    const d: EditorialCarouselDraft = {
      format: "CAROUSEL",
      slides: [
        slide({
          number: 6,
          title: "Cierre",
          text: closeText,
          objective: "cerrar resumen"
        })
      ],
      cta: "Guarda esta publicación y consulta a un profesional si tienes dudas sobre tu piel.",
      claimLinks: []
    }
    const html = buildSlideHtml("close", d.slides[0], {
      number: 6,
      total: 6,
      statusLabel: "s",
      statusKind: "gray",
      cta: d.cta
    })
    expect(html).not.toContain('<div class="cta-pill"') // la clase existe en CSS; el ELEMENTO se omite
    expect(html).toContain(escapeForTest(closeText))
  })

  it("la plantilla de cierre SÍ renderiza un CTA no redundante", () => {
    const d: EditorialCarouselDraft = {
      format: "CAROUSEL",
      slides: [slide({ number: 6, title: "Cierre", text: closeText, objective: "cerrar resumen" })],
      cta: "Escríbenos al DM para reservar tu cita de valoración con el equipo.",
      claimLinks: []
    }
    const html = buildSlideHtml("close", d.slides[0], {
      number: 6,
      total: 6,
      statusLabel: "s",
      statusKind: "gray",
      cta: d.cta
    })
    expect(html).toContain('<div class="cta-pill"')
    expect(html).toContain(escapeForTest(d.cta!))
  })
})

function escapeForTest(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

//──1) Chip fuera de los finales + preview sin chip ─────────────────────────

describe("M3.5.33 · chip REVIEW PENDING fuera de los finales", () => {
  const base = { number: 1, total: 6, statusLabel: "Revisión pendiente", statusKind: "amber" as const }

  it("buildSlideHtml: sin chip por defecto", () => {
    const html = buildSlideHtml("cover", slide({ title: "Portada" }), base)
    expect(html).not.toContain('class="chip')
    expect(html).not.toContain("Revisión pendiente")
  })

  it("buildSlideHtml: showStatus=true → chip (QA)", () => {
    const html = buildSlideHtml("cover", slide({ title: "Portada" }), { ...base, showStatus: true })
    expect(html).toContain('class="chip amber"')
  })

  it("buildPreviewHtml: la vista previa tampoco lleva chip", () => {
    const html = buildPreviewHtml(
      [{ number: 1, title: "Portada", pngPath: "/tmp/x.png", dataUri: "data:image/png;base64,AA==" }],
      { statusLabel: "Revisión pendiente", statusKind: "amber", heading: "Carrusel" }
    )
    expect(html).not.toContain('class="chip')
    expect(html).not.toContain("Revisión pendiente")
    // El disclaimer de calidad se mantiene (sin declarar estado)
    expect(html).toContain("La calidad visual no implica validación científica")
  })
})

//──3) Legibilidad (fuentes y referencias) ──────────────────────────────────

describe("M3.5.33 · legibilidad de fuentes y referencias", () => {
  const html = () =>
    buildSlideHtml(
      "content",
      slide({
        title: "Referencias",
        scientificRef:
          "https://www.aad.org/public/everyday-care/sun-protection/shade-clothing-sunscreen/how-to-apply-sunscreen"
      }),
      { number: 3, total: 6, statusLabel: "s", statusKind: "gray" }
    )

  it("las referencias (.source) usan ≥24px (antes20 = ilegible en móvil)", () => {
    const m = html().match(/\.source \{[^}]*font-size: (\d+)px/s)
    expect(m).not.toBeNull()
    expect(Number(m![1])).toBeGreaterThanOrEqual(24)
  })

  it("el número de página (.pagenum) usa ≥24px", () => {
    const m = html().match(/\.pagenum \{[^}]*font-size: (\d+)px/s)
    expect(m).not.toBeNull()
    expect(Number(m![1])).toBeGreaterThanOrEqual(24)
  })

  it("contraste WCAG AA: muted ≥4.5, kicker ≥3 (texto grande), cuerpo/títulos ≥4.5", () => {
    // Tokens reales del tema (M3.5.33 los oscureció a AA)
    const muted = "#5C6759" // .source/.pagenum sobre crema
    const sageDeep = "#5E7A52" // .kicker (26px bold = texto grande)
    const body = "#3E463D"
    const ink = "#20261F"
    expect(contrast(muted, CREAM)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(sageDeep, CREAM)).toBeGreaterThanOrEqual(3)
    expect(contrast(body, CREAM)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(ink, CREAM)).toBeGreaterThanOrEqual(4.5)
  })

  it("el CSS de la pieza referencia los tokens AA (no los antiguos)", () => {
    const h = html()
    expect(h).not.toContain("#7A8478") // muted antiguo (3.48 FAIL)
    expect(h).toContain("#5C6759")
    // kicker usa sageDeep (no sage #88B078 =2.21 FAIL)
    const kicker = h.match(/\.kicker \{[^}]*color: (#?\w+)/s)
    expect(kicker?.[1]).toBe("#5E7A52")
  })
})

//──2) Límites geométricos adaptativos (Chromium real) ──────────────────────

describe.skipIf(!hasChromium())("M3.5.33 · límites geométricos adaptativos (título vs decoración)", () => {
  let browser: Browser
  let page: Page

  const ROLES: Array<{ role: string; objective: string }> = [
    { role: "cover", objective: "presentar portada" },
    { role: "intro", objective: "contexto general" },
    { role: "content", objective: "explicar error" },
    { role: "recommendation", objective: "recomendar consejo" },
    { role: "close", objective: "cerrar resumen" }
  ]

  beforeAll(async () => {
    browser = await launchBrowser()
    page = await newSlidePage(browser)
  }, 60000)

  afterAll(async () => {
    await page?.close()
    await browser?.close()
  })

  for (const { role, objective } of ROLES) {
    it(`rol ${role}: un título LARGO no invade la decoración`, async () => {
      const html = buildSlideHtml(
        role,
        slide({ number: 3, title: LONG_TITLE, objective, text: LONG_TITLE + ". " + LONG_TITLE }),
        { number: 3, total: 6, statusLabel: "s", statusKind: "gray", cta: "Guarda este carrusel para después." }
      )
      await page.setContent(html, { waitUntil: "load" })
      await page.waitForSelector("html[data-fit-done='1']", { timeout: 5000 })

      const geom = await page.evaluate(() => {
        const out: Array<{ el: string; text: DOMRect | null; deco: DOMRect }> = []
        const decos = Array.from(document.querySelectorAll(".deco"))
        const targets = Array.from(document.querySelectorAll("h1, .body-text, .kicker"))
        for (const t of targets) {
          const r = document.createRange()
          r.selectNodeContents(t)
          const tr = r.getBoundingClientRect()
          for (const d of decos) {
            out.push({ el: t.tagName + "." + t.className, text: tr, deco: d.getBoundingClientRect() })
          }
        }
        return out
      })

      for (const g of geom) {
        if (!g.text || g.text.width === 0) continue
        const GAP = 8
        const overlapX = Math.min(g.text.right, g.deco.right) - Math.max(g.text.left, g.deco.left)
        const overlapY = Math.min(g.text.bottom, g.deco.bottom) - Math.max(g.text.top, g.deco.top)
        const collides = overlapX > GAP && overlapY > GAP
        expect(
          collides,
          `${role}: "${g.el}" invade decoración en ${Math.round(overlapX)}×${Math.round(overlapY)}px`
        ).toBe(false)
      }
    }, 30000)
  }
})

//──6) Producción end-to-end: informe, PDF metadatos, PNG sin chip ──────────

describe.skipIf(!hasChromium())("M3.5.33 · producción end-to-end (calidad comercial)", () => {
  let outRoot: string
  let browser: Browser
  let result: Awaited<ReturnType<typeof produceCarouselVisuals>>

  const DRAFT: EditorialCarouselDraft = {
    format: "CAROUSEL",
    slides: [
      slide({
        number: 1,
        title: "3 pasos para tu rutina",
        text: "Estos son los tres pasos esenciales de cuidado.",
        objective: "presentar portada"
      }),
      slide({
        number: 2,
        title: "¿Por qué empezar hoy?",
        text: "Tu piel merece una rutina constante y sencilla cada día.",
        objective: "enganchar al lector"
      }),
      slide({
        number: 3,
        title: "Paso uno: limpia",
        text: "Limpia tu rostro por la mañana y por la noche con un limpiador suave.",
        objective: "explicar paso"
      }),
      slide({
        number: 4,
        title: "Paso dos: hidrata",
        text: "Aplica hidratante sobre la piel aún húmeda para sellar la humedad.",
        objective: "explicar paso"
      }),
      slide({
        number: 5,
        title: "Paso tres: protege",
        text: "Termina con protector solar cada mañana, incluso en días nublados.",
        objective: "cierre resumen"
      })
    ],
    // CTA DISTINTO del texto de cierre → la píldora sí debe renderizarse
    cta: "Escríbenos al DM para reservar tu cita de valoración con el equipo.",
    claimLinks: []
  }

  beforeAll(async () => {
    outRoot = fs.mkdtempSync(path.join(os.tmpdir(), "visual-m333-"))
    browser = await launchBrowser()
    result = await produceCarouselVisuals(DRAFT, {
      outRoot,
      productionId: "m3533-quality",
      editorialStatus: { validationStatus: "NEEDS_REVIEW" },
      withPreview: true,
      withPdf: true
    })
  }, 180000)

  afterAll(async () => {
    await browser?.close()
    if (outRoot) fs.rmSync(outRoot, { recursive: true, force: true })
  })

  it("informe: bloque integrity con promesa, CTA y estado fuera de las piezas", () => {
    const report = JSON.parse(fs.readFileSync(result.reportPath, "utf8"))
    expect(report.engine).toContain("M3.5.33")
    // (a) promesa de elementos verificada
    expect(report.integrity.elementPromise.promised).toBe(3)
    expect(report.integrity.elementPromise.developed).toEqual([1, 2, 3])
    expect(report.integrity.elementPromise.ok).toBe(true)
    // (b) CTA no redundante → píldora renderizada
    expect(report.integrity.cta.present).toBe(true)
    expect(report.integrity.cta.redundant).toBe(false)
    expect(report.integrity.cta.pillRendered).toBe(true)
    // (c) chip fuera de las piezas por defecto
    expect(report.integrity.statusOnPieces).toBe(false)
    // sin warnings de integridad
    expect(report.warnings.join(" ")).not.toContain("INTEGRIDAD")
    expect(report.warnings.join(" ")).not.toContain("CTA redundante")
    // estado editorial PRESERVADO en el informe
    expect(report.editorial.validationStatus).toBe("NEEDS_REVIEW")
  })

  it("PDF: estado editorial en METADATOS (subject), nunca como etiqueta", async () => {
    expect(result.pdfPath).toBeTruthy()
    const doc = await PDFDocument.load(fs.readFileSync(result.pdfPath!))
    expect(doc.getSubject()).toBe("Estado editorial: Revisión pendiente")
    expect(doc.getPageCount()).toBe(5)
  })

  it("editorial-status.json conserva el estado (reporte interno)", () => {
    const status = JSON.parse(fs.readFileSync(result.statusPath, "utf8"))
    expect(status.validationStatus).toBe("NEEDS_REVIEW")
    expect(status.note).toContain("NO lo modifica")
  })

  it("PNG del rol INTRO: píxel de la esquina superior-derecha = crema (sin chip)", async () => {
    // El slide2 es "intro" (sin decoración arriba a la derecha): si hubiera
    // chip ámbar, el píxel (950,85) sería (251,240,220); sin chip = crema.
    const intro = result.slides.find((s) => s.role === "intro")
    expect(intro).toBeTruthy()
    const dataUri = `data:image/png;base64,${fs.readFileSync(intro!.path).toString("base64")}`
    const page = await newSlidePage(browser)
    await page.setContent(`<canvas id="c" width="1080" height="1350"></canvas><img id="i" src="${dataUri}">`, {
      waitUntil: "load"
    })
    await page.waitForFunction(() => (document.getElementById("i") as HTMLImageElement).complete, undefined, {
      timeout: 10000
    })
    const [r, g, b] = await page.evaluate(() => {
      const c = document.getElementById("c") as HTMLCanvasElement
      const ctx = c.getContext("2d")!
      ctx.drawImage(document.getElementById("i") as HTMLImageElement, 0, 0)
      const d = ctx.getImageData(950, 85, 1, 1).data
      return [d[0], d[1], d[2]]
    })
    await page.close()
    // crema #F7F2E7 = (247,242,231) — tolerancia ±4
    expect(Math.abs(r - 247)).toBeLessThanOrEqual(4)
    expect(Math.abs(g - 242)).toBeLessThanOrEqual(4)
    expect(Math.abs(b - 231)).toBeLessThanOrEqual(4)
  }, 60000)

  it("las5 imágenes son1080×1350 sin desbordes (calidad conservada)", () => {
    expect(result.slides).toHaveLength(5)
    for (const s of result.slides) {
      expect(s.width).toBe(1080)
      expect(s.height).toBe(1350)
      expect(s.overflow).toEqual([])
    }
    expect(result.checks.noOverflow).toBe(true)
    expect(result.previewPath && fs.existsSync(result.previewPath)).toBe(true)
    // roles variados (cover/intro/content/close)
    expect(result.checks.distinctRoles).toBeGreaterThanOrEqual(3)
  })

  it("la entrada editorial NO se altera (CTA íntegro en input.json)", () => {
    const input = JSON.parse(fs.readFileSync(result.inputPath, "utf8"))
    expect(input.draft.cta).toBe(DRAFT.cta)
    expect(input.slideCount).toBe(5)
  })
})

//── Compatibilidad M3.5.32: la marca sigue funcionando ─────────────────────

describe("M3.5.33 · compatibilidad con configuración de marca M3.5.32", () => {
  it("una marca custom con motif sigue aplicándose (chip fuera, marca dentro)", () => {
    const html = buildSlideHtml("cover", slide({ title: "Portada de marca" }), {
      number: 1,
      total: 6,
      statusLabel: "Revisión pendiente",
      statusKind: "amber",
      brand: resolveBrand({ name: "Marca Custom QA", motif: "leaf" })
    })
    expect(html).toContain("Marca Custom QA")
    expect(html).toContain("deco-leaf") // motif fijo M3.5.32
    expect(html).not.toContain('class="chip') // chip fuera M3.5.33
  })
})

//── Reutilización: roles compartidos con la suite existente ────────────────

describe("M3.5.33 · assignSlideRoles sigue estable (compat)", () => {
  it("los6 roles del carrusel M3.5.30 no cambian", () => {
    const roles = assignSlideRoles([
      slide({ title: "5 errores al usar protector solar", objective: "presentar portada" }),
      slide({ title: "¿Te ha pasado?", objective: "contexto" }),
      slide({ title: "Error uno: poca cantidad", objective: "explicar error" }),
      slide({ title: "Error dos: aplicarlo tarde", objective: "explicar error" }),
      slide({ title: "Error tres: no reaplicar", objective: "explicar error" }),
      slide({ title: "Errores cuatro y cinco + resumen", objective: "cerrar resumen" })
    ])
    expect(roles[0]).toBe("cover")
    expect(roles[5]).toBe("close")
    expect(new Set(roles).size).toBeGreaterThanOrEqual(3)
  })
})
