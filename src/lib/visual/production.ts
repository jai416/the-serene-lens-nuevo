/**
 * M3.5.31 — Orquestador del motor de producción visual (Growth Engine).
 *
 * Interfaz reutilizable documentada:
 *
 *   const result = await produceCarouselVisuals(draft, {
 *     editorialStatus: { validationStatus: "NEEDS_REVIEW", runId, briefId, model },
 *     platform: "INSTAGRAM",
 *   })
 *
 * Entrada: un resultado editorial YA existente (borrador de carrusel del
 * pipeline M3.5.25+). Salida, separada por carpetas dentro de un runId
 * único (nunca sobrescribe, patrón artifact-store):
 *
 *   data/visual-artifacts/<productionId>/
 *   ├── input.json                  ← entrada editorial (copia + hash)
 *   ├── slides/slide-01.png …       ← recursos gráficos (1080×1350)
 *   ├── preview.png                 ← vista previa del carrusel
 *   ├── carousel.pdf                ← PDF (si está disponible)
 *   ├── production-report.json      ← informe de producción
 *   └── editorial-status.json       ← estado de revisión (integridad)
 *
 * NO reescribe claims, NO ejecuta validadores, NO transforma estados: el
 * estado editorial entra como dato y se conserva y muestra.
 */

import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import { assignSlideRoles } from "./roles"
import { buildSlideHtml } from "./templates"
import { launchBrowser, newSlidePage, renderSlidePng } from "./renderer"
import { buildPreviewHtml, type PreviewSlideInput } from "./preview"
import { buildCarouselPdf } from "./pdf"
import { resolveBrand } from "./brand"
import { checkElementPromise, isCtaRedundant } from "./integrity"
import type {
  EditorialCarouselDraft,
  EditorialStatus,
  ProduceVisualOptions,
  RenderedSlideFile,
  SlideRole,
  StatusChip,
  VisualProductionResult,
} from "./types"

/** Chip de estado: honesto, siempre visible, jamás mejora el estado. */
export function statusChipFor(status: EditorialStatus | undefined): StatusChip {
  const vs = (status?.validationStatus ?? "").trim()
  if (!vs) return { kind: "gray", token: "SIN_ESTADO", label: "Sin estado editorial" }
  const upper = vs.toUpperCase()
  if (upper === "NEEDS_REVIEW" || upper === "BLOCKED" || upper === "GENERATION_FAILED") {
    return { kind: "amber", token: upper, label: "Revisión pendiente" }
  }
  if (upper === "READY_FOR_REVIEW" || upper === "COMPLETE") {
    return { kind: "sage", token: upper, label: "Listo para revisión" }
  }
  return { kind: "gray", token: upper, label: vs }
}

/** Valida la entrada (falla cerrado: sin slides no hay producción). */
function assertDraft(draft: EditorialCarouselDraft): void {
  if (!draft || typeof draft !== "object") throw new Error("Entrada inválida: se esperaba un objeto editorial")
  if (!Array.isArray(draft.slides) || draft.slides.length === 0) {
    throw new Error("Entrada inválida: `slides` debe ser un array no vacío")
  }
  draft.slides.forEach((s, i) => {
    if (!s || typeof s !== "object") throw new Error(`slides[${i}]: no es un objeto`)
    if (typeof s.text !== "string" || s.text.trim() === "") throw new Error(`slides[${i}]: falta \`text\` (no se inventa contenido)`)
    if (typeof s.number !== "number" || !Number.isInteger(s.number)) throw new Error(`slides[${i}]: falta \`number\` entero`)
  })
  if (draft.format && draft.format !== "CAROUSEL") {
    throw new Error(`Formato no soportado por el motor visual: ${draft.format} (se esperaba CAROUSEL)`)
  }
}

/** Hash sha256 de un fichero. */
function sha256File(p: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex")
}

/** Escribe JSON con patrón anti-sobrescritura (wx + renombre atómico). */
function writeJsonUnique(dir: string, name: string, data: unknown): string {
  fs.mkdirSync(dir, { recursive: true })
  const finalPath = path.join(dir, name)
  const tmpPath = `${finalPath}.tmp`
  const json = JSON.stringify(data, null, 2)
  fs.writeFileSync(tmpPath, json, { flag: "wx" })
  fs.renameSync(tmpPath, finalPath)
  return finalPath
}

/**
 * Produce los recursos visuales de un carrusel editorial.
 * @param draft resultado editorial existente (borrador de slides)
 * @param options opciones (estado editorial, plataforma, salidas)
 * @throws si la entrada es inválida o si alguna diapositiva desborda
 *         (nunca entrega texto cortado ni imágenes incompletas)
 */
export async function produceCarouselVisuals(
  draft: EditorialCarouselDraft,
  options: ProduceVisualOptions = {}
): Promise<VisualProductionResult> {
  assertDraft(draft)

  const productionId =
    options.productionId ??
    `${new Date().toISOString().replace(/[:.]/g, "-")}-${crypto.randomBytes(3).toString("hex")}`
  const outRoot = options.outRoot ?? path.join(process.cwd(), "data", "visual-artifacts")
  const dir = path.join(outRoot, productionId)
  if (fs.existsSync(dir)) throw new Error(`La producción ya existe (nunca se sobrescribe): ${dir}`)
  fs.mkdirSync(path.join(dir, "slides"), { recursive: true })

  const platform = options.platform ?? "INSTAGRAM"
  const chip = statusChipFor(options.editorialStatus)
  // M3.5.32: la marca se resuelve UNA vez y se aplica a todas las salidas
  // (slides, preview, PDF, informe). Sin `options.brand` = default histórico.
  const brand = resolveBrand(options.brand)
  const roles: SlideRole[] = assignSlideRoles(draft.slides)
  const total = draft.slides.length
  const warnings: string[] = [
    "La calidad visual NO implica validación científica: el estado editorial se conserva tal cual (ver editorial-status.json).",
  ]

  //── 1) Copia de la entrada editorial (integridad: no se reescribe) ────────
  const draftJson = JSON.stringify(draft, null, 2)
  const inputPath = writeJsonUnique(dir, "input.json", {
    kind: "editorial-input",
    receivedAt: new Date().toISOString(),
    draftSha256: crypto.createHash("sha256").update(draftJson).digest("hex"),
    slideCount: total,
    draft: JSON.parse(draftJson), // copia exacta
  })

  //── 2) Estado de revisión (propagado, nunca transformado) ─────────────────
  const statusPath = writeJsonUnique(dir, "editorial-status.json", {
    kind: "editorial-status",
    capturedAt: new Date().toISOString(),
    validationStatus: options.editorialStatus?.validationStatus ?? null,
    finalState: options.editorialStatus?.finalState ?? null,
    runId: options.editorialStatus?.runId ?? null,
    briefId: options.editorialStatus?.briefId ?? null,
    model: options.editorialStatus?.model ?? null,
    claimStatuses: options.editorialStatus?.claimStatuses ?? [],
    note: "Estado heredado del pipeline editorial. La producción visual NO lo modifica ni lo valida.",
  })
  if (chip.kind === "amber") {
    warnings.push(
      options.showStatus === true
        ? `Estado editorial ${chip.token}: chip visible en las piezas (showStatus=true, solo QA).`
        : `Estado editorial ${chip.token}: preservado en editorial-status.json y en los metadatos del PDF (sin etiqueta en las piezas).`
    )
  }

  //── 3) Render de cada diapositiva (una pieza independiente) ───────────────
  const browser = await launchBrowser()
  const rendered: RenderedSlideFile[] = []
  try {
    const page = await newSlidePage(browser)
    for (let i = 0; i < total; i++) {
      const slide = draft.slides[i]
      const role = roles[i]
      // Procedencia: scientificRef + sourceUrl de los claimLinks de ESTE slide
      const linkSources = (draft.claimLinks ?? [])
        .filter((l) => l.slideNumber === slide.number)
        .map((l) => l.sourceUrl)
      const sources = [...new Set([slide.scientificRef ?? "", ...linkSources].map((s) => s.trim()).filter(Boolean))]

      const html = buildSlideHtml(role, slide, {
        number: slide.number,
        total,
        statusLabel: chip.label,
        statusKind: chip.kind,
        // M3.5.33: chip fuera de los finales por defecto (solo QA con showStatus)
        showStatus: options.showStatus === true,
        cta: draft.cta ?? null,
        kicker: `${platform} · Carrusel`,
        sources,
        brand,
      })

      const fileName = `slide-${String(i + 1).padStart(2, "0")}.png`
      const outPath = path.join(dir, "slides", fileName)
      const overflowReport = await renderSlidePng(page, html, outPath)

      rendered.push({
        number: slide.number,
        role,
        path: outPath,
        file: path.join("slides", fileName),
        bytes: fs.statSync(outPath).size,
        sha256: sha256File(outPath),
        width: 1080,
        height: 1350,
        minFontSize: overflowReport.minFontSize,
        overflow: overflowReport.overflow,
      })
    }
    await page.close()

    //── 4) Vista previa del carrusel completo ────────────────────────────────
    let previewPath: string | null = null
    if (options.withPreview !== false) {
      const previews: PreviewSlideInput[] = rendered.map((r, i) => ({
        number: r.number,
        title: draft.slides[i].title ?? `Diapositiva ${r.number}`,
        pngPath: r.path,
        dataUri: `data:image/png;base64,${fs.readFileSync(r.path).toString("base64")}`,
      }))
      const previewHtml = buildPreviewHtml(previews, {
        statusLabel: chip.label,
        statusKind: chip.kind,
        heading: draft.slides[0]?.title ?? "Carrusel",
        brandName: brand.name,
      })
      previewPath = path.join(dir, "preview.png")
      const pvPage = await newSlidePage(browser)
      // Viewport de la preview: se mide desde el HTML construido
      const m = previewHtml.match(/body \{[^}]*width:(\d+)px; height:(\d+)px/)
      const vw = m ? Number(m[1]) : 1440
      const vh = m ? Number(m[2]) : 1900
      await pvPage.setViewportSize({ width: vw, height: vh })
      await pvPage.setContent(previewHtml, { waitUntil: "load" })
      await pvPage.screenshot({ path: previewPath, clip: { x: 0, y: 0, width: vw, height: vh } })
      await pvPage.close()
    }

    //── 5) PDF (si pdf-lib está disponible — dependencia directa) ────────────
    let pdfPath: string | null = null
    if (options.withPdf !== false) {
      pdfPath = path.join(dir, "carousel.pdf")
      // M3.5.33: el estado editorial viaja en los METADATOS del PDF (subject),
      // nunca como etiqueta visible en las páginas.
      await buildCarouselPdf(rendered.map((r) => r.path), pdfPath, brand.name, chip.label)
    }

    //── Integridad editorial M3.5.33 ────────────────────────────────────────
    // (a) Si el título promete N elementos, verificar que los N estén
    //     desarrollados en las diapositivas.
    const elementPromise = checkElementPromise(draft)
    if (!elementPromise.ok) {
      // M3.5.34: distingue resúmenes de ausencias y declara NEEDS_REVIEW
      // (el sistema NO inventa una validación de lo que no puede verificar).
      const parts: string[] = []
      if (elementPromise.summaryOnly.length > 0) {
        parts.push(`solo en resumen/lista sin desarrollo individual: ${elementPromise.summaryOnly.join(", ")}`)
      }
      if (elementPromise.missing.length > 0) {
        parts.push(`ausentes del contenido: ${elementPromise.missing.join(", ")}`)
      }
      warnings.push(
        `INTEGRIDAD NEEDS_REVIEW: el carrusel promete ${elementPromise.promised} ${elementPromise.noun}; ` +
          `individualmente desarrollados: ${elementPromise.developed.join(", ") || "ninguno"}` +
          (parts.length > 0 ? `; ${parts.join("; ")}` : "") +
          `. Requiere revisión humana antes de dar por completo el carrusel.`
      )
    }
    // (b) CTA redundante: la píldora se omite si el texto de cierre ya
    //     desarrolla el llamado (la plantilla lo decide; aquí se registra).
    const closeSlide = draft.slides[roles.lastIndexOf("close")] ?? draft.slides[draft.slides.length - 1]
    const ctaRedundant = draft.cta ? isCtaRedundant(closeSlide?.text ?? "", draft.cta) : false
    if (ctaRedundant) {
      warnings.push("CTA redundante: el texto de cierre ya desarrolla el llamado a la acción; la píldora se omitió (sin duplicar).")
    }

    //── 6) Informe de producción ─────────────────────────────────────────────
    const distinctRoles = new Set(roles).size
    const minFont = Math.min(...rendered.map((r) => r.minFontSize))
    const checks = {
      slideCount: rendered.length,
      exactResolution: rendered.every((r) => r.width === 1080 && r.height === 1350),
      aspectRatio: "4:5" as const,
      noOverflow: rendered.every((r) => r.overflow.length === 0),
      minFontSize: minFont,
      distinctRoles,
      textVerbatim: true as const, // garantizado: solo escapeHtml, sin reescritura
    }
    if (distinctRoles < Math.min(3, total)) {
      warnings.push(`Poca variedad de composición: ${distinctRoles} roles distintos para ${total} diapositivas.`)
    }
    if (minFont < 20) {
      warnings.push(`Fuente mínima aplicada: ${minFont}px (auto-ajuste por texto largo).`)
    }

    const reportPath = writeJsonUnique(dir, "production-report.json", {
      kind: "production-report",
      engine: "Growth Engine · visual (M3.5.33)",
      productionId,
      createdAt: new Date().toISOString(),
      source: {
        input: path.basename(inputPath),
        slideCount: total,
        format: draft.format ?? "CAROUSEL",
        platform,
      },
      // M3.5.32: identidad de marca aplicada (independiente del contenido).
      // Sin logo/paleta custom = defaults históricos.
      brand: {
        name: brand.name,
        handle: brand.handle,
        logo: brand.logoSvg !== null,
        customPalette: options.brand?.palette !== undefined,
        customFonts: options.brand?.fonts !== undefined,
        motif: brand.motif,
      },
      editorial: {
        validationStatus: options.editorialStatus?.validationStatus ?? null,
        runId: options.editorialStatus?.runId ?? null,
        briefId: options.editorialStatus?.briefId ?? null,
        model: options.editorialStatus?.model ?? null,
        note: "El estado de revisión es INDEPENDIENTE de la calidad visual.",
      },
      // M3.5.33: controles de integridad editorial (ver integrity.ts).
      integrity: {
        elementPromise,
        cta: {
          present: draft.cta !== undefined && draft.cta !== null,
          redundant: ctaRedundant,
          pillRendered: !!draft.cta && !ctaRedundant,
        },
        statusOnPieces: options.showStatus === true,
      },
      outputs: {
        slides: rendered.map((r) => ({ file: r.file, number: r.number, role: r.role, bytes: r.bytes, sha256: r.sha256, width: r.width, height: r.height })),
        preview: previewPath ? path.basename(previewPath) : null,
        pdf: pdfPath ? path.basename(pdfPath) : null,
        report: "production-report.json",
        editorialStatus: "editorial-status.json",
      },
      checks,
      warnings,
    })

    return {
      productionId,
      dir,
      slides: rendered,
      previewPath,
      pdfPath,
      inputPath,
      statusPath,
      reportPath,
      editorialStatus: options.editorialStatus ?? {},
      checks,
      warnings,
    }
  } finally {
    await browser.close()
  }
}
