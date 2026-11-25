/**
 * M3.5.16 — Entry CANNONICAL de ejecución editorial con custodia M3.5.15.
 *
 * Este es el flujo que usarán las futuras ejecuciones autorizadas (y las
 * pruebas offline): integra el Evidence-First pipeline con la custodia
 * persistente SIN crear un segundo sistema de almacenamiento y SIN alterar
 * el orden científico ni los resultados de los validators:
 *
 *   buildWriterMessages → beginCustodyRun → artifact "input" (prompt/packet)
 *   → Generate (INYECTADA por el llamador — esta librería JAMÁS llama a un
 *     proveedor por su cuenta) → Persist Raw → Parse → SchemaCheck →
 *     Claim Audit → Content Validation → Persist Evaluation → finalize
 *
 * Contratos:
 *  - Un runId único por ejecución; nada existente se sobrescribe.
 *  - Si la escritura del raw falla → la ejecución se DETIENE
 *    (PERSISTENCE_FAILED) con cero reintentos de generación.
 *  - Si la evaluación no puede persistirse → el raw permanece recuperable y
 *    el run queda PARTIAL/FAILED (jamás un COMPLETE falso).
 *  - Si el manifest no puede finalizarse → `finalizeError` explícito en el
 *    resultado; nunca se afirma custodia verificable.
 *  - La metadata de proveedor SOLO se registra si existe en la respuesta.
 */

import crypto from "node:crypto"
import type { BriefSource, ContentBriefResult } from "./brief"
import { buildWriterMessages } from "./content-writer"
import { preflight } from "./token-budget"
import { checkClaimLinkContract } from "./claim-link-contract"
import { buildEvidenceRegistry } from "./evidence-registry"
import { auditClaims, type ClaimAuditResult } from "./claim-audit"
import { validateContent, type ValidationResult } from "./content-validator"
import {
  runEvaluationPipeline,
  type PipelineResult,
  type RawHttpResponse,
} from "./evaluation-pipeline"
import {
  beginCustodyRun,
  custodyWrite,
  recordCustodyStage,
  finalizeCustodyRun,
  verifyCustodyRun,
  STORAGE_LIMITS,
  PIPELINE_VERSION,
  type CustodySession,
  type CustodyManifest,
  type CustodyVerification,
} from "./artifact-custody"

export interface EditorialRunParams {
  brief: ContentBriefResult
  sources: BriefSource[]
  /**
   * INYECTADA por el llamador: en tests/evaluaciones offline es una fixture;
   * en una ejecución autorizada, la ÚNICA llamada HTTP con las protecciones
   * correspondientes. Esta librería no decide ni realiza llamadas.
   */
  generate: (messages: { system: string; packet: string }) => Promise<RawHttpResponse>
  /** Modelo declarado para la custodia (se registra; no se inventa). */
  model: string
  custody?: {
    /** Directorio de custodia (default: data/editorial-artifacts). */
    dir?: string
    runId?: string
    /** Límites de escritura (inyección de fallos / configuración). */
    limits?: Partial<typeof STORAGE_LIMITS>
  }
  /** Costuras de inyección de fallos para tests aislados (§6). */
  hooks?: {
    beforePersistRaw?: (session: CustodySession) => void
    beforePersistResult?: (session: CustodySession) => void
  }
}

export interface EditorialRunOutcome {
  session: CustodySession
  pipeline: PipelineResult<any, any, any>
  manifest: CustodyManifest | null
  /** Error explícito si el manifest no pudo finalizarse (nunca se oculta). */
  finalizeError: string | null
  verification: CustodyVerification | null
  packetFingerprint: string
  preflightState: string
}

/** Parse tolerante: envelope del proveedor → content del modelo → JSON. */
export function parseModelResponse(raw: RawHttpResponse): any {
  let envelope: any
  try {
    envelope = JSON.parse(raw.bodyText)
  } catch {
    throw new Error("Response body no es JSON del proveedor")
  }
  const content = envelope?.choices?.[0]?.message?.content
  if (typeof content !== "string" || content.length === 0) {
    throw new Error("Respuesta sin contenido de modelo parseable")
  }
  const clean = content.replace(/```json|```/g, "").trim()
  try {
    return JSON.parse(clean)
  } catch {
    const m = content.match(/\{[\s\S]*\}/)
    if (m) return JSON.parse(m[0])
    throw new Error("No se pudo parsear la respuesta del modelo")
  }
}

export async function executeEditorialRun(params: EditorialRunParams): Promise<EditorialRunOutcome> {
  const { brief, sources } = params
  //── mensajes exactos + preflight + fingerprint (antes de cualquier llamada) ──
  const messages = buildWriterMessages(brief, sources)
  const packetFingerprint = crypto.createHash("sha256").update(messages.packet).digest("hex")
  const pf = preflight({ system: messages.system, packet: messages.packet })
  const registry = buildEvidenceRegistry({ briefId: brief.id, topic: brief.identification.topic, sources })

  //── run de custodia: identidad + artefacto "input" (prompt/packet exactos) ──
  const session = beginCustodyRun(
    {
      briefId: brief.id,
      format: brief.contentPlan.format,
      platform: brief.contentPlan.platform,
      model: params.model,
      packetFingerprint,
    },
    { dir: params.custody?.dir, runId: params.custody?.runId }
  )
  custodyWrite(session, "input", {
    system: messages.system,
    packet: messages.packet,
    packetFingerprint,
    model: params.model,
    preflight: { state: pf.state, inputTotal: pf.tokens.inputTotal, budgetStrict: pf.tokens.budgetStrict, reasons: pf.reasons },
    selectedEvidenceIds: [...new Set(messages.coverage.perClaim.flatMap((c) => c.evidenceIds))],
  })
  recordCustodyStage(session, "input-persisted")

  //── pipeline con custodia (orden científico intacto, fallos explícitos) ──
  const pipeline = await runEvaluationPipeline({
    generate: async () => {
      const raw = await params.generate({ system: messages.system, packet: messages.packet })
      recordCustodyStage(session, "generated")
      return raw
    },
    persistRaw: (raw) => {
      params.hooks?.beforePersistRaw?.(session)
      const w = custodyWrite(session, "raw-response", raw, { limits: params.custody?.limits })
      recordCustodyStage(session, "raw-persisted")
      return { path: w.path, bytes: w.bytes, runId: session.runId }
    },
    parse: (raw) => {
      const draft = parseModelResponse(raw)
      recordCustodyStage(session, "parsed")
      return draft
    },
    schemaCheck: (draft) => {
      const issues = checkClaimLinkContract(draft).issues
      recordCustodyStage(session, "schema-checked")
      return issues
    },
    audit: (draft): ClaimAuditResult => {
      const result = auditClaims({ brief, draft, registry })
      recordCustodyStage(session, "audited")
      return result
    },
    validate: (draft): ValidationResult => {
      const result = validateContent({ brief, draft, sources })
      recordCustodyStage(session, "validated")
      return result
    },
    persistResult: ({ draft, audit, validation, raw }) => {
      params.hooks?.beforePersistResult?.(session)
      const w = custodyWrite(
        session,
        "evaluation",
        {
          evaluatedAt: new Date().toISOString(),
          validatorsVersion: PIPELINE_VERSION,
          runId: session.runId,
          briefId: brief.id,
          packetFingerprint,
          validationStatus: validation.status,
          validationIssues: validation.issues,
          claimStatuses: audit.claimStatuses,
          auditIssues: audit.issues,
          auditLimitations: audit.limitations,
          http: { status: raw.httpStatus, latencyMs: raw.latencyMs, calls: raw.httpCalls },
          usage: raw.usage ?? null, // null si el proveedor no lo entregó (nunca inventado)
          model: params.model,
          slideCount: Array.isArray(draft?.slides) ? draft.slides.length : null,
        },
        { limits: params.custody?.limits }
      )
      recordCustodyStage(session, "evaluation-persisted")
      return { path: w.path, bytes: w.bytes, runId: session.runId }
    },
  })

  //── finalización: estado honesto según el resultado real ──
  const evaluationExpected =
    pipeline.stage === "COMPLETE" || pipeline.error?.stage === "VALIDATED"
  const required = ["input", "raw-response", ...(evaluationExpected ? ["evaluation"] : [])]
  const finalState = pipeline.failure ?? pipeline.finalState

  let manifest: CustodyManifest | null = null
  let finalizeError: string | null = null
  try {
    manifest = finalizeCustodyRun(session, { finalState, required })
  } catch (e) {
    finalizeError = e instanceof Error ? e.message : String(e) // nunca se oculta
  }
  let verification: CustodyVerification | null = null
  try {
    verification = verifyCustodyRun(session.runId, session.baseDir)
  } catch { verification = null }

  return { session, pipeline, manifest, finalizeError, verification, packetFingerprint, preflightState: pf.state }
}
