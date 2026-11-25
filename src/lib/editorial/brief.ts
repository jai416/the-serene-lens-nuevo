/**
 * M3.3 (E4) — Content Brief Engine: transforma una oportunidad evaluada por
 * E3 en un Content Brief estructurado e verificable para revisión humana.
 *
 * FUNCIONAL: puro, determinista, sin I/O, sin LLM, sin secretos.
 * E4 NO genera el artículo/carrusel/Reel: produce las INSTRUCCIONES
 * editoriales que guiarán la futura creación (E5).
 *
 * Un brief NUNCA equivale a aprobación de publicación: no contiene campos de
 * publicación, aprobación ni permisos. El ADMIN aprueba en el flujo(Modelo B).
 *
 * Guardas: E3 NEEDS_REVIEW → brief NEEDS_REVIEW; tendencia DISCARD →
 * BLOCKED; sin fuentes → sin afirmaciones (jamás inventadas); conflicto →
 * revisión obligatoria; evidencia preclínica → afirmaciones limitadas;
 * cobertura insuficiente → el brief se marca incompleto.
 */

import type { GapEvaluation } from "./gap"
import type {
  EditorialContext,
  EditorialScoreResult,
  EditorialPriority,
  TrendSignals,
  Platform,
  Format,
  AudienceSegment,
  SaaSAngle,
} from "./scoring"
import { classifyEvidence, type EvidenceClass } from "@/lib/trends/evidence"

export type BriefStatus = "READY_FOR_REVIEW" | "NEEDS_REVIEW" | "BLOCKED"

/** Fuente real aportada por el llamador (se clasifica con M2, no se inventa). */
export interface BriefSource {
  url: string
  title: string
  publisher?: string | null
  excerpt?: string | null
  kind?: string | null
  publishedAt?: Date | null
}

export interface BriefInput {
  gap: GapEvaluation
  context: EditorialContext
  score: EditorialScoreResult
  trend?: TrendSignals | null
  sources?: BriefSource[]
  now?: Date
}

// ── Identificación ────────────────────────────────────────────────────────

export interface BriefIdentification {
  id: string // determinista, derivado de la oportunidad
  topic: string
  angle: string | null
  audience: AudienceSegment
  audienceLabel: string
  intent: string // intención educativa
  language: "es" // español — idioma del producto
}

// ── Justificación editorial ───────────────────────────────────────────────

export interface BriefJustification {
  e3Priority: EditorialPriority
  e3TotalScore: number
  e3Breakdown: EditorialScoreResult["breakdown"]
  e3Coverage: number
  selectionReasons: string[] // razones de selección (reasons de E3)
  e2Status: GapEvaluation["status"]
  e2TopicCoverage: GapEvaluation["topicCoverage"]
  matchingWarnings: string[] // advertencias de matching / posibles falsos gaps
}

// ── Plan de contenido ─────────────────────────────────────────────────────

export interface ContentPlan {
  platform: Platform
  format: Format
  objective: string
  problemSolved: string
  centralMessage: string
  hookSuggestion: string // sugerido; se reescibe en E5
  narrativeStructure: string[]
  keyPoints: string[]
  cta: { text: string; whyNatural: string } | null // opcional y natural
}

// ── Plan científico ───────────────────────────────────────────────────────

export type ClaimSupport =
  | "CLINICAL" // RCT u observacional en humanos
  | "REVIEW" // meta-análisis / revisión
  | "CASE" // caso clínico
  | "PRECLINICAL" // in vitro / animal
  | "UNCLASSIFIED" // sin diseño determinable

export interface ScientificClaim {
  /** Texto = título REAL de la fuente (verbatim). La redacción final es E5. */
  text: string
  sourceUrl: string | null
  sourceTitle: string
  publisher: string | null
  evidenceClass: EvidenceClass
  support: ClaimSupport
  limitations: string[]
  mustAvoid: string[]
}

export interface ScientificPlan {
  claims: ScientificClaim[]
  evidenceBreakdown: Array<{ classification: EvidenceClass; count: number }>
  sourcesUsed: Array<{ url: string; title: string; classification: EvidenceClass }>
  /** true solo si existe evidencia de humanos (clínica) o revisiones. */
  clinicalAllowed: boolean
  /** Reglas globales de lo que NO se afirma jamás en este brief. */
  avoidClaims: string[]
  uncertainties: string[] // pendientes de revisión
}

// ── Relación con The Serene Lens ──────────────────────────────────────────

export interface SaaSRelation {
  angle: SaaSAngle
  related: boolean
  reason: string
  cta: { text: string; whyNatural: string } | null
}

// ── Revisión humana ───────────────────────────────────────────────────────

export interface HumanReview {
  warnings: string[]
  missingInfo: string[]
  needsVerification: string[]
  scientificRisks: string[]
  editorialReadiness: BriefStatus
}

// ── Resultado ─────────────────────────────────────────────────────────────

export interface ContentBriefResult {
  id: string
  status: BriefStatus
  /** false si hay factores sin dato, fuentes ausentes o conflicto. */
  isComplete: boolean
  identification: BriefIdentification
  justification: BriefJustification
  contentPlan: ContentPlan
  scientificPlan: ScientificPlan
  saasRelation: SaaSRelation
  humanReview: HumanReview
}

// ── Tablas deterministas ──────────────────────────────────────────────────

const AUDIENCE_LABELS: Record<AudienceSegment, string> = {
  BEGINNER: "personas que empiezan a cuidar su piel",
  ENTHUSIAST: "entusiastas del skincare",
  CONCRETE_CONCERN: "personas con una preocupación concreta (acné, manchas, sensibilidad…)",
  GENERAL_EDUCATION: "público general que busca educación científica comprensible",
  UNKNOWN: "público general (segmento no declarado)",
}

const NARRATIVE_STRUCTURES: Record<Format, string[]> = {
  REEL: [
    "Hook0-3 segundos: la duda central",
    "Problema en una frase",
    "Desarrollo educativo: una sola idea con fuente",
    "Ejemplo visual (textura, ingrediente, laboratorio)",
    "Cierre discreto con CTA opcional",
  ],
  CAROUSEL: [
    "Portada con promesa concreta",
    "El problema del lector",
    "Explicación científica en2-4 slides (claim → evidencia)",
    "Mito vs realidad",
    "Resumen guardable",
    "CTA discreto",
  ],
  STATIC_POST: [
    "Gancho",
    "Contexto breve",
    "3 puntos clave",
    "Cierre con pregunta útil",
  ],
  PIN: [
    "Título con keyword de búsqueda",
    "Infografía o guía visual vertical",
    "Bullet points legibles",
    "Enlace al artículo de la web",
  ],
  ARTICLE: [
    "H1 con intención de búsqueda",
    "Intro que plantea el problema",
    "H2 temáticos con evidencia citada",
    "FAQ (3-5 preguntas reales)",
    "Conclusión + enlace interno/CTA",
  ],
  GUIDE: [
    "Portada clara",
    "Tabla de contenido",
    "Capítulos progresivos (básico → avanzado)",
    "Checklist final accionable",
    "CTA a la siguiente guía o funcionalidad",
  ],
}

const CTA_TEMPLATES: Record<Exclude<SaaSAngle, "NONE" | "UNKNOWN">, { text: string; whyNatural: string }> = {
  ANALYZER: {
    text: "Analiza los ingredientes de tu producto en The Serene Lens antes de incorporarlo a tu rutina.",
    whyNatural: "el tema involucra ingredientes: el analizador resuelve la siguiente pregunta natural del lector.",
  },
  SKIN_DIARY: {
    text: "Registra tu piel en el diario para seguir la evolución durante las próximas semanas.",
    whyNatural: "el contenido propone un cambio observable: el diario es la herramienta para medirlo.",
  },
  GUIDES: {
    text: "Descarga la guía completa para conservar los pasos a mano.",
    whyNatural: "el formato guía enlaza naturalmente con nuestras guías descargables.",
  },
  KNOWLEDGE: {
    text: "Pregunta al asistente si necesitas profundizar en dudas sobre este tema.",
    whyNatural: "el contenido educativo continúa en la base de conocimiento del asistente.",
  },
}

/** Lo que NUNCA se afirma en ningún brief (seguridad científica M3.0 §7). */
const GLOBAL_AVOID_CLAIMS: string[] = [
  "Diagnósticos o lecturas de la piel del lector («tienes…»).",
  "Promesas de resultados o curas («elimina para siempre», «garantiza»).",
  "Porcentajes o cifras sin fuente citada en la misma pieza.",
  "Recomendaciones de medicamentos o tratamientos prescritos.",
  "Presentar evidencia preclínica (in vitro/animal) como resultado clínico en humanos.",
  "Afirmar consenso científico sin meta-análisis o revisión sistemática que lo respalde.",
]

const SUPPORT_BY_CLASS: Record<EvidenceClass, ClaimSupport> = {
  META_ANALYSIS: "REVIEW",
  SYSTEMATIC_REVIEW: "REVIEW",
  RCT: "CLINICAL",
  OBSERVATIONAL: "CLINICAL",
  CASE_REPORT: "CASE",
  PRECLINICAL: "PRECLINICAL",
  NARRATIVE_REVIEW: "REVIEW",
  UNCLASSIFIED: "UNCLASSIFIED",
}

const LIMITATIONS_BY_SUPPORT: Record<ClaimSupport, string[]> = {
  REVIEW: [
    "Síntesis de estudios: verificar fecha, población y calidad de los estudios incluidos.",
    "No representa por sí sola la opinión de todos los especialistas.",
  ],
  CLINICAL: [
    "Respeta el alcance del estudio: población, dosis y duración específicas.",
    "Estudios observacionales: asociación, no causalidad.",
  ],
  CASE: ["Caso individual: anecdótico, nunca generalizable a la población."],
  PRECLINICAL: [
    "Estudios de laboratorio/animales: NO demuestran eficacia en humanos.",
    "Debe etiquetarse explícitamente como evidencia preclínica en la pieza.",
  ],
  UNCLASSIFIED: [
    "Diseño de estudio no determinable: no sirve como respaldo de afirmaciones de eficacia.",
  ],
}

const MUST_AVOID_BY_SUPPORT: Record<ClaimSupport, string[]> = {
  REVIEW: ["Presentarla como estudio nuevo único; citar siempre el tipo de revisión."],
  CLINICAL: ["Extender conclusiones más allá de la población/Contexto del estudio."],
  CASE: ["Generalizar resultados o presentarlo como evidencia de eficacia."],
  PRECLINICAL: ["Cualquier afirmación clínica en humanos a partir de esta fuente."],
  UNCLASSIFIED: ["Cualquier afirmación de eficacia o resultado basada en esta fuente."],
}

const REJECT_HINT = /revisar|NO es gap|posible GAP|sin fuzzy|NEEDS_REVIEW|NO es prueba/i

// ── Utilidades ────────────────────────────────────────────────────────────

/** FNV-1a32 → id determinista de la oportunidad. */
function deterministicId(seed: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return `brief-${(h >>> 0).toString(16).padStart(8, "0")}`
}

function isNonEmpty(s?: string | null): boolean {
  return !!s && s.trim().length > 0
}

// ── Motor ─────────────────────────────────────────────────────────────────

export function buildContentBrief(input: BriefInput): ContentBriefResult {
  const { gap, context, score, now } = input
  const trend = input.trend ?? null
  const sources = input.sources ?? []
  const warnings: string[] = []
  const missingInfo: string[] = []
  const needsVerification: string[] = []
  const scientificRisks: string[] = []

  // ── Identificación ──
  const topic = (gap.query.topic || "").trim()
  const angle = gap.query.angle || gap.query.subtopic || null
  const audience = context.audience ?? "UNKNOWN"
  const identification: BriefIdentification = {
    id: deterministicId(`${topic}|${angle ?? ""}|${context.platform}|${context.format}`),
    topic,
    angle,
    audience,
    audienceLabel: AUDIENCE_LABELS[audience],
    intent: gap.query.intent?.trim() || "educar sobre el tema con rigor verificable (intención no declarada)",
    language: "es",
  }

  // ── Justificación (todo sale de E3/E2 reales, nada inventado) ──
  const matchingWarnings = Array.from(
    new Set([
      ...score.warnings,
      ...gap.reasons.filter((r) => REJECT_HINT.test(r)),
      ...(gap.demandSignal ? [gap.demandSignal] : []),
    ])
  )
  const justification: BriefJustification = {
    e3Priority: score.priority,
    e3TotalScore: score.totalScore,
    e3Breakdown: score.breakdown,
    e3Coverage: score.coverage,
    selectionReasons: [...score.reasons],
    e2Status: gap.status,
    e2TopicCoverage: gap.topicCoverage,
    matchingWarnings,
  }

  // ── Plan de contenido ──
  const platform = context.platform
  const format = context.format
  const subject = angle || topic

  const keyPoints = Array.from(new Set([topic, ...(angle ? [angle] : []), ...(gap.query.subtopic ? [gap.query.subtopic] : [])].filter(isNonEmpty)))

  const ctaRelation = buildSaaSRelation(context, topic)
  const contentPlan: ContentPlan = {
    platform,
    format,
    objective: `Educar a ${AUDIENCE_LABELS[audience]} sobre ${subject} con explicación científica comprensible y estética premium, cinematográfica y limpia (sin rostros ni avatares: visuales de ingredientes, texturas, líquidos y laboratorio).`,
    problemSolved: `Responde la duda central del lector: "${topic}"${angle ? ` desde el ángulo "${angle}"` : ""}.`,
    centralMessage: `${subject} explicado con fuentes verificables — sin promesas de resultado y sin diagnósticos.`,
    hookSuggestion: `Sugerido (se reescibe en E5): plantear en los primeros segundos/títulos la duda "${subject}" para ${AUDIENCE_LABELS[audience]}.`,
    narrativeStructure: [...NARRATIVE_STRUCTURES[format]],
    keyPoints,
    cta: ctaRelation.cta,
  }

  // ── Plan científico (fuentes REALES clasificadas con M2; cero invención) ──
  const scientificPlan = buildScientificPlan(sources, now ?? new Date())

  // ── Revisión humana + estado ──
  const status = decideStatus({ gap, score, trend, scientificPlan, sources })
  composeReview({
    score, trend, scientificPlan, sources, gap,
    warnings, missingInfo, needsVerification, scientificRisks,
  })

  const isComplete =
    score.coverage >= 1 &&
    score.unknownFactors.length === 0 &&
    sources.length > 0 &&
    !trend?.conflict &&
    status === "READY_FOR_REVIEW"
  if (!isComplete) {
    warnings.push(
      "Brief NO completo: factores sin dato, fuentes ausentes o conflicto — presentarlo únicamente como borrador de instrucciones para revisión."
    )
  }

  const humanReview: HumanReview = {
    warnings: Array.from(new Set([...score.warnings, ...warnings])),
    missingInfo,
    needsVerification,
    scientificRisks,
    editorialReadiness: status,
  }

  return {
    id: identification.id,
    status,
    isComplete,
    identification,
    justification,
    contentPlan,
    scientificPlan,
    saasRelation: ctaRelation,
    humanReview,
  }
}

// ── Relación SaaS + CTA ───────────────────────────────────────────────────

function buildSaaSRelation(context: EditorialContext, topic: string): SaaSRelation {
  const angle = context.saasAngle ?? "UNKNOWN"
  if (angle === "NONE") {
    return {
      angle,
      related: false,
      reason: "Sin relación real con el producto: el contenido educativo se sostiene por sí mismo — NO se fuerza promoción.",
      cta: null,
    }
  }
  if (angle === "UNKNOWN") {
    return {
      angle,
      related: false,
      reason: "Ángulo de producto no declarado: no se asume conexión comercial.",
      cta: null,
    }
  }
  const tpl = CTA_TEMPLATES[angle]
  return {
    angle,
    related: true,
    reason: `Conexión real con la funcionalidad ${angle} sobre "${topic}": ${tpl.whyNatural}`,
    cta: { text: tpl.text, whyNatural: tpl.whyNatural },
  }
}

// ── Plan científico ───────────────────────────────────────────────────────

function buildScientificPlan(sources: BriefSource[], now: Date): ScientificPlan {
  const claims: ScientificClaim[] = []
  const sourcesUsed: ScientificPlan["sourcesUsed"] = []
  const counts = new Map<EvidenceClass, number>()

  for (const s of sources) {
    const ev = classifyEvidence(
      { title: s.title, excerpt: s.excerpt, kind: s.kind, publishedAt: s.publishedAt },
      now
    )
    counts.set(ev.classification, (counts.get(ev.classification) || 0) + 1)
    sourcesUsed.push({
      url: isNonEmpty(s.url) ? s.url : "",
      title: s.title,
      classification: ev.classification,
    })
    const support = SUPPORT_BY_CLASS[ev.classification]
    claims.push({
      // Texto = título REAL de la fuente (verbatim): jamás se inventa cita,
      // autor, estudio ni porcentaje. La redacción final ocurre en E5.
      text: s.title,
      sourceUrl: isNonEmpty(s.url) ? s.url : null,
      sourceTitle: s.title,
      publisher: s.publisher ?? null,
      evidenceClass: ev.classification,
      support,
      limitations: [...LIMITATIONS_BY_SUPPORT[support]],
      mustAvoid: [...MUST_AVOID_BY_SUPPORT[support]],
    })
  }

  const evidenceBreakdown = [...counts.entries()]
    .map(([classification, count]) => ({ classification, count }))
    .sort((a, b) => b.count - a.count)

  const clinicalAllowed = claims.some((c) => c.support === "CLINICAL" || c.support === "REVIEW")

  const uncertainties: string[] = []
  if (sources.length === 0) {
    uncertainties.push("Sin fuentes asociadas: NO se puede respaldar ninguna afirmación científica en este brief.")
  }
  if (claims.length > 0 && !clinicalAllowed) {
    uncertainties.push("Evidencia sin estudios en humanos ni revisiones: cualquier afirmación clínica queda pendiente de verificación.")
  }
  if (claims.some((c) => c.evidenceClass === "UNCLASSIFIED")) {
    uncertainties.push("Fuentes sin diseño de estudio determinable: no usar como respaldo de eficacia.")
  }

  return {
    claims,
    evidenceBreakdown,
    sourcesUsed,
    clinicalAllowed,
    avoidClaims: [...GLOBAL_AVOID_CLAIMS],
    uncertainties,
  }
}

// ── Estado del brief (guardas) ────────────────────────────────────────────

function decideStatus(args: {
  gap: GapEvaluation
  score: EditorialScoreResult
  trend: TrendSignals | null
  scientificPlan: ScientificPlan
  sources: BriefSource[]
}): BriefStatus {
  const { gap, score, trend, scientificPlan, sources } = args

  //1) Entrada inválida o tendencia descartada → BLOCKED (sin brief de producción)
  if (!isNonEmpty(gap.query.topic)) return "BLOCKED"
  if (trend?.action === "DISCARD") return "BLOCKED"

  //2) Gap ambiguo/indeterminado o E3 NEEDS_REVIEW → NEEDS_REVIEW
  if (gap.status === "NEEDS_REVIEW" || gap.status === "UNKNOWN" || gap.topicCoverage === "UNKNOWN")
    return "NEEDS_REVIEW"
  if (score.priority === "NEEDS_REVIEW") return "NEEDS_REVIEW"

  //3) Ciencia insuficiente → NEEDS_REVIEW (nunca se inventan afirmaciones)
  if (trend === null) return "NEEDS_REVIEW"
  if (trend.evidence === null || !Number.isFinite(trend.evidence)) return "NEEDS_REVIEW"
  if (sources.length === 0 || scientificPlan.claims.length === 0) return "NEEDS_REVIEW"

  //4) Conflicto científico → revisión obligatoria
  if (trend.conflict) return "NEEDS_REVIEW"

  //5) Cobertura insuficiente → el brief no puede presentarse como completo
  if (score.coverage < 0.8) return "NEEDS_REVIEW"

  return "READY_FOR_REVIEW"
}

function composeReview(args: {
  score: EditorialScoreResult
  trend: TrendSignals | null
  scientificPlan: ScientificPlan
  sources: BriefSource[]
  gap: GapEvaluation
  warnings: string[]
  missingInfo: string[]
  needsVerification: string[]
  scientificRisks: string[]
}): void {
  const { score, trend, scientificPlan, sources, gap, warnings, missingInfo, needsVerification, scientificRisks } = args

  // Información faltante (factores sin dato de E3 + contexto no declarado)
  for (const f of score.unknownFactors) missingInfo.push(`Factor E3 sin dato: ${f}.`)
  if (trend === null) missingInfo.push("Sin señales M2 asociadas (evidencia/confianza desconocidas).")
  else if (trend.evidence === null || !Number.isFinite(trend.evidence))
    missingInfo.push("Evidence de M2 ausente o no finita: no se afirma respaldo científico.")

  // Verificaciones pendientes
  if (gap.demandSignal) needsVerification.push("Keywords: señal potencial — verificar demanda real antes de invertir producción.")
  if (!gap.query.suggestedFormat) needsVerification.push("Formato no sugerido en la evaluación de gap: validar plataforma/formato manualmente.")
  if (gap.evidence.guideItems.length > 0 && gap.status === "ANGLE_GAP")
    needsVerification.push("Existen guías del tema: revisar manualmente si ya contienen este ángulo (matching por tokens, sin sinónimos).")
  if (score.breakdown.freshness.value === null)
    needsVerification.push("Freshness sin dato: verificar actualidad del tema antes de redactar.")
  else if (/verificar|futura|NEEDS_VERIFICATION/i.test(score.breakdown.freshness.reason))
    needsVerification.push(`Freshness: ${score.breakdown.freshness.reason}`)

  // Combinación plataforma/formato no habitual (expuesta por E3)
  if (score.breakdown.platformFit.value !== null && score.breakdown.platformFit.value < 70)
    warnings.push(`Combinación plataforma/formato no habitual según E3 (${score.breakdown.platformFit.value}/100): validar antes de producir.`)

  // Riesgos científicos
  if (trend?.conflict) scientificRisks.push("Conflicto científico en las fuentes de M2: revisión OBLIGATORIA antes de redactar.")
  if (sources.length === 0) scientificRisks.push("Sin fuentes: el brief no puede contener afirmaciones científicas respaldadas.")
  if (scientificPlan.claims.length > 0 && !scientificPlan.clinicalAllowed)
    scientificRisks.push("Evidencia exclusivamente preclínica/sin clasificar: afirmaciones LIMITADAS — prohibido presentarla como clínica.")
  if (scientificPlan.claims.some((c) => c.evidenceClass === "UNCLASSIFIED"))
    scientificRisks.push("Fuentes sin diseño determinable: no usar como respaldo de eficacia.")
  if (trend && trend.evidence !== null && Number.isFinite(trend.evidence) && trend.evidence < 40)
    scientificRisks.push(`Evidencia M2 débil (${trend.evidence}): la pieza debe evitar conclusiones fuertes.`)
  if (trend?.action === "DISCARD") scientificRisks.push("Tendencia DESCARTADA en M2: este brief queda BLOCKED, no genera producción.")

  if (score.priority === "LOW") warnings.push("Prioridad E3 LOW: oportunidad de bajo impacto — confirmar antes de producir.")
}
