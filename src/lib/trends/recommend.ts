/**
 * M2.1 — Reglas de recomendación deterministas (funciones puras).
 *
 * Cuatro acciones: INVESTIGATE · CREATE_CONTENT · MONITOR · DISCARD.
 * Evaluación en orden, primer-match-gana. TODOS los umbrales viven en
 * THRESHOLDS para ajustarlos sin tocar la lógica.
 *
 * Garantías:
 *  - CREATE_CONTENT jamás con confidence LOW, evidencia insuficiente, <2
 *    fuentes primarias independientes, cobertura <0.7 o conflicto.
 *  - Un trend nuevo SIN momentum (historial insuficiente) NUNCA se descarta
 *    solo por eso: momentum null no participa en DISCARD.
 *  - Esto es una RECOMENDACIÓN para revisión humana; no publica nada.
 */

import type { TrendScore, ConfidenceLevel } from "./scoring"

export type Action = "INVESTIGATE" | "CREATE_CONTENT" | "MONITOR" | "DISCARD"

/** Umbrales revisados (M2) — punto de partida explícito y ajustable. */
export const THRESHOLDS = {
  discard: {
    topicRelevance: 40, // F4 <40 → descartar (fuera del alcance del producto)
    evidence: 40, // y combo débil: evidencia <40
    audienceMentions: 0, // con audiencia medida en0
    credibility: 50, // y credibilidad <50
  },
  createContent: {
    minConfidence: "MEDIUM" as ConfidenceLevel,
    evidence: 60,
    topicRelevance: 70,
    maxOverlap: 50, //100 - oportunidad... aquí es overlap crudo ≤50
    audienceSignal: 40,
    coreCategories: ["ingredient", "concern"],
    minIndependentSources: 2,
    minCoverage: 0.7,
  },
  investigate: {
    audienceSignal: 50,
    evidenceHigh: 75,
    topicHigh: 70,
    evidenceGap: 50, // F4 alto CON evidencia <50
  },
} as const

export interface Recommendation {
  action: Action
  /** Razones humanas legibles de POR QUÉ se eligió esta acción. */
  reasons: string[]
}

const CONF_ORDER: Record<ConfidenceLevel, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 }

function gte(v: number | null | undefined, t: number): boolean {
  return v !== null && v !== undefined && v >= t
}
function lt(v: number | null | undefined, t: number): boolean {
  return v !== null && v !== undefined && v < t
}

export function recommendTrend(score: TrendScore): Recommendation {
  const f = score.factors
  const reasons: string[] = []
  const T = THRESHOLDS
  const conf = score.confidence.level

  // Guard0: sin NINGUNA fuente no hay evidencia posible que evaluar.
  if (score.sourceCount === 0) {
    return {
      action: "DISCARD",
      reasons: ["Sin fuentes verificables: la evidencia es imposible (DESCARTAR)."],
    }
  }

  //1) DISCARD — nunca por momentum ausente.
  if (lt(f.topicRelevance.value, T.discard.topicRelevance)) {
    return {
      action: "DISCARD",
      reasons: [
        `Relevancia temática ${f.topicRelevance.value} < ${T.discard.topicRelevance}: fuera del alcance de The Serene Lens (DESCARTAR).`,
      ],
    }
  }
  if (
    lt(f.evidence.value, T.discard.evidence) &&
    f.audience.value === T.discard.audienceMentions &&
    lt(f.credibility.value, T.discard.credibility)
  ) {
    return {
      action: "DISCARD",
      reasons: [
        `Combo débil: evidencia ${f.evidence.value} < ${T.discard.evidence}, audiencia medida en ${f.audience.value} y credibilidad ${f.credibility.value} < ${T.discard.credibility} (DESCARTAR).`,
      ],
    }
  }

  //2) CREATE_CONTENT — todas las condiciones, sin excepción.
  const cc = T.createContent
  const gateFailures: string[] = []
  if (CONF_ORDER[conf] < CONF_ORDER[cc.minConfidence]) gateFailures.push(`confidence ${conf} < ${cc.minConfidence}`)
  if (score.evidenceConflict) gateFailures.push("evidencia contradictoria detectada")
  if (!gte(f.evidence.value, cc.evidence)) gateFailures.push(`evidencia ${f.evidence.value} < ${cc.evidence}`)
  if (!gte(f.topicRelevance.value, cc.topicRelevance)) gateFailures.push(`relevancia temática ${f.topicRelevance.value} < ${cc.topicRelevance}`)
  if (score.overlap > cc.maxOverlap) gateFailures.push(`overlap ${score.overlap} > ${cc.maxOverlap} (ya cubierto)`)
  if (score.independentPrimarySources < cc.minIndependentSources)
    gateFailures.push(`fuentes primarias independientes ${score.independentPrimarySources} < ${cc.minIndependentSources}`)
  if (score.coverage < cc.minCoverage) gateFailures.push(`cobertura de scores ${score.coverage} < ${cc.minCoverage}`)
  const audienceOk = gte(f.audience.value, cc.audienceSignal) || (cc.coreCategories as readonly string[]).includes(score.category)
  if (!audienceOk) gateFailures.push(`audiencia ${f.audience.value} < ${cc.audienceSignal} y categoría "${score.category}" no es core`)

  if (gateFailures.length === 0) {
    reasons.push(
      `confidence ${conf} (≥${cc.minConfidence}) · evidencia ${f.evidence.value} ≥ ${cc.evidence} · relevancia ${f.topicRelevance.value} ≥ ${cc.topicRelevance} · overlap ${score.overlap} ≤ ${cc.maxOverlap} · ${score.independentPrimarySources} fuentes independientes · cobertura ${score.coverage} · ${f.audience.value} señales de audiencia/categoría core.`
    )
    reasons.push("Recomendación para revisión humana (ADMIN) — no publica nada automáticamente.")
    return { action: "CREATE_CONTENT", reasons }
  }

  //3) INVESTIGATE — señales fuertes con datos débiles/contradictorios.
  const iv = T.investigate
  const investigates: string[] = []
  if (gte(f.audience.value, iv.audienceSignal) && conf === "LOW")
    investigates.push(`audiencia interna ${f.audience.value} ≥ ${iv.audienceSignal} con confidence LOW → investigar más datos.`)
  if (gte(f.evidence.value, iv.evidenceHigh) && score.coverage < 0.7)
    investigates.push(`evidencia fuerte (${f.evidence.value}) con cobertura de scores ${score.coverage} <0.7 → datos incompletos.`)
  if (score.evidenceConflict)
    investigates.push(`Evidencia contradictoria: ${score.conflictReason} → revisión manual obligatoria.`)
  if (gte(f.topicRelevance.value, iv.topicHigh) && lt(f.evidence.value, iv.evidenceGap))
    investigates.push(`Tema muy relevante (${f.topicRelevance.value}) pero evidencia débil (${f.evidence.value} < ${iv.evidenceGap}) → investigar antes de decidir.`)

  if (investigates.length > 0) {
    if (gateFailures.length > 0) {
      investigates.unshift(`CREATE_CONTENT descartado: ${gateFailures.join("; ")}.`)
    }
    return { action: "INVESTIGATE", reasons: investigates }
  }

  //4) MONITOR — default.
  const notes: string[] = ["Sin umbrales de acción alcanzados: MONITOR (seguimiento)."]
  if (gateFailures.length > 0) {
    notes.push(`CREATE_CONTENT descartado: ${gateFailures.join("; ")}.`)
  }
  if (f.momentum.value === null) {
    notes.push(`Momentum sin medir (${f.momentum.missingReason || "historial insuficiente"}) — esto NO es motivo de descarte ni de baja puntuación por sí solo.`)
  }
  if (score.independentPrimarySources === 1) {
    notes.push("Fuente primaria única: la confianza queda limitada hasta añadir fuentes independientes.")
  }
  return { action: "MONITOR", reasons: notes }
}
