/**
 * M3.5.31 — Motor de producción visual reutilizable (Growth Engine).
 *
 * Interfaz pública:
 *
 *   import { produceCarouselVisuals } from "@/lib/visual"
 *
 *   const result = await produceCarouselVisuals(draft, {
 *     editorialStatus: { validationStatus, runId, briefId, model },
 *   })
 *
 * Ver README de la fase o `production.ts` para el contrato completo.
 */

export { produceCarouselVisuals, statusChipFor } from "./production"
export { assignSlideRole, assignSlideRoles } from "./roles"
export { buildSlideHtml, escapeHtml } from "./templates"
export { buildPreviewHtml } from "./preview"
export { THEME } from "./theme"
export { resolveBrand, assertValidLogoSvg, DEFAULT_BRAND } from "./brand"
export { checkElementPromise, isCtaRedundant } from "./integrity"
export type {
  BrandIdentity,
  BrandFonts,
  BrandMotif,
  BrandPalette,
  ResolvedBrand,
} from "./brand"
export type {
  EditorialCarouselDraft,
  EditorialStatus,
  ElementPromiseResult,
  ProduceVisualOptions,
  RenderedSlideFile,
  SlideRole,
  StatusChip,
  VisualProductionResult,
} from "./types"
