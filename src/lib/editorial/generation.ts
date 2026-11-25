/**
 * M3.4 (E5) — Content Generation Pipeline: Evidence Research → Content
 * Writer (1 llamada Groq) → Platform Adapter (shape por formato) →
 * Content Validator → estado editorial.
 *
 * Puro en sus gates; UNA sola llamada LLM (cliente Groq existente) solo
 * cuando el brief lo permite. NUNCA publica: no existe ningún campo de
 * publicación ni permiso en el resultado.
 */

import type { BriefSource, ContentBriefResult, BriefStatus } from "./brief"
import { callContentWriter, buildWriterMessages, type DraftPayload } from "./content-writer"
import { validateContent, extractDraftText, type ValidationIssue, type EditorialState, type ValidationResult } from "./content-validator"
import type { ClaimStatus } from "./claim-audit"
import { preflight } from "./token-budget"
import type { CoverageReport } from "./evidence-selector"
import type { Platform, Format } from "./scoring"

export interface GenerationInput {
  brief: ContentBriefResult
  sources: BriefSource[]
}

export interface ContentDraftResult {
  briefId: string
  platform: Platform
  format: Format
  language: "es"
  /** Texto principal listo para revisión (cuerpo de la pieza). */
  text: string
  /** Estructura completa por formato (escenas/diapositivas/secciones). */
  payload: DraftPayload | null
  sourcesUsed: ContentBriefResult["scientificPlan"]["sourcesUsed"]
  claimLinks: Array<{ claim: string; sourceUrl: string }>
  warnings: string[]
  validation: {
    issues: ValidationIssue[]
    /** M3.5.5: estado estructural por claim (aditivo). */
    claimStatuses?: ClaimStatus[]
    /** M3.5.5: limitaciones del sistema de evidencia. */
    evidenceLimitations?: string[]
    /** M3.5.7: cobertura estructural claim→evidencia (aditivo). */
    evidenceCoverage?: CoverageReport
  }
  status: EditorialState
}

function emptyResult(
  brief: ContentBriefResult,
  issues: ValidationIssue[],
  status: EditorialState
): ContentDraftResult {
  return {
    briefId: brief.id,
    platform: brief.contentPlan.platform,
    format: brief.contentPlan.format,
    language: "es",
    text: "",
    payload: null,
    sourcesUsed: brief.scientificPlan.sourcesUsed,
    claimLinks: [],
    warnings: [...brief.humanReview.warnings, ...issues.map((i) => `${i.code}: ${i.detail}`)],
    validation: { issues },
    status,
  }
}

/**
 * Pipeline secuencial de E5.
 * - Brief BLOCKED o sin fuentes → BLOCKED sin llamar al modelo.
 * - Error/JSON inválido del modelo → BLOCKED con MODEL_ERROR.
 * - El validador determinista decide el estado final.
 */
export async function generateContentDraft(input: GenerationInput): Promise<ContentDraftResult> {
  const { brief, sources } = input

  //── Gate1: brief bloqueado → sin modelo, sin producción ──
  if (brief.status === "BLOCKED") {
    return emptyResult(
      brief,
      [{ code: "BRIEF_BLOCKED", severity: "BLOCKED", detail: "Brief BLOCKED: no se genera contenido." }],
      "BLOCKED"
    )
  }

  //── Gate2: sin respaldo científico → sin modelo ──
  if (brief.scientificPlan.claims.length === 0 || sources.length === 0) {
    return emptyResult(
      brief,
      [{ code: "NO_SOURCES", severity: "BLOCKED", detail: "Sin fuentes con respaldo: no se redacta contenido científico." }],
      "BLOCKED"
    )
  }

  //── Evidence-First Stage C + Preflight M3.5.7 (antes de cualquier Groq) ──
  const messages = buildWriterMessages(brief, sources)
  const pf = preflight({ system: messages.system, packet: messages.packet })
  const preIssues: ValidationIssue[] = []
  if (pf.state !== "READY") {
    preIssues.push({
      code: pf.state === "BLOCKED" ? "PREFLIGHT_BLOCKED" : "PREFLIGHT_NEEDS_REVIEW",
      severity: pf.state === "BLOCKED" ? "BLOCKED" : "NEEDS_REVIEW",
      detail: pf.reasons.join(" "),
    })
  }
  const uncovered = messages.coverage.perClaim.filter((c) => !c.supported)
  if (uncovered.length > 0) {
    preIssues.push({
      code: "EVIDENCE_COVERAGE_INCOMPLETE",
      severity: "NEEDS_REVIEW",
      detail: `${uncovered.length} claim(s) del brief SIN evidencia seleccionada (#${uncovered.map((c) => c.claimIndex).join(", #")}): no se genera contenido hasta revisar.`,
    })
  }
  if (preIssues.length > 0) {
    const status: EditorialState = preIssues.some((i) => i.severity === "BLOCKED") ? "BLOCKED" : "NEEDS_REVIEW"
    return {
      briefId: brief.id,
      platform: brief.contentPlan.platform,
      format: brief.contentPlan.format,
      language: "es",
      text: "",
      payload: null,
      sourcesUsed: brief.scientificPlan.sourcesUsed,
      claimLinks: [],
      warnings: [...brief.humanReview.warnings, ...preIssues.map((i) => `${i.code}: ${i.detail}`)],
      validation: { issues: preIssues, evidenceCoverage: messages.coverage },
      status,
    }
  }

  //── Evidence Research + Content Writer (1 llamada LLM con reintentos) ──
  let payload: DraftPayload | null = null
  let modelError: string | undefined
  try {
    payload = await callContentWriter(brief, sources)
  } catch (e) {
    modelError = e instanceof Error ? e.message : String(e)
  }

  //── Platform Adapter + Content Validator (determinista) ──
  // M3.5.10: una excepción del validador NO debe destruir el resultado
  // (incidente M3.5.9). Se reporta como issue estructurado BLOCKED
  // conservando payload/texto disponibles; sin catch-all que convierta el
  // fallo en éxito.
  let validation: ValidationResult
  try {
    validation = validateContent({ brief, draft: payload, sources, modelError })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    validation = {
      issues: [
        {
          code: "VALIDATION_FAILED",
          severity: "BLOCKED",
          detail: `Content Validator lanzó una excepción: ${msg}. El contenido se conserva en el resultado para diagnóstico.`,
          field: "validateContent",
          reason: msg,
        },
      ],
      status: "BLOCKED",
      passed: false,
    }
  }
  // Separación explícita de etapa ante fallo del modelo: parse vs generación
  // (MODEL_ERROR sigue siendo issues[0] — contrato existente intacto).
  if (modelError) {
    const isParse = /json|parse/i.test(modelError)
    validation.issues.push({
      code: isParse ? "PARSE_FAILED" : "GENERATION_FAILED",
      severity: "BLOCKED",
      detail: `${isParse ? "Parsing" : "Generación"} falló: ${modelError}`,
      reason: modelError,
      field: isParse ? "parse" : "generate",
    })
  }

  const warnings = [
    ...new Set([
      ...brief.humanReview.warnings,
      ...validation.issues.filter((i) => i.severity !== "BLOCKED").map((i) => `${i.code}: ${i.detail}`),
    ]),
  ]

  return {
    briefId: brief.id,
    platform: brief.contentPlan.platform,
    format: brief.contentPlan.format,
    language: "es",
    text: extractDraftText(payload),
    payload,
    sourcesUsed: brief.scientificPlan.sourcesUsed,
    claimLinks: payload?.claimLinks || [],
    warnings,
    validation: {
      issues: validation.issues,
      claimStatuses: validation.claimStatuses,
      evidenceLimitations: validation.evidenceLimitations,
      evidenceCoverage: messages.coverage,
    },
    status: validation.status,
  }
}

/** Tipo de estado re-exportado para consumidores (sin dependencias nuevas). */
export type { BriefStatus }
