/**
 * M2.1 — Scoring determinista de tendencias (funciones puras).
 *
 * Seis factores independientes 0-100, pesos con renormalización cuando un
 * factor falta, confidence con restricciones conservadoras. Sin LLM, sin red,
 * sin BD: el llamador (futuro M2.2) pasa los datos ya leídos.
 *
 * Regla central: momentum NUNCA se inventa a partir de un snapshot — si no
 * hay historial suficiente el factor es `null` y se EXCLUYE del denominador.
 */

import {
  classifyEvidence,
  detectEvidenceConflict,
  type EvidenceClass,
} from "./evidence"

// ── Pesos aprobados (M2) ──────────────────────────────────────────────────
export const FACTOR_WEIGHTS = {
  momentum: 0.2,
  credibility: 0.15,
  evidence: 0.3,
  topicRelevance: 0.15,
  audience: 0.1,
  opportunity: 0.1,
} as const

export type FactorKey = keyof typeof FACTOR_WEIGHTS

export const MOMENTUM_MIN_OBSERVATIONS = 2

export interface SourceInput {
  url: string
  title: string
  excerpt?: string | null
  publishedAt?: Date | null
  kind?: string | null
  publisher?: string | null
}

/** Corpus de contenido existente para medir overlap (puro: sin BD). */
export interface ContentCorpus {
  titles?: string[]
  tags?: string[]
  keywords?: string[]
}

/** Historial de observaciones (fase2 — aún sin persistencia). */
export interface MomentumHistory {
  observations?: number | null
  newSourcesInWindow?: number | null
  windowDays?: number | null
}

export interface TrendScoreInput {
  title?: string
  slug?: string
  category: string
  origin?: string | null
  /** null/undefined = señal desconocida; 0 = medido sin menciones. */
  internalMentions?: number | null
  sources: SourceInput[]
  corpus?: ContentCorpus | null
  history?: MomentumHistory | null
  now?: Date
}

export interface FactorResult {
  key: FactorKey
  value: number | null
  weight: number
  explanation: string
  /** Presente SOLO cuando value=null (por qué falta el dato). */
  missingReason?: string
}

export type ConfidenceLevel = "LOW" | "MEDIUM" | "HIGH"

export interface ConfidenceResult {
  level: ConfidenceLevel
  rawScore: number
  /** Restricciones aplicadas (tope de nivel), en humano. */
  restrictions: string[]
  inputs: {
    coverage: number
    independentPrimarySources: number
    classifiableRatio: number
    conflict: boolean
  }
}

export interface TrendScore {
  total: number
  coverage: number
  factors: Record<FactorKey, FactorResult>
  confidence: ConfidenceResult
  /** Overlap lexical 0-100 con el corpus (100 = ya cubierto). */
  overlap: number
  /** Unidades primarias (fuente científica real) independientes tras dedupe. */
  independentPrimarySources: number
  sourceCount: number
  evidenceConflict: boolean
  conflictReason: string
  category: string
}

// ── Utilidades ────────────────────────────────────────────────────────────

const clamp100 = (n: number) => Math.max(0, Math.min(100, n))
const round1 = (n: number) => Math.round(n * 10) / 10
const clamp01 = (n: number) => Math.max(0, Math.min(1, n))
const isFiniteNum = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n)

/**
 * Params de tracking NO identifican el recurso → se eliminan al deduplicar.
 * Cualquier otro param se CONSERVA (identifica el artículo) y se ordena para
 * que el orden no genere claves distintas.
 */
const TRACKING_PARAMS = new Set([
  "fbclid", "gclid", "msclkid", "igshid", "mc_cid", "mc_eid", "_ga", "yclid", "twclid",
])

function isTrackingParam(name: string): boolean {
  return name.startsWith("utm_") || TRACKING_PARAMS.has(name)
}

function isIndexPublisher(publisher: string): boolean {
  return /pubmed|ncbi|entrez|europe pmc|pmc/i.test(publisher)
}

function normalizeTitle(t: string): string {
  return t
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ")
}

function tokenize(text: string): Set<string> {
  const STOP = new Set(["para", "con", "los", "las", "del", "una", "que", "por", "and", "the", "for", "with", "how", "from", "into", "your", "que", "cómo"])
  const norm = (text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
  return new Set(norm.split(" ").filter((w) => w.length >= 3 && !STOP.has(w)))
}

function extractPmid(url: string): string | null {
  // cubre pubmed.ncbi.nlm.nih.gov/123/ y www.ncbi.nlm.nih.gov/pubmed/123/
  const m = (url || "").match(/ncbi\.nlm\.nih\.gov\/(?:pubmed\/)?(\d+)/)
  return m ? m[1] : null
}

/**
 * Normalización de URL para deduplicar SIN fusionar recursos distintos:
 *  - minúsculas + sin barra final (equivalencia trivial)
 *  - se eliminan SOLO params de tracking (utm_*, fbclid, gclid…)
 *  - los params restantes (identificadores de artículo) se CONSERVAN y ordenan
 *  - sin stemming, sin tocar el path
 */
function normalizeUrl(url: string): string {
  const clean = (url || "").toLowerCase().trim()
  const qIdx = clean.indexOf("?")
  const base = (qIdx === -1 ? clean : clean.slice(0, qIdx)).replace(/\/+$/, "")
  if (qIdx === -1) return base
  const params = clean
    .slice(qIdx + 1)
    .split("&")
    .map((p) => p.replace(/\/+$/, ""))
    .filter((p) => p.length > 0 && !isTrackingParam(p.split("=")[0]))
    .sort()
  return params.length > 0 ? `${base}?${params.join("&")}` : base
}

// ── Independencia de fuentes ──────────────────────────────────────────────

export interface SourceUnit {
  /** Fuente representativa de la unidad. */
  source: SourceInput
  publisher: string
  isPrimary: boolean
  groupKey: string
}

export interface IndependenceResult {
  units: SourceUnit[]
  primaryUnits: SourceUnit[]
  independentPrimaryCount: number
  notes: string[]
}

/**
 * Dedupe conservador:
 *  1. URL (normalizada) — duplicado exacto cuenta una vez.
 *  2. Mismo PMID — espejos/indexadores cuentan una vez.
 *  3. Título normalizado idéntico (≥3 tokens) — misma publicación.
 * Wikipedia/encyclopedia: unidad válida PERO no primaria.
 * Publisher-index (PubMed) no agrupa (no es editorial real) — se dedupe por
 * URL/PMID/título y se anota la limitación en vez de adivinar.
 */
export function computeIndependence(sources: SourceInput[]): IndependenceResult {
  const notes: string[] = []
  const byKey = new Map<string, SourceUnit>()
  const titleCounted = new Set<string>()
  let pmirDupes = 0
  let urlDupes = 0
  let titleDupes = 0

  for (const s of sources) {
    const pmid = extractPmid(s.url)
    const normTitle = normalizeTitle(s.title || "")
    const titleTokens = normTitle ? normTitle.split(" ").length : 0

    let key = `url:${normalizeUrl(s.url)}` //1º URL
    if (pmid) key = `pmid:${pmid}` // 2º PMIDs domina (espejos con distinta URL)
    if (!pmid && !normalizeUrl(s.url) && titleTokens < 3) key = `idx:${byKey.size}`
    if (!pmid && titleTokens >= 3 && !normalizeUrl(s.url)) key = `title:${normTitle}`

    if (byKey.has(key)) {
      if (key.startsWith("pmid")) pmirDupes++
      else if (key.startsWith("url")) urlDupes++
      else titleDupes++
      continue
    }
    // 3º título idéntico con URLs distintas (sin PMID)
    if (!pmid && titleTokens >= 3 && titleCounted.has(normTitle)) {
      titleDupes++
      continue
    }
    if (!pmid && titleTokens >= 3) titleCounted.add(normTitle)

    const publisher = (s.publisher || "").trim()
    const kind = (s.kind || "").toLowerCase()
    const isPrimary = kind !== "encyclopedia" && !/wikipedia/i.test(publisher) && !/wikipedia/i.test(s.url)

    // Agrupación por publisher SOLO si es identificable (no índice, no vacío)
    const identifiable = publisher.length > 0 && !isIndexPublisher(publisher)
    const groupKey = isPrimary
      ? identifiable
        ? `pub:${normalizeTitle(publisher)}`
        : `unit:${key}`
      : `nonprimary:${key}`

    byKey.set(key, { source: s, publisher, isPrimary, groupKey })
  }

  const units = [...byKey.values()]
  const primaryUnits = units.filter((u) => u.isPrimary)
  const groups = new Set(primaryUnits.map((u) => u.groupKey))

  if (urlDupes) notes.push(`${urlDupes} URL(es) duplicada(s) contadas una sola vez.`)
  if (pmirDupes) notes.push(`${pmirDupes} fuente(s) con mismo PMID contadas una sola vez.`)
  if (titleDupes) notes.push(`${titleDupes} fuente(s) con título normalizado idéntico contadas una vez.`)
  if (primaryUnits.some((u) => isIndexPublisher(u.publisher))) {
    notes.push(
      "publisher='PubMed/índice' no es el editorial real: agrupamiento por publisher no aplicable; independencia deduplicada por URL/PMID/título (limitación documentada, no se adivina el journal)."
    )
  }
  if (primaryUnits.some((u) => !u.publisher)) {
    notes.push("Fuentes sin publisher: credibilidad y agrupamiento conservadores (30 / sin agrupar).")
  }

  return { units, primaryUnits, independentPrimaryCount: groups.size, notes }
}

// ── Momentum ──────────────────────────────────────────────────────────────

export function computeMomentum(
  history: MomentumHistory | null | undefined
): { value: number | null; explanation: string; missingReason?: string } {
  const obs = history?.observations ?? null
  if (obs !== null && !isFiniteNum(obs)) {
    return {
      value: null,
      explanation: "Momentum no medido.",
      missingReason: "INVALID_HISTORY: número de observaciones no finito (NaN/Infinity) — factor excluido, NO convertido en0.",
    }
  }
  if (obs === null || obs < MOMENTUM_MIN_OBSERVATIONS) {
    return {
      value: null,
      explanation: "Momentum no medido.",
      missingReason: `INSUFFICIENT_HISTORY: se requieren ≥${MOMENTUM_MIN_OBSERVATIONS} observaciones separadas para medir crecimiento; hay ${obs ?? 0}. Un snapshot jamás produce momentum.`,
    }
  }
  const growth = history?.newSourcesInWindow ?? null
  if (growth === null) {
    return {
      value: null,
      explanation: "Momentum no medido.",
      missingReason: "MISSING_GROWTH: hay historial pero no se registró crecimiento de fuentes en la ventana.",
    }
  }
  if (!isFiniteNum(growth)) {
    return {
      value: null,
      explanation: "Momentum no medido.",
      missingReason: "INVALID_GROWTH: crecimiento no finito (NaN/±Infinity) — excluido, NO convertido en0.",
    }
  }
  const value = clamp100(round1(40 * Math.log2(1 + Math.max(0, growth))))
  return {
    value,
    explanation: `Actividad: +${growth} fuentes nuevas en ${history?.windowDays ?? "?"} días (${obs} observaciones). Proxy de actividad del tema, NO momentum de mercado.`,
  }
}

// ── Credibilidad ──────────────────────────────────────────────────────────

function credibilityTier(unit: SourceUnit): { tier: number; why: string } {
  const p = unit.publisher.toLowerCase()
  if (/pubmed|ncbi|entrez/.test(p)) return { tier: 70, why: "índice biomédico revisado por pares (PubMed)=70" }
  if (/wikipedia/.test(p)) return { tier: 40, why: "fuente terciaria (Wikipedia)=40" }
  if (!unit.publisher) return { tier: 30, why: "publisher desconocido=30 (limitación: sin adivinar)" }
  return { tier: 30, why: `publisher "${unit.publisher}" no catalogado=30` }
}

export function computeCredibility(
  units: SourceUnit[]
): { value: number | null; explanation: string; missingReason?: string } {
  if (units.length === 0) {
    return { value: null, explanation: "", missingReason: "SIN_FUENTES: no hay fuentes para evaluar credibilidad." }
  }
  // Pesos por grupo: publisher identificable repite → aporte decreciente
  const groupWeight = new Map<string, number>()
  const groupCount = new Map<string, number>()
  for (const u of units) {
    const identifiable = u.publisher.length > 0 && !isIndexPublisher(u.publisher)
    const key = identifiable ? u.groupKey : `unit:${normalizeUrl(u.source.url)}${u.source.title}`
    groupCount.set(key, (groupCount.get(key) || 0) + 1)
  }
  let num = 0
  let den = 0
  const whys: string[] = []
  const countedKeys = new Set<string>()
  for (const u of units) {
    const identifiable = u.publisher.length > 0 && !isIndexPublisher(u.publisher)
    const key = identifiable ? u.groupKey : `unit:${normalizeUrl(u.source.url)}${u.source.title}`
    const n = groupCount.get(key) || 1
    const w = identifiable ? Math.min(1 + (n - 1) * 0.25, 2) : 1
    const { tier, why } = credibilityTier(u)
    num += tier * w
    den += w
    if (!countedKeys.has(key + tier)) {
      countedKeys.add(key + tier)
      if (whys.length < 4) whys.push(why)
    }
  }
  const value = den > 0 ? round1(num / den) : null
  return {
    value,
    explanation: `Media ponderada por independencia de ${units.length} fuente(s): ${whys.join("; ")}. Publisher agrupado con aporte decreciente (tope peso2).`,
  }
}

// ── Evidencia científica ──────────────────────────────────────────────────

export function computeEvidence(
  units: SourceUnit[],
  now: Date
): { value: number | null; explanation: string; missingReason?: string; classifications: EvidenceClass[] } {
  if (units.length === 0) {
    return {
      value: null, explanation: "", classifications: [],
      missingReason: "SIN_FUENTES: no hay fuentes para evaluar evidencia científica.",
    }
  }
  const results = units.map((u) => classifyEvidence(u.source, now))
  const classifiable = results.filter((r) => r.classifiable).sort((a, b) => b.score - a.score)
  if (classifiable.length === 0) {
    return {
      value: 20,
      classifications: ["UNCLASSIFIED"],
      explanation: "Ninguna fuente permite determinar el diseño de estudio →20/100 (el índice por sí solo no aporta validez).",
    }
  }
  const best = classifiable[0].score
  const second = classifiable[1]?.score ?? 0
  const value = round1(best * 0.7 + second * 0.3)
  return {
    value,
    classifications: classifiable.map((r) => r.classification),
    explanation: `Mejor diseño ${classifiable[0].classification}=${best} (×0.7) + segunda mejor=${second} (×0.3). ${classifiable.length} fuente(s) clasificable(s) de ${units.length}.`,
  }
}

// ── Relevancia temática ───────────────────────────────────────────────────

const SKIN_LEXICON = [
  "skin", "dermat", "cutaneous", "epiderm", "stratum", "dermis", "cosmetic", "facial",
  "topical", "acne", "sebum", "melanin", "pigment", "collagen", "hydrat", "moisturiz",
  "ceramide", "retinoid", "retinol", "niacinamide", "sunscreen", "photoprotect",
  "exfoliat", "wrinkle", "photoaging", "melasma", "eczema", "psoriasis", "barrier",
]

const CATEGORY_WEIGHT: Record<string, number> = {
  ingredient: 100, concern: 100, faq: 85, research: 70, product: 60,
}

export function computeTopicRelevance(
  units: SourceUnit[],
  category: string
): { value: number | null; explanation: string; missingReason?: string } {
  if (units.length === 0) {
    return { value: null, explanation: "", missingReason: "SIN_FUENTES: sin fuentes que contextualizar contra la taxonomía del producto." }
  }
  const catW = CATEGORY_WEIGHT[category] ?? 50
  const matched = units.filter((u) => {
    const text = `${u.source.title || ""} ${u.source.excerpt || ""}`.toLowerCase()
    return SKIN_LEXICON.some((k) => text.includes(k))
  }).length
  const ratio = matched / units.length
  const value = round1(0.6 * ratio * 100 + 0.4 * catW)
  return {
    value,
    explanation: `${Math.round(ratio * 100)}% de fuentes con léxico dermatológico/cosmético (×0.6) + peso de categoría "${category}"=${catW} (×0.4).`,
  }
}

// ── Relevancia de audiencia ───────────────────────────────────────────────

export function computeAudience(
  internalMentions: number | null | undefined,
  origin?: string | null
): { value: number | null; explanation: string; missingReason?: string } {
  if (internalMentions === null || internalMentions === undefined) {
    return {
      value: null,
      explanation: "",
      missingReason: "AUDIENCE_UNKNOWN: no se registró señal interna en esta ejecución — esto NO es prueba de que la tendencia no tenga audiencia.",
    }
  }
  if (!isFiniteNum(internalMentions)) {
    return {
      value: null,
      explanation: "",
      missingReason: "INVALID_AUDIENCE: recuento de menciones no finito (NaN/±Infinity) — excluido, NO convertido en0.",
    }
  }
  if (internalMentions < 0) {
    return {
      value: null,
      explanation: "",
      missingReason: `INVALID_AUDIENCE: recuento negativo (${internalMentions}) — no es una medición válida; excluido, NO convertido en0.`,
    }
  }
  const base = clamp100(internalMentions * 35)
  const bonus = internalMentions > 0 && origin === "both" ? 15 : 0
  // clamp FINAL: el bonus no puede superar100
  const value = clamp100(base + bonus)
  return {
    value,
    explanation: `${internalMentions} mención(es) interna(s) medida(s)${bonus ? " +15 por origin=both" : ""} (tope100). Métrica de NUESTRA audiencia, no de mercado.`,
  }
}

// ── Oportunidad de contenido ──────────────────────────────────────────────

export function computeOpportunity(
  trendTitle: string,
  slug: string | undefined,
  corpus: ContentCorpus | null | undefined,
  evidenceValue: number | null
): { value: number | null; explanation: string; overlap: number } {
  // evidencia: validada y acotada0-100; no finita → desconocida (neutral0.5)
  const safeEvidence =
    evidenceValue !== null && evidenceValue !== undefined && isFiniteNum(evidenceValue)
      ? clamp100(evidenceValue)
      : null
  const trendTokens = tokenize(`${trendTitle} ${slug ? slug.replace(/-/g, " ") : ""}`)
  const hasCorpus = !!corpus && [...(corpus.titles || []), ...(corpus.keywords || []), ...(corpus.tags || [])].length > 0

  if (!hasCorpus || trendTokens.size === 0) {
    return {
      value: 20,
      overlap: 100,
      explanation: "Sin corpus de contenido (o sin tokens del título) → oportunidad estimada CONSERVADORA (20/100) en vez de excluir el factor. overlap=100 bloquea CREATE_CONTENT (overlap >50).",
    }
  }

  const items: string[] = [
    ...(corpus!.titles || []),
    ...(corpus!.keywords || []),
    ...(corpus!.tags || []),
  ].filter((t) => (t || "").trim().length > 0)

  // Contención (no Jaccard): fracción de tokens del tema presentes en un
  // artículo existente. Menos frágil que similitud de títulos para títulos cortos.
  let best = 0
  let bestItem = ""
  for (const item of items) {
    const itemTokens = tokenize(item)
    if (itemTokens.size === 0) continue
    let inter = 0
    for (const t of trendTokens) if (itemTokens.has(t)) inter++
    const containment = inter / trendTokens.size
    if (containment > best) {
      best = containment
      bestItem = item
    }
  }
  const overlap = clamp100(round1(best * 100))
  const evidFactor = safeEvidence === null ? 0.5 : safeEvidence / 100
  // clamp FINAL: resultado siempre0-100 aunque entren valores ajenos al pipeline
  const value = clamp100(round1((100 - overlap) * (0.5 + 0.5 * evidFactor)))
  const evidLabel =
    safeEvidence === null
      ? evidenceValue === null || evidenceValue === undefined
        ? "desconocida → neutral0.5"
        : "inválida (NaN/±Infinity/fuera de0-100) → neutral0.5"
      : String(safeEvidence)
  return {
    value,
    overlap,
    explanation: `Hueco lexical=${round1(100 - overlap)}/100 vs corpus (${items.length} piezas; mejor contención "${bestItem || "—"}"), modulado por evidencia (${evidLabel}). Overlap léxico NO garantiza redundancia semántica (limitación).`,
  }
}

// ── Confidence ────────────────────────────────────────────────────────────

export const CONFIDENCE_THRESHOLDS = { HIGH: 0.8, MEDIUM: 0.55 } as const

export function computeConfidence(input: {
  coverage: number
  independentPrimarySources: number
  primaryUnitCount: number
  classifiableRatio: number
  conflict: boolean
}): ConfidenceResult {
  // Entradas no finitas → LOW conservador con reason explícito (nunca NaN)
  const inputsValid =
    isFiniteNum(input.coverage) &&
    isFiniteNum(input.independentPrimarySources) &&
    isFiniteNum(input.primaryUnitCount) &&
    isFiniteNum(input.classifiableRatio)
  if (!inputsValid) {
    return {
      level: "LOW",
      rawScore: 0,
      restrictions: ["INVALID_INPUT: datos de confianza no finitos (NaN/±Infinity) — LOW conservador, no se fabrica un nivel."],
      inputs: {
        coverage: isFiniteNum(input.coverage) ? clamp01(input.coverage) : 0,
        independentPrimarySources: isFiniteNum(input.independentPrimarySources) ? Math.max(0, input.independentPrimarySources) : 0,
        classifiableRatio: isFiniteNum(input.classifiableRatio) ? clamp01(input.classifiableRatio) : 0,
        conflict: input.conflict === true,
      },
    }
  }

  const cov = clamp01(input.coverage)
  const ratio = clamp01(input.classifiableRatio)
  const indep = Math.max(0, input.independentPrimarySources)

  // Precisión COMPLETA para decidir la categoría; el redondeo es SOLO de
  // presentación (rawScore). El epsilon es tolerancia de punto flotante
  // (0.4+0.2+0.3·⅔ = 0.8 exacto matemáticamente pero0.7999999999999999 en
  // float) — NO es un redondeo previo al umbral.
  const FLOAT_EPS = 1e-9
  const rawExact = 0.4 * cov + 0.3 * Math.min(indep / 3, 1) + 0.3 * ratio

  let level: ConfidenceLevel =
    rawExact >= CONFIDENCE_THRESHOLDS.HIGH - FLOAT_EPS
      ? "HIGH"
      : rawExact >= CONFIDENCE_THRESHOLDS.MEDIUM - FLOAT_EPS
        ? "MEDIUM"
        : "LOW"
  const order: Record<ConfidenceLevel, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 }
  const restrictions: string[] = []

  const cap = (to: ConfidenceLevel, why: string) => {
    if (order[to] < order[level]) {
      level = to
      restrictions.push(`Tope ${to}: ${why}`)
    } else if (order[to] === order[level]) {
      // restricción vigente al nivel actual: se registra por transparencia
      restrictions.push(`Restricción ${to}: ${why}`)
    }
    // si el tope es más laxo que el nivel actual, no aplica (ya hay más restricción)
  }

  if (input.conflict) cap("MEDIUM", "evidencia contradictoria detectada.")
  if (input.primaryUnitCount < 2) cap("MEDIUM", "una sola fuente primaria no puede dar confianza HIGH.")
  if (input.independentPrimarySources < 2) cap("MEDIUM", "menos de2 fuentes primarias independientes (mismo publisher o fuente única).")
  if (input.classifiableRatio === 0) cap("MEDIUM", "ninguna fuente con diseño de estudio clasificable.")
  if (input.primaryUnitCount === 0) cap("LOW", "cero fuentes primarias: la evidencia es imposible.")

  return {
    level,
    rawScore: round1(rawExact), // presentación únicamente — la categoría ya está decidida con rawExact
    restrictions,
    inputs: {
      coverage: input.coverage,
      independentPrimarySources: input.independentPrimarySources,
      classifiableRatio: input.classifiableRatio,
      conflict: input.conflict,
    },
  }
}

// ── Orquestador ───────────────────────────────────────────────────────────

export function scoreTrend(input: TrendScoreInput): TrendScore {
  const now = input.now || new Date()
  const { units, primaryUnits, independentPrimaryCount } = computeIndependence(input.sources)
  // conflicto sobre unidades deduplicadas (un duplicado no puede crear conflicto solo)
  const conflict = detectEvidenceConflict(units.map((u) => u.source), now)

  const momentum = computeMomentum(input.history)
  const credibility = computeCredibility(units)
  const evidence = computeEvidence(units, now)
  const topic = computeTopicRelevance(units, input.category)
  const audience = computeAudience(input.internalMentions, input.origin)
  const opportunity = computeOpportunity(input.title || "", input.slug, input.corpus, evidence.value)

  const make = (key: FactorKey, r: { value: number | null; explanation: string; missingReason?: string }): FactorResult => {
    let value = r.value
    let missingReason = r.missingReason
    if (value !== null && value !== undefined) {
      if (!isFiniteNum(value)) {
        // factor inválido → null (excluido del denominador), nunca0 artificial
        value = null
        missingReason = "INVALID_INPUT: valor de factor no finito (NaN/±Infinity) — excluido del score total, NO convertido en0."
      } else {
        value = clamp100(value)
      }
    }
    return {
      key,
      value,
      weight: FACTOR_WEIGHTS[key],
      explanation: r.explanation,
      ...(missingReason ? { missingReason } : {}),
    }
  }

  const factors: Record<FactorKey, FactorResult> = {
    momentum: make("momentum", momentum),
    credibility: make("credibility", credibility),
    evidence: make("evidence", evidence),
    topicRelevance: make("topicRelevance", topic),
    audience: make("audience", audience),
    opportunity: make("opportunity", opportunity),
  }

  // Renormalización: solo cuentan los factores con valor VÁLIDO (no finito → excluido)
  let appliedWeight = 0
  let weighted = 0
  for (const key of Object.keys(factors) as FactorKey[]) {
    const f = factors[key]
    if (f.value !== null && isFiniteNum(f.value)) {
      appliedWeight += f.weight
      weighted += f.weight * clamp100(f.value)
    }
  }
  const coverage = appliedWeight > 0 ? round1(clamp01(appliedWeight) * 100) / 100 : 0
  const total = appliedWeight > 0 ? clamp100(round1(weighted / appliedWeight)) : 0

  const classifiableCount = units.filter((u) => classifyEvidence(u.source, now).classifiable).length
  const classifiableRatio = units.length > 0 ? round1((classifiableCount / units.length) * 100) / 100 : 0

  const confidence = computeConfidence({
    coverage,
    independentPrimarySources: independentPrimaryCount,
    primaryUnitCount: primaryUnits.length,
    classifiableRatio,
    conflict: conflict.detected,
  })

  return {
    total,
    coverage,
    factors,
    confidence,
    overlap: opportunity.overlap,
    independentPrimarySources: independentPrimaryCount,
    sourceCount: input.sources.length,
    evidenceConflict: conflict.detected,
    conflictReason: conflict.reason,
    category: input.category,
  }
}
