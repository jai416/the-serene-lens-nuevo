/**
 * M3.1 (E2) — Gap & Angle Detector: evaluación determinista de oportunidades
 * editoriales sobre el Corpus Index.
 *
 * FUNCIONAL: puro, sin LLM, sin fetch, sin BD, sin secretos.
 *
 * Principio central: TEMA CUBIERTO ≠ ÁNGULO CUBIETO. Un título general no
 * cubre automáticamente sus subtemas. El detector:
 *  - no declara ANGLE_GAP solo por falta de coincidencia exacta (requiere
 *    contexto: el tema debe estar públicamente cubierto);
 *  - cuando existe señal pero no puede decidir con seguridad → NEEDS_REVIEW;
 *  - BotKnowledge NUNCA equivale a cobertura pública;
 *  - keywords son señal de demanda POTENCIAL, jamás prueba de demanda real;
 *  - sin fuzzy matching (sin sinónimos): se documenta en `reasons` cuando
 *    una guía del tema podría contener el ángulo de forma no indexable.
 *
 * Sin uso de BlogPost.views (sin datos de calidad inventados).
 */

import { type CorpusIndex, tokenize, tokensMatch } from "./corpus-index"

export type TopicCoverage = "COVERED" | "PARTIAL" | "NONE" | "UNKNOWN"
export type AngleCoverage = "COVERED" | "PARTIAL" | "NONE"
export type GapStatus =
  | "TOPIC_COVERED"
  | "TOPIC_PARTIAL"
  | "ANGLE_COVERED"
  | "ANGLE_GAP"
  | "NEEDS_REVIEW"
  | "UNKNOWN"

export interface OpportunityQuery {
  /** Tema principal (obligatorio). */
  topic: string
  subtopic?: string
  /** Ángulo editorial. Si falta, se usa `subtopic` como contexto de ángulo. */
  angle?: string
  intent?: string
  audience?: string
  suggestedFormat?: string
}

export interface GapEvaluation {
  status: GapStatus
  topicCoverage: TopicCoverage
  /** Solo se evalúa si hay ángulo (o subtopic como sustituto). */
  angleCoverage?: AngleCoverage
  /** Razones humanas del veredicto (auditables). */
  reasons: string[]
  evidence: {
    /** Títulos de PUBLIC_CONTENT que casan el tema/ángulo. */
    publicItems: string[]
    unpublishedItems: string[]
    guideItems: string[]
    knowledgeItems: string[]
    keywordItems: string[]
  }
  /** Presente solo si hay keywords del tema — con la advertencia explícita. */
  demandSignal: string | null
  /** Nº de piezas públicas que casan el tema (saturación). */
  saturation: number
  /** Query normalizada, eco para E3. */
  query: {
    topic: string
    subtopic?: string
    angle?: string
    intent?: string
    audience?: string
    suggestedFormat?: string
  }
}

/** Coincidencia mínima: ≥50% de los tokens de la consulta en el ítem. */
const MIN_STRENGTH = 0.5

function matchStrength(queryTokens: string[], itemTokens: string[]): number {
  if (queryTokens.length === 0) return 0
  let matched = 0
  for (const q of queryTokens) {
    if (itemTokens.some((t) => tokensMatch(q, t))) matched++
  }
  return matched / queryTokens.length
}

interface KindMatches {
  strong: string[]
  weak: string[]
}

/** Clasifica coincidencias por kind con fuerza fuerte (1.0) o débil (≥0.5). */
function matchByKind(
  index: CorpusIndex,
  queryTokens: string[],
  kind: string
): KindMatches {
  const out: KindMatches = { strong: [], weak: [] }
  for (const item of index.items) {
    if (item.kind !== kind) continue
    const s = matchStrength(queryTokens, item.tokens)
    if (s >= 1) out.strong.push(item.title)
    else if (s >= MIN_STRENGTH) out.weak.push(item.title)
  }
  return out
}

export function evaluateGap(index: CorpusIndex, query: OpportunityQuery): GapEvaluation {
  const topicTokens = tokenize(query.topic || "")
  const angleSource = (query.angle || query.subtopic || "").trim()
  const angleTokens = tokenize(angleSource)

  const evidence: GapEvaluation["evidence"] = {
    publicItems: [],
    unpublishedItems: [],
    guideItems: [],
    knowledgeItems: [],
    keywordItems: [],
  }
  const base: Omit<GapEvaluation, "status" | "topicCoverage" | "reasons"> = {
    evidence,
    demandSignal: null,
    saturation: 0,
    query: {
      topic: (query.topic || "").trim(),
      ...(query.subtopic ? { subtopic: query.subtopic.trim() } : {}),
      ...(query.angle ? { angle: query.angle.trim() } : {}),
      ...(query.intent ? { intent: query.intent } : {}),
      ...(query.audience ? { audience: query.audience } : {}),
      ...(query.suggestedFormat ? { suggestedFormat: query.suggestedFormat } : {}),
    },
  }

  //1) Entrada inválida → UNKNOWN
  if (topicTokens.length === 0) {
    return {
      ...base,
      status: "UNKNOWN",
      topicCoverage: "UNKNOWN",
      reasons: ["Tema vacío o sin tokens válidos: no hay nada que evaluar (UNKNOWN)."],
    }
  }

  //2) Coincidencias por kind (tema)
  const pub = matchByKind(index, topicTokens, "PUBLIC_CONTENT")
  const unpub = matchByKind(index, topicTokens, "UNPUBLISHED_CONTENT")
  const guides = matchByKind(index, topicTokens, "GUIDE")
  const knowledge = matchByKind(index, topicTokens, "INTERNAL_KNOWLEDGE")
  const keywords = matchByKind(index, topicTokens, "SEO_KEYWORD")

  const anySignal =
    pub.strong.length + pub.weak.length +
    unpub.strong.length + unpub.weak.length +
    guides.strong.length + guides.weak.length +
    knowledge.strong.length + knowledge.weak.length +
    keywords.strong.length + keywords.weak.length

  //3) Sin NINGUNA señal en el corpus → UNKNOWN (no es gap: no hay contexto)
  if (anySignal === 0) {
    return {
      ...base,
      status: "UNKNOWN",
      topicCoverage: "UNKNOWN",
      reasons: [
        "Sin ninguna coincidencia en el corpus (contenido, guías, conocimiento ni keywords): sin contexto para evaluar (UNKNOWN).",
      ],
    }
  }

  evidence.publicItems = [...pub.strong, ...pub.weak]
  evidence.unpublishedItems = [...unpub.strong, ...unpub.weak]
  evidence.guideItems = [...guides.strong, ...guides.weak]
  evidence.knowledgeItems = [...knowledge.strong, ...knowledge.weak]
  evidence.keywordItems = [...keywords.strong, ...keywords.weak]
  const saturation = pub.strong.length + pub.weak.length

  const reasons: string[] = []

  //4) Cobertura del TEMA (público manda; guía = parcial; knowledge ≠ pública)
  let topicCoverage: TopicCoverage
  if (pub.strong.length > 0) {
    topicCoverage = "COVERED"
    reasons.push(
      `Cobertura pública del tema: ${pub.strong.length} artículo(s) publicado(s) con coincidencia fuerte` +
        (saturation > 1 ? ` y ${saturation} piezas públicas en total (saturación)` : "") +
        "."
    )
  } else if (pub.weak.length > 0 || unpub.weak.length + unpub.strong.length > 0) {
    topicCoverage = "PARTIAL"
    reasons.push(
      `Cobertura parcial: solo coincidencias débiles en público${unpub.strong.length + unpub.weak.length > 0 ? " o contenido sin publicar" : ""}.`
    )
  } else if (guides.strong.length + guides.weak.length > 0) {
    topicCoverage = "PARTIAL"
    reasons.push(
      `Guía(s) existente(s) sin artículo público (${guides.strong.length + guides.weak.length}): cobertura PARCIAL, no artículo público.`
    )
  } else {
    topicCoverage = "NONE"
  }

  if (evidence.knowledgeItems.length > 0) {
    reasons.push(
      `Existe conocimiento interno del bot (${evidence.knowledgeItems.length}) — NO cuenta como cobertura pública.`
    )
  }
  if (evidence.keywordItems.length > 0) {
    base.demandSignal =
      `Keywords del tema presentes (${evidence.keywordItems.length}): señal POTENCIAL de demanda — ` +
      "NO es prueba de demanda real (no hay volúmenes de búsqueda verificados)."
    reasons.push(base.demandSignal)
  }

  //5) Evaluación del ÁNGULO (si lo hay; subtopic actúa como sustituto)
  if (angleTokens.length > 0) {
    const aPub = matchByKind(index, angleTokens, "PUBLIC_CONTENT")
    const aGuides = matchByKind(index, angleTokens, "GUIDE")
    const aKnowledge = matchByKind(index, angleTokens, "INTERNAL_KNOWLEDGE")

    const aPubStrong = aPub.strong.length
    const aPubWeak = aPub.weak.length
    const aNonPublic = aGuides.strong.length + aKnowledge.strong.length

    let angleCoverage: AngleCoverage
    if (aPubStrong > 0) angleCoverage = "COVERED"
    else if (aPubWeak > 0 || aNonPublic > 0) angleCoverage = "PARTIAL"
    else angleCoverage = "NONE"

    let status: GapStatus
    if (angleCoverage === "COVERED") {
      status = "ANGLE_COVERED"
      reasons.push(`Ángulo "${angleSource}" cubierto públicamente (${aPubStrong} coincidencia(s) fuerte(s)).`)
    } else if (angleCoverage === "PARTIAL") {
      status = "NEEDS_REVIEW"
      reasons.push(
        `Ángulo "${angleSource}" con coincidencia PARCIAL/no pública: no se puede decidir con seguridad → NEEDS_REVIEW.`
      )
    } else {
      // angleCoverage NONE
      if (topicCoverage === "COVERED") {
        status = "ANGLE_GAP"
        reasons.push(
          `Tema públicamente cubierto pero sin coincidencia del ángulo "${angleSource}": posible GAP de ángulo.`
        )
        if (evidence.guideItems.length > 0) {
          reasons.push(
            `Nota: existen ${evidence.guideItems.length} guía(s) del tema sin coincidencia del ángulo — sin fuzzy matching no se puede saber si lo contienen internamente; revisar antes de descartar.`
          )
        }
      } else {
        status = "NEEDS_REVIEW"
        reasons.push(
          `Ángulo "${angleSource}" sin cobertura, pero el tema solo tiene cobertura ${topicCoverage}: contexto insuficiente → NEEDS_REVIEW.`
        )
      }
    }

    return {
      ...base,
      status,
      topicCoverage,
      angleCoverage,
      reasons,
      saturation,
    }
  }

  //6) Sin ángulo: veredicto solo sobre el tema
  let status: GapStatus
  if (topicCoverage === "COVERED") {
    status = "TOPIC_COVERED"
  } else if (topicCoverage === "PARTIAL") {
    status = "TOPIC_PARTIAL"
  } else {
    // NONE: knowledge primero (ambiguo), después keyword (gap con demanda)
    if (evidence.knowledgeItems.length > 0) {
      status = "NEEDS_REVIEW"
      reasons.push(
        "Solo conocimiento interno (bot) del tema: no es cobertura pública y decidir si convertirlo requiere revisión humana → NEEDS_REVIEW."
      )
    } else if (evidence.keywordItems.length > 0) {
      status = "ANGLE_GAP"
      reasons.push(
        "Sin contenido público, guías ni conocimiento del tema, pero existen keywords: GAP de contenido con señal de demanda (ver advertencia)."
      )
    } else {
      status = "NEEDS_REVIEW"
      reasons.push("Señales débiles o contradictorias sin cobertura clara → NEEDS_REVIEW.")
    }
  }

  return {
    ...base,
    status,
    topicCoverage,
    reasons,
    saturation,
  }
}
