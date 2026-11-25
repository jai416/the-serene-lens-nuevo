/**
 * M3.2 (E3) — Editorial Opportunity Scoring: priorización determinista de
 * oportunidades editoriales a partir de GapEvaluation (E2) + señales M2.
 *
 * FUNCIONAL: puro, sin LLM, sin fetch, sin BD, sin secretos.
 * Responde: "¿cuál es la oportunidad editorial que más vale la pena y por qué?"
 * — PRIORIZA para revisión humana; NO autoriza publicaciones.
 *
 * ⚠️ Los pesos y thresholds son HIPÓTESIS INICIALES (no métricas calibradas):
 * no existen datos de engagement todavía. Ver docs/EDITORIAL_SCORING.md.
 *
 * Guardas (Fase4): NEEDS_REVIEW/UNKNOWN jamás son oportunidad confirmada;
 * confidence LOW, evidencia débil, conflicto o tendencia DISCARD de M2 no
 * pueden producir prioridad HIGH; keywords ≠ demanda comprobada.
 */

import type { GapEvaluation, GapStatus, OpportunityQuery } from "./gap"
import type { ConfidenceLevel } from "@/lib/trends/scoring"
import type { Action } from "@/lib/trends/recommend"
import type { EvidenceClass } from "@/lib/trends/evidence"

// ── Pesos y thresholds centralizados (hipótesis iniciales) ────────────────

export const EDITORIAL_WEIGHTS = {
  contentGap: 0.3,
  audienceRelevance: 0.2,
  scientificConfidence: 0.2,
  platformFit: 0.15,
  saasRelevance: 0.1,
  freshness: 0.05,
} as const

export type FactorKey = keyof typeof EDITORIAL_WEIGHTS

export const EDITORIAL_THRESHOLDS = {
  HIGH: 75,
  MEDIUM: 55,
  /** Coverage mínimo para que prioridad pueda ser HIGH. */
  MIN_COVERAGE_FOR_HIGH: 0.8,
  /** Tope de prioridad cuando confidence de M2 es LOW. */
  CAP_IF_CONFIDENCE_LOW: "MEDIUM",
  /** Evidencia M2 por debajo de este valor → no puede ser HIGH. */
  MIN_EVIDENCE_FOR_HIGH: 40,
  /** Evidencia preclínica → tope del factor científico (no es clínica). */
  PRECLINICAL_CAP: 35,
} as const

export type Platform = "INSTAGRAM" | "FACEBOOK" | "PINTEREST" | "WEBSITE"
export type Format = "REEL" | "CAROUSEL" | "STATIC_POST" | "PIN" | "ARTICLE" | "GUIDE"
export type EditorialPriority = "HIGH" | "MEDIUM" | "LOW" | "NEEDS_REVIEW"

export type AudienceSegment =
  | "BEGINNER" // principiantes
  | "ENTHUSIAST" // skincare enthusiasts
  | "CONCRETE_CONCERN" // problemas concretos (acné, manchas…)
  | "GENERAL_EDUCATION" // educación general
  | "UNKNOWN"

export type SaaSAngle =
  | "ANALYZER" // ingredient analyzer
  | "SKIN_DIARY" // diario de piel
  | "GUIDES" // guías descargables
  | "KNOWLEDGE" // base educativa/bot
  | "NONE" // sin conexión de producto
  | "UNKNOWN"

export type FreshnessKind =
  | "EVERGREEN"
  | "RECENT_RESEARCH"
  | "SEASONAL"
  | "NEEDS_VERIFICATION"
  | "UNKNOWN"

export interface EditorialContext {
  platform: Platform
  format: Format
  audience?: AudienceSegment
  saasAngle?: SaaSAngle
  freshness?: { kind?: FreshnessKind; date?: Date | null } | null
  /** Fecha de referencia (determinismo en tests). */
  now?: Date
}

/**
 * Señales M2 opcionales (mapeadas por el llamador desde TrendScore +
 * recommendTrend). Estructura local mínima; ConfidenceLevel/Action son
 * type-imports de M2 (sin acoplamiento en runtime).
 */
export interface TrendSignals {
  /** scoreFators.evidence de M2 (0-100) — calidad de evidencia. */
  evidence: number | null
  /** confidence de M2 — fiabilidad/completitud de DATOS, no fuerza científica. */
  confidence?: ConfidenceLevel | null
  conflict?: boolean
  action?: Action | null
  /** Mejor clase de evidencia M2 si se conoce (preclínico ≠ clínico). */
  evidenceClass?: EvidenceClass | null
}

export interface FactorBreakdown {
  value: number | null
  weight: number
  reason: string
  missingReason?: string
}

export interface EditorialScoreResult {
  totalScore: number
  breakdown: Record<FactorKey, FactorBreakdown>
  weights: typeof EDITORIAL_WEIGHTS
  /** Coverage del scoring:Σ pesos aplicados (0-1). */
  coverage: number
  reasons: string[]
  warnings: string[]
  unknownFactors: FactorKey[]
  priority: EditorialPriority
  query: OpportunityQuery
  platform: Platform
  format: Format
}

// ── Helpers locales (seguridad numérica, patrón M2.1.2) ──────────────────

const clamp100 = (n: number) => Math.max(0, Math.min(100, n))
const round1 = (n: number) => Math.round(n * 10) / 10
const isFiniteNum = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n)

const priorityOrder: Record<EditorialPriority, number> = { LOW: 0, MEDIUM: 1, HIGH: 2, NEEDS_REVIEW: -1 }

// ── A. Content Gap (30%) — exclusivamente desde GapEvaluation real ───────

export function contentGapFactor(gap: GapEvaluation): FactorBreakdown {
  const map: Record<GapStatus, number> = {
    ANGLE_GAP: 100, // vacío editorial específico y verificado con contexto
    TOPIC_PARTIAL: 60, // cobertura parcial real (guía sin artículo, coincidencia débil)
    NEEDS_REVIEW: 40, // ambiguo: NO es gap confirmado (explícitamente menor)
    TOPIC_COVERED: 10, // ampliamente cubierto
    ANGLE_COVERED: 5, // el ángulo ya existe
    UNKNOWN: 0, // nunca se usa: UNKNOWN → null (abajo)
  }
  if (gap.status === "UNKNOWN" || gap.topicCoverage === "UNKNOWN") {
    return {
      value: null,
      weight: EDITORIAL_WEIGHTS.contentGap,
      reason: "Gap UNKNOWN: sin contexto en el corpus — no es un gap (factor excluido).",
      missingReason: "GAP_UNKNOWN: el detector no pudo evaluar el tema.",
    }
  }
  const value = map[gap.status]
  const reasonMap: Record<GapStatus, string> = {
    ANGLE_GAP: `Gap de ángulo verificado (E2: ${gap.status}) — el tema/contenido existe pero falta este enfoque específico.`,
    TOPIC_PARTIAL: `Cobertura parcial (E2: ${gap.status}) — existe guía o coincidencia débil sin artículo público dedicado.`,
    NEEDS_REVIEW: `Resultado ambiguo (E2: ${gap.status}) — NO es gap confirmado; valor intermedio conservador.`,
    TOPIC_COVERED: `Tema ampliamente cubierto (E2: ${gap.status}, saturación=${gap.saturation}) — poco hueco editorial.`,
    ANGLE_COVERED: `Ángulo ya cubierto públicamente (E2: ${gap.status}).`,
    UNKNOWN: "UNKNOWN",
  }
  return { value, weight: EDITORIAL_WEIGHTS.contentGap, reason: reasonMap[gap.status] }
}

// ── B. Audience Relevance (20%) — solo señales explícitas, sin inventar ──

export function audienceFactor(context: EditorialContext): FactorBreakdown {
  const segment = context.audience ?? "UNKNOWN"
  const map: Record<AudienceSegment, number | null> = {
    CONCRETE_CONCERN: 90, // dolor específico = intención clara de resolver
    BEGINNER: 80,
    ENTHUSIAST: 65,
    GENERAL_EDUCATION: 60,
    UNKNOWN: null, // sin dato → NO se inventa engagement
  }
  const justify: Record<AudienceSegment, string> = {
    CONCRETE_CONCERN: "Problema concreto (acné, manchas…): audiencia con necesidad definida —90.",
    BEGINNER: "Principiantes: alto volumen educativo inicial —80.",
    ENTHUSIAST: "Entusiastas: interesados en detalle técnico —65.",
    GENERAL_EDUCATION: "Educación general: amplia pero sin intención específica —60.",
    UNKNOWN: "Segmento de audiencia no declarado.",
  }
  const value = map[segment]
  if (value === null) {
    return {
      value: null,
      weight: EDITORIAL_WEIGHTS.audienceRelevance,
      reason: justify.UNKNOWN,
      missingReason: "AUDIENCE_UNKNOWN: sin segmento explícito — no se inventan métricas de audiencia.",
    }
  }
  return { value, weight: EDITORIAL_WEIGHTS.audienceRelevance, reason: justify[segment] }
}

// ── C. Scientific Confidence (20%) — M2: evidence ≠ confidence ───────────

export function scientificFactor(trend?: TrendSignals | null): FactorBreakdown {
  if (!trend) {
    return {
      value: null,
      weight: EDITORIAL_WEIGHTS.scientificConfidence,
      reason: "Sin señales M2 asociadas.",
      missingReason: "M2_SIGNALS_MISSING: no hay TrendScore para este ángulo (factor excluido).",
    }
  }
  if (!isFiniteNum(trend.evidence) || trend.evidence === null) {
    return {
      value: null,
      weight: EDITORIAL_WEIGHTS.scientificConfidence,
      reason: "Evidence de M2 ausente o no finita.",
      missingReason: "EVIDENCE_UNKNOWN: sin dato de evidencia (no se asume0 ni100).",
    }
  }
  const evidence = clamp100(trend.evidence)
  const conf: ConfidenceLevel =
    trend.confidence === "HIGH" || trend.confidence === "MEDIUM" || trend.confidence === "LOW"
      ? trend.confidence
      : "MEDIUM"

  // Multiplicadores: confidence ajusta FIABILIDAD de los datos, no la fuerza
  let value = evidence
  if (conf === "LOW") value *= 0.75
  if (conf === "MEDIUM") value *= 0.9
  // HIGH → ×1 (la evidencia manda; HIGH confidence NO sube la evidencia)

  // Preclínico jamás como clínico
  const isPreclinical =
    trend.evidenceClass === "PRECLINICAL" ||
    (trend.evidenceClass == null && evidence < 30)
  if (isPreclinical && value > EDITORIAL_THRESHOLDS.PRECLINICAL_CAP) {
    value = EDITORIAL_THRESHOLDS.PRECLINICAL_CAP
  }

  // Conflicto científico → penalización dura
  if (trend.conflict) value *= 0.7

  return {
    value: round1(clamp100(value)),
    weight: EDITORIAL_WEIGHTS.scientificConfidence,
    reason:
      `Evidence M2=${evidence} (calidad de evidencia) × multiplicador de confidence=${conf}` +
      `${trend.conflict ? " ×0.7 por conflicto científico" : ""}` +
      `${isPreclinical ? ` · tope ${EDITORIAL_THRESHOLDS.PRECLINICAL_CAP} (evidencia PRECLÍNICA, no clínica)` : ""}.`,
  }
}

// ── D. Platform Fit (15%) — reglas documentadas, sin datos de engagement ─

const PLATFORM_FORMATS: Record<Platform, Format[]> = {
  INSTAGRAM: ["REEL", "CAROUSEL", "STATIC_POST"],
  FACEBOOK: ["STATIC_POST", "CAROUSEL"],
  PINTEREST: ["PIN", "GUIDE", "ARTICLE"],
  WEBSITE: ["ARTICLE", "GUIDE"],
}

/** Equivalencias ES del suggestedFormat de E2 → formato canónico. */
const FORMAT_ALIASES: Array<{ match: RegExp; format: Format }> = [
  { match: /reel|video|short/i, format: "REEL" },
  { match: /carrusel|carousel/i, format: "CAROUSEL" },
  { match: /pin|infograf/i, format: "PIN" },
  { match: /guia|guide/i, format: "GUIDE" },
  { match: /art[ií]culo|blog/i, format: "ARTICLE" },
  { match: /post|estatico|est[aá]tico/i, format: "STATIC_POST" },
]

export function platformFitFactor(context: EditorialContext, gap: GapEvaluation): FactorBreakdown {
  const valid = PLATFORM_FORMATS[context.platform]?.includes(context.format) ?? false
  let value = valid ? 70 : 25
  const notes: string[] = [valid ? "combinación plataforma/formato válida (base70)" : "combinación plataforma/formato NO habitual (base25)"]

  const suggested = gap.query.suggestedFormat
  if (suggested) {
    const alias = FORMAT_ALIASES.find((a) => a.match.test(suggested))
    if (alias && alias.format === context.format) {
      value += 15
      notes.push("coincide con el formato sugerido en la evaluación de gap (+15)")
    }
  }
  // Saturación en canal propio: más difícil destacar (regla conservadora)
  if (context.platform === "WEBSITE" && gap.saturation >= 3 && context.format === "ARTICLE") {
    value -= 10
    notes.push("tema saturado en el corpus (−10)")
  }
  return {
    value: clamp100(round1(value)),
    weight: EDITORIAL_WEIGHTS.platformFit,
    reason: `${notes.join("; ")}. Sin datos de engagement: regla a priori.`,
  }
}

// ── E. SaaS Relevance (10%) — solo funcionalidades reales ────────────────

export function saasFactor(context: EditorialContext): FactorBreakdown {
  const angle = context.saasAngle ?? "UNKNOWN"
  const map: Record<SaaSAngle, number | null> = {
    ANALYZER: 90, // análisis de ingredientes enlaza de forma natural
    KNOWLEDGE: 75, // enriquece la base educativa/bot
    GUIDES: 70, // conecta con guías descargables
    SKIN_DIARY: 65, // rutinas/diario de piel
    NONE: 45, // educativo puro: conserva valor SIN CTA (no es0)
    UNKNOWN: null,
  }
  const justify: Record<SaaSAngle, string> = {
    ANALYZER: "Conecta con el analizador de ingredientes (funcionalidad real) —90.",
    KNOWLEDGE: "Alimenta la base de conocimiento educativa —75.",
    GUIDES: "Conecta con guías descargables reales —70.",
    SKIN_DIARY: "Conecta con el diario de piel / rutinas —65.",
    NONE: "Sin conexión de producto: el contenido educativo conserva su valor (45, no0).",
    UNKNOWN: "Ángulo de producto no declarado.",
  }
  const value = map[angle]
  if (value === null) {
    return {
      value: null,
      weight: EDITORIAL_WEIGHTS.saasRelevance,
      reason: justify.UNKNOWN,
      missingReason: "SAAS_ANGLE_UNKNOWN: sin ángulo declarado (no se asume conexión promocional).",
    }
  }
  return { value, weight: EDITORIAL_WEIGHTS.saasRelevance, reason: justify[angle] }
}

// ── F. Freshness (5%) — fechas reales, sin urgencia inventada ────────────

const MS_DAY = 24 * 60 * 60 * 1000

export function freshnessFactor(context: EditorialContext): FactorBreakdown {
  const now = context.now ?? new Date()
  const f = context.freshness
  let kind: FreshnessKind = f?.kind ?? "UNKNOWN"
  const date = f?.date ?? null

  // Derivación determinista si no hay kind pero sí fecha real
  if (kind === "UNKNOWN" && date && isFiniteNum(date.getTime()) && !isNaN(date.getTime())) {
    const days = (now.getTime() - date.getTime()) / MS_DAY
    if (days >= 0 && days <= 180) kind = "RECENT_RESEARCH"
    else if (days > 0) kind = "EVERGREEN"
  }
  if (kind === "UNKNOWN") {
    return {
      value: null,
      weight: EDITORIAL_WEIGHTS.freshness,
      reason: "Sin fecha ni tipo de frescura disponibles.",
      missingReason: "FRESHNESS_UNKNOWN: no hay datos reales de fecha (no se inventa urgencia).",
    }
  }

  const base: Record<Exclude<FreshnessKind, "UNKNOWN">, number> = {
    RECENT_RESEARCH: 90,
    SEASONAL: 80,
    EVERGREEN: 60,
    NEEDS_VERIFICATION: 40,
  }
  let value = base[kind as Exclude<FreshnessKind, "UNKNOWN">]
  const notes = [`tipo ${kind} (base${value})`]

  if (date && isFiniteNum(date.getTime()) && !isNaN(date.getTime())) {
    const days = (now.getTime() - date.getTime()) / MS_DAY
    if (days >= 0 && days <= 90) {
      value = clamp100(value + 10)
      notes.push("fecha reciente ≤90 días (+10)")
    } else if (days < 0) {
      notes.push("⚠ fecha futura en los datos")
    } else if (days > 547) {
      notes.push(`fecha de ${Math.round(days / 30)} meses: verificar actualidad`)
    }
  } else if (kind === "RECENT_RESEARCH" || kind === "SEASONAL") {
    notes.push("sin fecha exacta: verificar actualidad antes de usar")
  }
  return { value: clamp100(round1(value)), weight: EDITORIAL_WEIGHTS.freshness, reason: notes.join("; ") + "." }
}

// ── Orquestador ───────────────────────────────────────────────────────────

export function scoreEditorialOpportunity(
  gap: GapEvaluation,
  context: EditorialContext,
  trend?: TrendSignals | null
): EditorialScoreResult {
  const warnings: string[] = []
  const reasons: string[] = [...gap.reasons]
  const unknownFactors: FactorKey[] = []

  const breakdown: Record<FactorKey, FactorBreakdown> = {
    contentGap: contentGapFactor(gap),
    audienceRelevance: audienceFactor(context),
    scientificConfidence: scientificFactor(trend),
    platformFit: platformFitFactor(context, gap),
    saasRelevance: saasFactor(context),
    freshness: freshnessFactor(context),
  }

  for (const key of Object.keys(breakdown) as FactorKey[]) {
    const f = breakdown[key]
    if (f.value === null || !isFiniteNum(f.value)) {
      if (!isFiniteNum(f.value)) {
        // valor inválido → null (nunca contamina el total)
        breakdown[key] = { ...f, value: null, missingReason: "INVALID_INPUT: valor no finito — excluido." }
      }
      unknownFactors.push(key)
      if (breakdown[key].missingReason) reasons.push(`${key}: ${breakdown[key].missingReason}`)
    } else {
      breakdown[key] = { ...f, value: clamp100(f.value) }
      reasons.push(`${key}=${breakdown[key].value}: ${f.reason}`)
    }
  }

  // Renormalización con factores disponibles
  let appliedWeight = 0
  let weighted = 0
  for (const key of Object.keys(breakdown) as FactorKey[]) {
    const v = breakdown[key].value
    if (v !== null && isFiniteNum(v)) {
      appliedWeight += EDITORIAL_WEIGHTS[key]
      weighted += EDITORIAL_WEIGHTS[key] * v
    }
  }
  const coverage = appliedWeight > 0 ? round1(Math.min(1, appliedWeight) * 100) / 100 : 0
  const totalScore = appliedWeight > 0 ? clamp100(round1(weighted / appliedWeight)) : 0

  // ── Prioridad con guardas de seguridad (Fase4) ──
  let priority: EditorialPriority
  if (totalScore >= EDITORIAL_THRESHOLDS.HIGH) priority = "HIGH"
  else if (totalScore >= EDITORIAL_THRESHOLDS.MEDIUM) priority = "MEDIUM"
  else priority = "LOW"

  const capTo = (cap: EditorialPriority, warning: string) => {
    if (priority !== "NEEDS_REVIEW" && priorityOrder[priority] > priorityOrder[cap]) {
      priority = cap
      warnings.push(`Tope ${cap}: ${warning}`)
    } else if (priority !== "NEEDS_REVIEW") {
      warnings.push(`Restricción aplicable (${cap}): ${warning}`)
    }
  }

  // Guarda0: E2 ambiguo/indeterminado JAMÁS es oportunidad confirmada
  if (gap.status === "NEEDS_REVIEW" || gap.status === "UNKNOWN" || gap.topicCoverage === "UNKNOWN") {
    priority = "NEEDS_REVIEW"
    warnings.push(
      `Gap E2=${gap.status}: no es una oportunidad confirmada — prioridad NEEDS_REVIEW (no puntúa como gap).`
    )
  } else {
    if (coverage < EDITORIAL_THRESHOLDS.MIN_COVERAGE_FOR_HIGH) {
      capTo("MEDIUM", `scoring incompleto (coverage=${coverage} < ${EDITORIAL_THRESHOLDS.MIN_COVERAGE_FOR_HIGH}).`)
    }
    if (trend?.confidence === "LOW") {
      capTo("MEDIUM", "confidence de M2 LOW (datos incompletos) no permite HIGH.")
    }
    const ev = trend?.evidence
    if (ev !== null && ev !== undefined && isFiniteNum(ev) && ev < EDITORIAL_THRESHOLDS.MIN_EVIDENCE_FOR_HIGH) {
      capTo("MEDIUM", `evidencia M2 débil (${round1(ev)} < ${EDITORIAL_THRESHOLDS.MIN_EVIDENCE_FOR_HIGH}).`)
    }
    if (ev === null || ev === undefined || !isFiniteNum(ev)) {
      capTo("MEDIUM", "evidencia M2 desconocida: sin fuerza científica verificable no puede ser HIGH.")
    }
    if (trend?.conflict) {
      capTo("MEDIUM", "conflicto científico en la evidencia de M2.")
    }
    if (trend?.action === "DISCARD") {
      capTo("MEDIUM", "tendencia DESCARTADA en M2: no se convierte automáticamente en oportunidad de alta prioridad.")
    }
  }

  // Warnings informativos (sin efecto numérico)
  if (gap.demandSignal) warnings.push("Keywords del tema: señal POTENCIAL, NO demanda comprobada (sin volumen verificado).")
  if (trend?.evidenceClass === "PRECLINICAL") warnings.push("Evidencia PRECLÍNICA: el contenido no debe presentarla como clínica.")
  if (trend?.conflict) warnings.push("Conflicto científico en fuentes: requiere revisión reforzada.")
  if (unknownFactors.length > 0) warnings.push(`Factores sin dato (excluidos, sin asumir0 ni100): ${unknownFactors.join(", ")}.`)
  if (coverage < 1) warnings.push(`Coverage parcial=${coverage}: esta puntuación NO equivale a una evaluación completa.`)

  return {
    totalScore,
    breakdown,
    weights: EDITORIAL_WEIGHTS,
    coverage,
    reasons,
    warnings,
    unknownFactors,
    priority,
    query: gap.query,
    platform: context.platform,
    format: context.format,
  }
}
