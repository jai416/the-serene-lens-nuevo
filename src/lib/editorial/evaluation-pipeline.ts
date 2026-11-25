/**
 * M3.5.10 — Pipeline de evaluación con persistencia ANTES de validación.
 *
 * Orden obligatorio (spec FASE 3/8 + M3.5.11):
 *   1 generate → 2 persistRaw (BRUTO) → 3 parse → 4 schemaCheck → 5 audit
 *   → 6 validate → 7 persistResult
 *
 * Propiedades:
 *  - Si persistRaw falla → PERSISTENCE_FAILED y STOP (nunca continúa).
 *  - Si parse falla → PARSE_FAILED: el bruto queda recuperable.
 *  - Si audit falla → AUDIT_FAILED: el bruto queda recuperable.
 *  - Si validate lanza → VALIDATION_FAILED: el bruto queda recuperable.
 *  - Sin catch-all que convierta errores en éxito: cada etapa fallida
 *    conserva su código, el resultado disponible y el estado final.
 *  - Sin reintentos: `generate` se invoca UNA sola vez (los reintentos
 *    están prohibidos en la fase de generación controlada).
 */

import type { PersistedArtifact } from "./artifact-store"

export type FailureCode =
  | "GENERATION_FAILED"
  | "PARSE_FAILED"
  | "SCHEMA_FAILED"
  | "PERSISTENCE_FAILED"
  | "AUDIT_FAILED"
  | "VALIDATION_FAILED"

export type FinalState = FailureCode | "COMPLETE" | "NEEDS_REVIEW" | "BLOCKED" | "READY_FOR_REVIEW"

export type PipelineStage =
  | "GENERATION"
  | "RAW_PERSISTED"
  | "PARSED"
  | "AUDITED"
  | "VALIDATED"
  | "COMPLETE"
  | "STOPPED"

/** Respuesta HTTP cruda capturada del proveedor (antes de cualquier parse). */
export interface RawHttpResponse {
  httpStatus: number
  bodyText: string
  model?: string
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null
  latencyMs: number
  /** Contador real de peticiones HTTP (siempre1 en generación controlada). */
  httpCalls: number
}

export interface EvaluationDeps<TDraft, TAudit, TValidation> {
  /** UNA sola generación (sin retries). Si el estado de entrega es incierto,
   *  debe lanzar un error con `uncertainDelivery: true`. */
  generate(): Promise<RawHttpResponse>
  /** Persiste el artefacto BRUTO. Si lanza → PERSISTENCE_FAILED y STOP. */
  persistRaw(raw: RawHttpResponse): PersistedArtifact
  parse(raw: RawHttpResponse): TDraft
  /** M3.5.11: contrato estructural de la respuesta (Fase B). Devuelve issues
   *  vacíos si cumple; no vacíos → SCHEMA_FAILED y STOP (draft conservado). */
  schemaCheck?(draft: TDraft): unknown[]
  audit(draft: TDraft): TAudit
  validate(draft: TDraft): TValidation
  persistResult(result: { draft: TDraft; audit: TAudit; validation: TValidation; raw: RawHttpResponse; rawPath: string }): PersistedArtifact
}

export interface PipelineResult<TDraft, TAudit, TValidation> {
  finalState: FinalState
  failure?: FailureCode
  stage: PipelineStage
  error?: { stage: PipelineStage; message: string }
  /** true si no se pudo confirmar que la petición llegó al proveedor: NO reenviar. */
  uncertainDelivery?: boolean
  raw?: RawHttpResponse
  rawPath?: string
  draft?: TDraft
  /** Issues del contrato estructural cuando el fallo es SCHEMA_FAILED. */
  schemaIssues?: unknown[]
  audit?: TAudit
  validation?: TValidation
  resultPath?: string
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export async function runEvaluationPipeline<TDraft, TAudit, TValidation>(
  deps: EvaluationDeps<TDraft, TAudit, TValidation>
): Promise<PipelineResult<TDraft, TAudit, TValidation>> {
  //── 1) GENERACIÓN (un solo intento; sin retry) ──
  let raw: RawHttpResponse
  try {
    raw = await deps.generate()
  } catch (e) {
    return {
      finalState: "GENERATION_FAILED",
      failure: "GENERATION_FAILED",
      stage: "GENERATION",
      error: { stage: "GENERATION", message: errMsg(e) },
      uncertainDelivery: (e as { uncertainDelivery?: boolean })?.uncertainDelivery === true,
    }
  }

  //── 2) PERSISTENCIA DEL BRUTO (obligatoria; si falla → STOP) ──
  let rawPath: string
  try {
    rawPath = deps.persistRaw(raw).path
  } catch (e) {
    return {
      finalState: "PERSISTENCE_FAILED",
      failure: "PERSISTENCE_FAILED",
      stage: "STOPPED",
      raw,
      error: { stage: "RAW_PERSISTED", message: `No se pudo persistir el artefacto bruto: ${errMsg(e)}` },
    }
  }

  //── 3) PARSE (si falla, el bruto sigue recuperable) ──
  let draft: TDraft
  try {
    draft = deps.parse(raw)
  } catch (e) {
    return {
      finalState: "PARSE_FAILED",
      failure: "PARSE_FAILED",
      stage: "STOPPED",
      raw,
      rawPath,
      error: { stage: "PARSED", message: errMsg(e) },
    }
  }

  //── 4) CONTRATO ESTRUCTURAL (M3.5.11 Fase B; si falla → STOP) ──
  let schemaIssues: unknown[] = []
  if (deps.schemaCheck) {
    try {
      schemaIssues = deps.schemaCheck(draft) ?? []
    } catch (e) {
      schemaIssues = [{ reason: errMsg(e) }]
    }
    if (schemaIssues.length > 0) {
      return {
        finalState: "SCHEMA_FAILED",
        failure: "SCHEMA_FAILED",
        stage: "STOPPED",
        raw,
        rawPath,
        draft,
        schemaIssues,
        error: { stage: "PARSED", message: `Contrato estructural violado: ${JSON.stringify(schemaIssues)}` },
      }
    }
  }

  //── 5) EVIDENCE AUDIT (si falla, bruto + draft siguen recuperables) ──
  let audit: TAudit
  try {
    audit = deps.audit(draft)
  } catch (e) {
    return {
      finalState: "AUDIT_FAILED",
      failure: "AUDIT_FAILED",
      stage: "STOPPED",
      raw,
      rawPath,
      draft,
      error: { stage: "AUDITED", message: errMsg(e) },
    }
  }

  //── 6) CONTENT VALIDATOR (si lanza, bruto + draft + audit conservados) ──
  let validation: TValidation
  try {
    validation = deps.validate(draft)
  } catch (e) {
    return {
      finalState: "VALIDATION_FAILED",
      failure: "VALIDATION_FAILED",
      stage: "STOPPED",
      raw,
      rawPath,
      draft,
      audit,
      error: { stage: "VALIDATED", message: errMsg(e) },
    }
  }

  //── 7) PERSISTENCIA DEL RESULTADO (independiente del artefacto bruto) ──
  let resultPath: string
  try {
    resultPath = deps.persistResult({ draft, audit, validation, raw, rawPath }).path
  } catch (e) {
    return {
      finalState: "PERSISTENCE_FAILED",
      failure: "PERSISTENCE_FAILED",
      stage: "STOPPED",
      raw,
      rawPath,
      draft,
      audit,
      validation,
      error: { stage: "VALIDATED", message: `No se pudo persistir el resultado de validación: ${errMsg(e)}` },
    }
  }

  //── Estado final: el estado editorial del validador, o COMPLETE ──
  const vStatus = (validation as { status?: unknown } | undefined)?.status
  const finalState: FinalState =
    vStatus === "NEEDS_REVIEW" || vStatus === "BLOCKED" || vStatus === "READY_FOR_REVIEW" ? vStatus : "COMPLETE"

  return { finalState, stage: "COMPLETE", raw, rawPath, draft, audit, validation, resultPath }
}
