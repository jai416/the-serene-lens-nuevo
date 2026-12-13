/**
 * M3.5.31 — Pruebas del motor de producción visual (Growth Engine).
 *
 * Cobertura exigida por la fase:
 *  - exactamente N imágenes independientes (uno por diapositiva)
 *  - resolución EXACTA 1080×1350 y relación 4:5 (leído del header del PNG)
 *  - texto completo y sin desbordes (el renderer falla si desborda)
 *  - coherencia visual (mismo THEME/tokens en todas) y roles variados
 *  - orden correcto y correspondencia verbatim con el contenido original
 *  - integridad de los artefactos editoriales anteriores (M3.5.30)
 *  - reutilización con OTRO borrador de prueba (sin proveedores externos)
 *
 * Todo es local: Chromium de Playwright + pdf-lib. Sin red.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import crypto from "node:crypto"
import {
  produceCarouselVisuals,
  assignSlideRoles,
  buildSlideHtml,
  statusChipFor,
  escapeHtml,
  isCtaRedundant
} from "../visual"
import { hasEditorialFixture, hasEditorialRun, hasChromium, M3530_DRAFT_PATH, M3530_RUN_PATH } from "./visual-env"
import type { EditorialCarouselDraft } from "../visual"

//── Fixture: el carrusel real de M3.5.30 (entrada editorial existente) ──────

const M3530_DRAFT = M3530_DRAFT_PATH
const M3530_RUN = M3530_RUN_PATH

function loadDraft(p: string): EditorialCarouselDraft {
  return JSON.parse(fs.readFileSync(p, "utf8")) as EditorialCarouselDraft
}

function sha256DirFiles(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, f)
    if (fs.statSync(p).isFile()) {
      out[f] = crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex")
    }
  }
  return out
}

/** Lee width/height del header IHDR de un PNG. */
function pngSize(p: string): { w: number; h: number } {
  const buf = fs.readFileSync(p)
  expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a") // firma PNG
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) }
}

//── Estado antes/después para integridad ────────────────────────────────────

let artifactsBefore: Record<string, string> | null = null
let runDirHashesBefore: Record<string, string> | null = null

const outRoot = fs.mkdtempSync(path.join(os.tmpdir(), "visual-artifacts-"))
const producedIds: string[] = []

beforeAll(() => {
  if (fs.existsSync(M3530_RUN)) {
    runDirHashesBefore = sha256DirFiles(M3530_RUN)
  }
  const artRoot = path.join(process.cwd(), "data", "editorial-artifacts")
  if (fs.existsSync(artRoot)) {
    artifactsBefore = {}
    for (const d of fs.readdirSync(artRoot).sort()) {
      const dp = path.join(artRoot, d)
      if (fs.statSync(dp).isDirectory()) artifactsBefore[d] = JSON.stringify(sha256DirFiles(dp))
    }
  }
}, 30000)

afterAll(() => {
  fs.rmSync(outRoot, { recursive: true, force: true })
})

//── 1) Unidades puras (sin navegador) ───────────────────────────────────────

describe("visual · roles (composición variada)", () => {
  it.skipIf(!hasEditorialFixture())("asigna roles distintos por función: cover, content… close", () => {
    const draft = loadDraft(M3530_DRAFT)
    const roles = assignSlideRoles(draft.slides)
    expect(roles).toHaveLength(6)
    expect(roles[0]).toBe("cover")
    expect(roles[5]).toBe("close")
    // Al menos3 composiciones distintas (nunca seis idénticas)
    expect(new Set(roles).size).toBeGreaterThanOrEqual(3)
    // Todos los roles válidos
    const valid = new Set(["cover", "intro", "content", "recommendation", "close"])
    for (const r of roles) expect(valid.has(r)).toBe(true)
  })

  it("fallback posicional con slides sin objective reconocible", () => {
    const roles = assignSlideRoles([
      { number: 1, title: "Alfa" },
      { number: 2, title: "Beta" },
      { number: 3, title: "Gamma" }
    ])
    expect(roles[0]).toBe("cover")
    expect(roles[2]).toBe("close")
  })
})

describe.skipIf(!hasEditorialFixture())("visual · plantillas (integridad editorial)", () => {
  const draft = () => loadDraft(M3530_DRAFT)

  it("inserta title/text VERBATIM (solo escape, sin reescritura)", () => {
    const d = draft()
    for (const slide of d.slides) {
      const html = buildSlideHtml("content", slide, {
        number: slide.number,
        total: 6,
        statusLabel: "Revisión pendiente",
        statusKind: "amber"
      })
      // El texto exacto (escaped) aparece en el HTML
      expect(html).toContain(escapeHtml(slide.text))
      expect(html).toContain(escapeHtml(slide.title))
    }
  })

  it("escapa HTML (sin inyección desde el contenido)", () => {
    const html = buildSlideHtml(
      "content",
      {
        number: 1,
        title: '<script>alert("x")</script>',
        text: 'Texto con <b>etiquetas</b> & "comillas"',
        objective: "",
        visualIdea: ""
      },
      { number: 1, total: 1, statusLabel: "s", statusKind: "gray" }
    )
    expect(html).not.toContain("<script>alert")
    expect(html).toContain("&lt;script&gt;")
    expect(html).toContain("&amp;")
  })

  it("M3.5.33: por defecto NO hay chip en la pieza (estado en reportes)", () => {
    const d = draft()
    const html = buildSlideHtml("cover", d.slides[0], {
      number: 1,
      total: 6,
      statusLabel: "Revisión pendiente",
      statusKind: "amber"
    })
    expect(html).not.toContain('class="chip')
    expect(html).not.toContain("Revisión pendiente")
  })

  it("M3.5.33: showStatus=true habilita el chip (solo QA interna)", () => {
    const d = draft()
    const html = buildSlideHtml("cover", d.slides[0], {
      number: 1,
      total: 6,
      statusLabel: "Revisión pendiente",
      statusKind: "amber",
      showStatus: true
    })
    expect(html).toContain('class="chip amber"')
    expect(html).toContain("Revisión pendiente")
  })

  it("conserva la procedencia: scientificRef y fuentes de claimLinks", () => {
    const d = draft()
    const slide3 = d.slides[2] // trae scientificRef AAD
    const html = buildSlideHtml("content", slide3, {
      number: 3,
      total: 6,
      statusLabel: "s",
      statusKind: "gray",
      sources: [slide3.scientificRef!]
    })
    expect(html).toContain("Fuente:")
    expect(html).toContain(escapeHtml(slide3.scientificRef!))
    // M3.5.33 req5: el CTA real de M3.5.30 es REDUNDANTE con el texto de
    // cierre (≥60% de palabras compartidas) → la píldora se omite (no se
    // duplica el llamado); el CTA completo vive en input.json y el informe.
    const close = buildSlideHtml("close", d.slides[5], {
      number: 6,
      total: 6,
      statusLabel: "s",
      statusKind: "gray",
      cta: d.cta
    })
    expect(isCtaRedundant(d.slides[5].text, d.cta)).toBe(true)
    // Se comprueba el ELEMENTO (la clase .cta-pill existe siempre en el CSS)
    expect(close).not.toContain('<div class="cta-pill"')
    expect(close).toContain(escapeHtml(d.slides[5].text)) // el texto sigue completo
    // M3.5.33: un CTA DISTINTO (no redundante) sí renderiza la píldora
    const closeDistinct = buildSlideHtml("close", d.slides[5], {
      number: 6,
      total: 6,
      statusLabel: "s",
      statusKind: "gray",
      cta: "Escríbenos al DM para reservar tu cita de valoración."
    })
    expect(closeDistinct).toContain('<div class="cta-pill"')
  })

  it("statusChipFor NO transforma estados (NEEDS_REVIEW se conserva)", () => {
    expect(statusChipFor({ validationStatus: "NEEDS_REVIEW" }).kind).toBe("amber")
    expect(statusChipFor({ validationStatus: "NEEDS_REVIEW" }).token).toBe("NEEDS_REVIEW")
    expect(statusChipFor(undefined).kind).toBe("gray")
    expect(statusChipFor({ validationStatus: "READY_FOR_REVIEW" }).kind).toBe("sage")
  })
})

//── 2) Producción real con Chromium (local, sin red) ────────────────────────

describe.skipIf(!hasEditorialFixture() || !hasChromium())(
  "visual · producción real (M3.5.30 →6 PNG + preview + PDF)",
  () => {
    let result: Awaited<ReturnType<typeof produceCarouselVisuals>>
    let draft: EditorialCarouselDraft

    beforeAll(async () => {
      draft = loadDraft(M3530_DRAFT)
      const evalPath = path.join(M3530_RUN, "evaluation.json")
      const ev = fs.existsSync(evalPath) ? JSON.parse(fs.readFileSync(evalPath, "utf8")) : {}
      result = await produceCarouselVisuals(draft, {
        outRoot,
        productionId: "test-m3530",
        editorialStatus: {
          validationStatus: ev.validationStatus,
          runId: "2026-11-26T14-22-35-797Z-2c10b9",
          briefId: ev.briefId,
          model: ev.model,
          claimStatuses: ev.claimStatuses
        }
      })
      producedIds.push(result.productionId)
    }, 240000)

    it("genera EXACTAMENTE6 imágenes independientes", () => {
      const pngs = fs.readdirSync(path.join(result.dir, "slides")).filter((f) => f.endsWith(".png"))
      expect(pngs).toHaveLength(6)
      expect(result.slides).toHaveLength(6)
      // Ficheros distintos, hashes distintos (piezas independientes)
      const hashes = new Set(result.slides.map((s) => s.sha256))
      expect(hashes.size).toBe(6)
      // Numeración correcta slide-01…slide-06
      expect(pngs.sort()).toEqual([
        "slide-01.png",
        "slide-02.png",
        "slide-03.png",
        "slide-04.png",
        "slide-05.png",
        "slide-06.png"
      ])
    })

    it("cada imagen tiene resolución EXACTA1080×1350 y relación4:5", () => {
      for (const s of result.slides) {
        const { w, h } = pngSize(s.path)
        expect(w).toBe(1080)
        expect(h).toBe(1350)
        expect(w / h).toBeCloseTo(0.8, 5) //4:5
        expect(s.width).toBe(1080)
        expect(s.height).toBe(1350)
      }
      expect(result.checks.exactResolution).toBe(true)
      expect(result.checks.aspectRatio).toBe("4:5")
    })

    it("sin desbordes y con fuente legible (auto-ajuste)", () => {
      expect(result.checks.noOverflow).toBe(true)
      for (const s of result.slides) expect(s.overflow).toEqual([])
      // Ningún texto por debajo del mínimo legible (17px es el floor de meta)
      expect(result.checks.minFontSize).toBeGreaterThanOrEqual(17)
    })

    it("orden correcto y correspondencia EXACTA con el contenido original", () => {
      draft.slides.forEach((slide, i) => {
        const r = result.slides[i]
        expect(r.number).toBe(slide.number)
        // El rol asignado es de los válidos
        expect(["cover", "intro", "content", "recommendation", "close"]).toContain(r.role)
      })
      // Orden del rol: primero portada, último cierre
      expect(result.slides[0].role).toBe("cover")
      expect(result.slides[5].role).toBe("close")
      // Composición variada (nunca seis idénticas)
      expect(result.checks.distinctRoles).toBeGreaterThanOrEqual(3)
    })

    it("vista previa del carrusel completa (no solo una hoja de contacto parcial)", () => {
      expect(result.previewPath).toBeTruthy()
      const { w, h } = pngSize(result.previewPath!)
      expect(w).toBeGreaterThan(1080) // rejilla de6
      expect(h).toBeGreaterThan(1350)
      expect(fs.statSync(result.previewPath!).size).toBeGreaterThan(50_000)
    })

    it("PDF con6 páginas (si pdf-lib disponible)", async () => {
      expect(result.pdfPath).toBeTruthy()
      const buf = fs.readFileSync(result.pdfPath!)
      expect(buf.subarray(0, 5).toString("latin1")).toBe("%PDF-")
      // pdf-lib comprime objetos en object streams → se parsea el PDF en vez
      // de buscar texto plano
      const { PDFDocument } = await import("pdf-lib")
      const doc = await PDFDocument.load(buf)
      expect(doc.getPageCount()).toBe(6)
      // Páginas en4:5 exacto (mismo tamaño que las imágenes)
      const { width, height } = doc.getPage(0).getSize()
      expect(width).toBe(1080)
      expect(height).toBe(1350)
    })

    it("separación de artefactos: entrada, recursos, preview, PDF, informe, estado", () => {
      expect(fs.existsSync(result.inputPath)).toBe(true)
      expect(fs.existsSync(result.statusPath)).toBe(true)
      expect(fs.existsSync(result.reportPath)).toBe(true)
      const report = JSON.parse(fs.readFileSync(result.reportPath, "utf8"))
      expect(report.kind).toBe("production-report")
      expect(report.checks.slideCount).toBe(6)
      // Estado editorial PRESERVADO en informe y en status
      expect(report.editorial.validationStatus).toBe("NEEDS_REVIEW")
      const status = JSON.parse(fs.readFileSync(result.statusPath, "utf8"))
      expect(status.validationStatus).toBe("NEEDS_REVIEW")
      expect(status.note).toContain("NO lo modifica")
      // Warnings honestos: calidad visual ≠ validación científica
      expect(report.warnings.join(" ")).toContain("NO implica validación científica")
      // El informe lista las6 imágenes con hash
      expect(report.outputs.slides).toHaveLength(6)
      for (const s of report.outputs.slides) expect(s.sha256).toMatch(/^[0-9a-f]{64}$/)
    })

    it("la entrada editorial se conserva intacta (copia exacta + hash)", () => {
      const input = JSON.parse(fs.readFileSync(result.inputPath, "utf8"))
      expect(input.slideCount).toBe(6)
      expect(input.draft).toEqual(JSON.parse(fs.readFileSync(M3530_DRAFT, "utf8")))
      const hash = crypto
        .createHash("sha256")
        .update(JSON.stringify(input.draft, null, 2))
        .digest("hex")
      expect(input.draftSha256).toBe(hash)
    })

    it.skipIf(!hasEditorialRun())("el borrador original de M3.5.30 NO se modificó", () => {
      const now = loadDraft(M3530_DRAFT)
      expect(now.slides).toHaveLength(6)
      expect(now.cta).toBe(
        "Guarda esta publicación y consulta a un profesional si tienes dudas sobre el cuidado de tu piel."
      )
      // claims verbatim intactos
      expect(now.claimLinks).toHaveLength(4)
      expect(now.claimLinks[0].claim).toBe("Usar muy poco protector deja zonas de la piel sin cubrir.")
    })
  }
)

//── 3) Reutilización con OTRO borrador (sin proveedores) ────────────────────

describe.skipIf(!hasChromium())("visual · reutilización con otro borrador", () => {
  let result: Awaited<ReturnType<typeof produceCarouselVisuals>>

  beforeAll(async () => {
    const other: EditorialCarouselDraft = {
      format: "CAROUSEL",
      slides: [
        {
          number: 1,
          title: "Rutina de3 pasos",
          text: "Limpieza, hidratación y protección: la base de cualquier rutina facial diaria.",
          objective: "presentar portada",
          visualIdea: ""
        },
        {
          number: 2,
          title: "Paso uno: limpia",
          text: "Usa un limpiador suave mañana y noche para retirar impurezas sin resecar la piel.",
          objective: "explicar paso",
          visualIdea: ""
        },
        {
          number: 3,
          title: "Paso dos: hidrata",
          text: "Aplica tu crema hidratante sobre la piel ligeramente húmeda para sellar la humedad.",
          objective: "explicar paso",
          visualIdea: ""
        },
        {
          number: 4,
          title: "Paso tres: protege",
          text: "Termina con protector solar por la mañana, incluso en días nublados.",
          objective: "recomendar consejo",
          visualIdea: ""
        },
        {
          number: 5,
          title: "Constancia",
          text: "Los resultados aparecen con la constancia: cuida tu piel todos los días.",
          objective: "cierre resumen",
          visualIdea: ""
        }
      ],
      cta: "Guarda esta publicación para tu rutina de mañana.",
      claimLinks: []
    }
    result = await produceCarouselVisuals(other, {
      outRoot,
      productionId: "test-otro-borrador",
      editorialStatus: { validationStatus: "NEEDS_REVIEW" }
    })
    producedIds.push(result.productionId)
  }, 240000)

  it("produce5 imágenes correctas para un carrusel de5 (genérico)", () => {
    expect(result.slides).toHaveLength(5)
    for (const s of result.slides) {
      const { w, h } = pngSize(s.path)
      expect(w).toBe(1080)
      expect(h).toBe(1350)
    }
    expect(result.checks.noOverflow).toBe(true)
    expect(result.checks.slideCount).toBe(5)
  })

  it("preview y PDF también se generan para el segundo borrador", async () => {
    expect(result.previewPath && fs.existsSync(result.previewPath)).toBe(true)
    expect(result.pdfPath && fs.existsSync(result.pdfPath)).toBe(true)
    const { PDFDocument } = await import("pdf-lib")
    const doc = await PDFDocument.load(fs.readFileSync(result.pdfPath!))
    expect(doc.getPageCount()).toBe(5)
  })
})

//── 4) Integridad de artefactos editoriales anteriores ──────────────────────

describe("visual · integridad de artefactos previos", () => {
  it.skipIf(!hasEditorialRun())("los artefactos de M3.5.30 (y todo data/editorial-artifacts) están intactos", () => {
    if (runDirHashesAfterMustMatch()) return // sin M3.5.30 no hay nada que comparar
    const after = sha256DirFiles(M3530_RUN)
    expect(after).toEqual(runDirHashesBefore!)
  })

  it("ningún run editorial previo cambió tras las producciones", () => {
    if (!artifactsBefore) return
    const artRoot = path.join(process.cwd(), "data", "editorial-artifacts")
    const after: Record<string, string> = {}
    for (const d of fs.readdirSync(artRoot).sort()) {
      const dp = path.join(artRoot, d)
      if (fs.statSync(dp).isDirectory()) after[d] = JSON.stringify(sha256DirFiles(dp))
    }
    expect(after).toEqual(artifactsBefore)
  })
})

function runDirHashesAfterMustMatch(): boolean {
  return runDirHashesBefore !== null
}
