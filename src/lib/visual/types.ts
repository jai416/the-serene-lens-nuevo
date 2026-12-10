/**
 * M3.5.31 — Motor de producción visual reutilizable (Growth Engine).
 *
 * Transforma un RESULTADO EDITORIAL existente (borrador de carrusel ya
 * validado por el pipeline) en recursos gráficos para Instagram:
 * una imagen independiente por diapositiva (1080×1350, 4:5), vista previa
 * del carrusel y PDF opcional.
 *
 * LÍMITES (integridad editorial):
 *  - NO reescribe slides ni claims: las plantillas insertan `slide.text`
 *    y `slide.title` verbatim (solo escape HTML).
 *  - NO ejecuta ni debilita validadores editoriales: el estado de revisión
 *    (p. ej. NEEDS_REVIEW) se recibe como dato y se MUESTRA en cada pieza.
 *  - La calidad visual NUNCA implica validación científica (ver warning del
 *    informe de producción).
 *
 * Interfaz principal: `produceCarouselVisuals()` (ver production.ts).
 */

import type { CarouselSlide, ClaimLink } from "@/lib/editorial/content-writer"
import type { BrandIdentity } from "./brand"

/** Rol visual de una diapositiva: cada rol tiene composición propia. */
export type SlideRole = "cover" | "intro" | "content" | "recommendation" | "close"

/** Resultado editorial de entrada (formato de borrador M3.5.25+). */
export interface EditorialCarouselDraft {
  format?: string
  slides: CarouselSlide[]
  cta?: string | null
  claimLinks?: ClaimLink[]
}

/** Estado editorial propagado desde la custodia (evaluation.json/manifest.json). */
export interface EditorialStatus {
  validationStatus?: string
  finalState?: string
  runId?: string
  briefId?: string
  model?: string
  claimStatuses?: Array<{ index?: number; claim?: string; status?: string }>
}

/** Opciones de producción. Todo tiene por defecto razonable. */
export interface ProduceVisualOptions {
  /** Raíz de salida (default: <cwd>/data/visual-artifacts). */
  outRoot?: string
  /** Id único de producción (default: timestamp + aleatorio). Nunca sobrescribe. */
  productionId?: string
  /** Etiqueta de plataforma para el pie (default "INSTAGRAM"). */
  platform?: string
  /** Generar carousel.pdf (default true). */
  withPdf?: boolean
  /** Generar vista previa (default true). */
  withPreview?: boolean
  /** Estado editorial a mostrar e informar (default: sin verificar). */
  editorialStatus?: EditorialStatus
  /**
   * Identidad de marca (M3.5.32): nombre, logo SVG opcional, paleta,
   * tipografías y motivo gráfico — independiente del contenido editorial.
   * Sin `brand` se conservan los defaults históricos (The Serene Lens).
   */
  brand?: BrandIdentity
  /**
   * M3.5.33: mostrar el chip de estado en las piezas. Por defecto FALSE —
   * la etiqueta REVIEW PENDING NO aparece en PNG/PDF finales; el estado
   * editorial vive en metadatos (PDF subject) y reportes internos
   * (editorial-status.json, production-report.json). Solo para QA interna.
   */
  showStatus?: boolean
}

/** Chip de estado visible en cada pieza (siempre honesto sobre revisión). */
export interface StatusChip {
  kind: "amber" | "sage" | "gray"
  label: string
  token: string
}

/**
 * Resultado del control de integridad editorial (M3.5.33/M3.5.34).
 * Tres niveles diferenciados (M3.5.34 reality check):
 *  - `promised`: DECLARADO en metadata (el título promete N elementos).
 *  - `present`: PRESENTE en el contenido (mencionado de cualquier forma).
 *  - `developed`: DESARROLLADO individualmente (diapositiva propia con el
 *    ordinal en el título, un solo elemento por título).
 *  - `summaryOnly`: presente SOLO en resúmenes/listas (sin desarrollo
 *    individual) — nunca cuenta como cumplimiento.
 *  - `missing`: ausente por completo del contenido.
 * `status`: COMPLETE solo con los N individuales; NEEDS_REVIEW si algún
 * elemento no puede verificarse individualmente (no se inventa una
 * validación); NOT_APPLICABLE si no hay promesa. `ok` = status ≠ NEEDS_REVIEW.
 */
export interface ElementPromiseResult {
  promised: number | null
  /** Sustantivo detectado en la promesa ("errores"), tal como aparece. */
  noun: string | null
  /** Elementos mencionados en el contenido (cualquier forma). */
  present: number[]
  /** Ordinales individualmente desarrollados (orden ascendente). */
  developed: number[]
  /** Presentes solo en resúmenes/listas, sin diapositiva propia. */
  summaryOnly: number[]
  /** Ausentes por completo = [1..promised] − present. */
  missing: number[]
  status: "COMPLETE" | "NEEDS_REVIEW" | "NOT_APPLICABLE"
  ok: boolean
}

/** Imagen renderizada de una diapositiva. */
export interface RenderedSlideFile {
  /** Número de diapositiva (1-based, del borrador). */
  number: number
  role: SlideRole
  /** Ruta absoluta del PNG. */
  path: string
  file: string
  bytes: number
  sha256: string
  width: number
  height: number
  /** Tamaño de fuente mínimo aplicado tras auto-ajuste (px). */
  minFontSize: number
  /** Desbordes detectados (vacío = sin desbordes). */
  overflow: string[]
}

/** Resultado completo de la producción. */
export interface VisualProductionResult {
  productionId: string
  dir: string
  slides: RenderedSlideFile[]
  previewPath: string | null
  pdfPath: string | null
  inputPath: string
  statusPath: string
  reportPath: string
  editorialStatus: EditorialStatus
  checks: {
    slideCount: number
    exactResolution: boolean
    aspectRatio: "4:5"
    noOverflow: boolean
    minFontSize: number
    distinctRoles: number
    textVerbatim: true
  }
  warnings: string[]
}
