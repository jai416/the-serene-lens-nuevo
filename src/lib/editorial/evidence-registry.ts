/**
 * M3.5.5 — Evidence-First Pipeline · Stages A (Evidence Extraction) y
 * B (Evidence Registry).
 *
 * FUNCIONAL: puro, determinista, sin LLM, sin red, sin BD.
 *
 * Transforma las fuentes del brief en EVIDENCIAS estructuradas con trazabilidad
 * total: Evidence → Source → supporting excerpt LITERAL. El registro cerrado
 * resultante es la ÚNICA fuente de hechos permitida para la generación (Stage C).
 *
 * Propiedades no disponibles → null + estado explícito de ausencia. Jamás se
 * completa un vacío del abstract con conocimiento del modelo.
 */

// ── Modelo de evidencia (movido desde content-validator para evitar ciclos) ─

export type EvidenceModel = "HUMAN" | "PRECLINICAL" | "MIXED" | "UNKNOWN"

/**
 * Clasifica el MODELO experimental de una fuente (texto EN) con reglas
 * conservadoras. Límite: keywords sobre el abstract; no declarado → UNKNOWN.
 */
export function classifyEvidenceModel(source: { title?: string | null; excerpt?: string | null }): EvidenceModel {
  const t = `${source.title || ""} ${source.excerpt || ""}`
  const humanSpecific =
    /\b(patient|participant|volunteer|subjects?|adults?|survey|questionnaire|observational|randomized controlled|double-blind|placebo-controlled|human skin|in humans|human subjects)\b/i.test(t)
  const inVivo = /\bin vivo\b/i.test(t)
  const lab = /\bin vitro\b|\bex vivo\b|\bmice\b|\bmouse\b|\bmurine\b|\brats?\b|\bcell (line|culture)s?\b|\blaborator/i.test(t)
  const human = humanSpecific || inVivo
  if (human && lab) return "MIXED"
  if (human) return "HUMAN"
  if (lab) return "PRECLINICAL"
  return "UNKNOWN"
}

/**
 * Patrones de afirmación CLÍNICA concluyente (compartidos por el validador
 * y por el claim audit). Si la evidencia asociada no es HUMAN, estas
 * afirmaciones requieren revisión (nunca se convierten en prueba por sí solos).
 */
export const CLINICAL_ASSERTION_RES: RegExp[] = [
  /eficacia (demostrada|comprobada)/i,
  /resultados (comprobados|en humanos)/i,
  /cl[ií]nicamente probado/i,
  /estudios en humanos (demuestran|prueban)/i,
]

// ── Stage A: extracción literal ───────────────────────────────────────────

export type ExtractionStatus = "EXTRACTED" | "INSUFFICIENT"

export interface NumericDatum {
  /** Valor numérico literal presente en la fuente. */
  value: number
  /** Texto literal tal cual aparece ("56.2", "400", "63.9"). */
  raw: string
  /** Unidad detectada literalmente: percent | hours | celsius | null. */
  unit: "percent" | "hours" | "celsius" | null
}

export interface Evidence {
  /** ID estable y determinista: ev-<pmid|host>-<índice>. */
  evidenceId: string
  /** Fuente propietaria (URL exacta del TrendSource/BriefSource). */
  sourceUrl: string
  pmid: string | null
  /** Hecho: oración LITERAL de la fuente (no sintetizada). */
  factStatement: string
  /** Extracto literal con contexto mínimo para auditar (±1 oración). */
  supportingExcerpt: string
  evidenceModel: EvidenceModel
  /** Población literal si la fuente la declara; si no, null. */
  population: string | null
  /** Contexto de estudio literal (diseño detectado); si no, null. */
  studyContext: string | null
  limitations: string[]
  numericData: NumericDatum[]
  scientificTopic: string
  extractionStatus: ExtractionStatus
}

/** Limitaciones por modelo de evidencia (nivel evidencia, deterministas). */
const LIMITATIONS_BY_MODEL: Record<EvidenceModel, string[]> = {
  HUMAN: [
    "Estudio en humanos: respeta población, diseño y duración originales; no extrapolar a otras poblaciones.",
  ],
  PRECLINICAL: [
    "Evidencia de laboratorio/animales: NO demuestra eficacia en humanos; jamás presentarla como clínica.",
  ],
  MIXED: [
    "Estudio con modelos mixtos (humano + laboratorio): separar qué resultados pertenecen a cada modelo; no presentar el conjunto como eficacia clínica concluyente.",
  ],
  UNKNOWN: [
    "Diseño no determinable con las reglas disponibles: no usar como respaldo de eficacia.",
  ],
}

function fnv1a(input: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, "0")
}

export function sourcePmid(url: string): string | null {
  return url.match(/ncbi\.nlm\.nih\.gov\/(?:pubmed\/)?(\d+)/)?.[1] ?? null
}

/** División de oraciones conservadora (limitación documentada: abbreviaciones). */
export function splitSentences(text: string): string[] {
  const t = (text || "").replace(/\s+/g, " ").trim()
  if (!t) return []
  return t
    .split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚ"“])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20)
}

/** Números LITERALES con unidad detectada (percent/hours/celsius/null). */
export function extractNumericData(text: string): NumericDatum[] {
  if (!text) return []
  const out: NumericDatum[] = []
  // Límite izquierdo: no empezar DENTRO de otro número (dígito previo o
  // dígito+separador previo), pero una coma de frase ("trial,68%") sí permite.
  const re = /(?<!\d)(?<!\d[.,])(\d+(?:[.,]\d+)?)\s*(%|°\s*[cC]|h(?![a-zá-ú]))?/g
  for (const m of text.matchAll(re)) {
    const raw = m[1]
    const value = Number(raw.replace(",", "."))
    if (!Number.isFinite(value)) continue
    const suffix = m[2] || ""
    const unit = suffix === "%" ? "percent" : /^°/i.test(suffix) ? "celsius" : suffix === "h" ? "hours" : null
    out.push({ value, raw, unit })
  }
  return out
}

/** Población literal si la fuente la declara ("among400 Brazilian adult athletes"). */
export function extractPopulation(text: string): string | null {
  const re = /\b(?:among|of|in)\s*((?:\d[\d,.]*\s+)?(?:[A-Za-z]+\s+){0,4}?(?:patients|participants|subjects|athletes|adults|volunteers|women|men|users|runners|cyclists|individuals))\b/gi
  const matches = [...(text || "").matchAll(re)].map((m) => m[1].replace(/\s+/g, " ").trim())
  if (matches.length === 0) return null
  // preferir la declaración CON conteo ("among400 athletes" > "in endurance athletes")
  return matches.find((m) => /\d/.test(m)) ?? matches[0]
}

/** Contexto de estudio literal (diseño detectado por prioridad). */
const DESIGN_PHRASES: Array<[RegExp, string]> = [
  [/\brandomized controlled trial\b/i, "randomized controlled trial"],
  [/\bdouble-blind\b/i, "double-blind"],
  [/\bcross[- ]sectional\b/i, "cross-sectional survey"],
  [/\bcohort stud/i, "cohort study"],
  [/\bcase[- ]control\b/i, "case-control"],
  [/\bclinical trial\b/i, "clinical trial"],
  [/\bsurvey\b/i, "survey"],
  [/\bin vivo\b/i, "in vivo"],
  [/\bin vitro\b/i, "in vitro"],
  [/\bex vivo\b/i, "ex vivo"],
  [/\b(murine|animal model|mice)\b/i, "animal/murine model"],
]

export function extractStudyContext(text: string): string | null {
  for (const [re, label] of DESIGN_PHRASES) {
    if (re.test(text || "")) return label
  }
  return null
}

/** Límite izquierdo seguro + fórmulas conocidas (compartido por validator y selector). */
const FORMULA_ANCHORS = /\b(ZnO|TiO2|SiO2|SPF|UVA|UVB|UV|PA)\b/g

/**
 * Anclas verificables entre idiomas: números, siglas en mayúsculas (UV, RCT),
 * fórmulas/términos técnicos (ZnO, SPF50, PA++++). El resto del claim está en
 * español y las fuentes en inglés: SIN anclas no hay respaldo verificable.
 * (Movido desde content-validator en M3.5.7 para uso compartido sin ciclos.)
 */
export function neutralAnchors(claim: string): string[] {
  const anchors = new Set<string>()
  for (const m of claim.matchAll(/\d+(?:[.,]\d+)?/g)) anchors.add(m[0].replace(",", "."))
  for (const m of claim.matchAll(/\b[A-Z]{2,}\b/g)) anchors.add(m[0])
  for (const m of claim.matchAll(/\b[A-Z]{2}\+{1,}/g)) anchors.add(m[0]) // PA++++
  for (const m of claim.matchAll(FORMULA_ANCHORS)) anchors.add(m[0])
  return [...anchors]
}

/**
 * ¿Contiene la fuente un ancla concreta? (números con límites; siglas/fórmulas
 * por presencia insensible a mayúsculas). Usado por el validador (M3.5.3).
 */
export function sourceContainsAnchor(anchor: string, srcText: string): boolean {
  if (/^\d+(?:\.\d+)?$/.test(anchor)) {
    const re = new RegExp(`(?<![\\d.,])${anchor.replace(/\./g, "\\.")}(?![\\d.,])`)
    return re.test(srcText)
  }
  return srcText.toUpperCase().includes(anchor.toUpperCase())
}

// ── Stage B: Evidence Registry ────────────────────────────────────────────

export interface EvidenceRegistry {
  /** Determinista: derivado del brief + fuentes (trazabilidad). */
  registryId: string
  briefId: string
  topic: string
  evidences: Evidence[]
  /** Fuentes propietarias válidas del brief. */
  sourceUrls: string[]
  /** Lookup por evidenceId. */
  byId: Map<string, Evidence>
  /** Limitaciones del sistema (spec4.2) — siempre presentes. */
  limitations: string[]
}

export const REGISTRY_SYSTEM_LIMITATIONS: string[] = [
  "La extracción estructurada NO garantiza comprensión científica perfecta.",
  "Un claim puede estar lexicalmente relacionado con la evidencia y ser semánticamente incorrecto.",
  "Las limitaciones del abstract pueden impedir determinar resultados, métodos o población (→ INSUFFICIENT).",
  "La existencia de un evidence_id NO autoriza aprobación automática: el audit solo verifica estructura, números y modelos.",
  "Ante cualquier incertidumbre el sistema degrada a NEEDS_REVIEW.",
  "Traducciones semánticamente incorrectas (p.ej. photodamage→«daño fotográfico») NO son detectables por reglas deterministas.",
]

/**
 * Stage A+B: fuentes del brief → registro cerrado de evidencia.
 * - Cada oración literal del abstract (o del título si no hay abstract) es
 *   una evidencia con excerpt auditable (±1 oración de contexto).
 * - IDs estables: ev-<pmid|hash(url)>-<índice>.
 * - Sin abstract → extractionStatus INSUFFICIENT (no se completan vacíos).
 */
export function buildEvidenceRegistry(args: {
  briefId: string
  topic: string
  sources: Array<{ url: string; title: string; excerpt?: string | null; kind?: string | null; publishedAt?: Date | null }>
}): EvidenceRegistry {
  const { briefId, topic, sources } = args
  const evidences: Evidence[] = []
  const sourceUrls: string[] = []

  for (const src of sources) {
    sourceUrls.push(src.url)
    const pmid = sourcePmid(src.url)
    const idBase = pmid || `s${fnv1a(src.url)}`
    const model = classifyEvidenceModel(src)
    const fullText = `${src.title || ""} ${src.excerpt || ""}`.trim()
    const population = extractPopulation(fullText)
    const studyContext = extractStudyContext(fullText)
    const limitations = LIMITATIONS_BY_MODEL[model]

    const abstract = (src.excerpt || "").trim()
    let sentences = splitSentences(abstract)
    let status: ExtractionStatus = "EXTRACTED"

    if (sentences.length === 0) {
      // Sin abstract: se usa el TÍTULO como hecho único, marcado INSUFFICIENT
      // (no se completan vacíos con conocimiento del modelo).
      const t = (src.title || "").trim()
      if (!t) continue
      sentences = [t]
      status = "INSUFFICIENT"
    }

    sentences.forEach((sentence, i) => {
      const prev = sentences[i - 1]
      const next = sentences[i + 1]
      const context = [prev, sentence, next].filter(Boolean).join(" ")
      evidences.push({
        evidenceId: `ev-${idBase}-${i}`,
        sourceUrl: src.url,
        pmid,
        factStatement: sentence,
        supportingExcerpt: context.length <= 900 ? context : sentence,
        evidenceModel: model,
        population,
        studyContext,
        limitations: [...limitations],
        // números literales de la fuente: título (describe el estudio) + oración
        numericData: extractNumericData(`${src.title} ${sentence}`),
        scientificTopic: topic,
        extractionStatus: status,
      })
    })
  }

  const registryId = `reg-${fnv1a(`${briefId}|${sourceUrls.join(",")}`)}`
  return {
    registryId,
    briefId,
    topic,
    evidences,
    sourceUrls,
    byId: new Map(evidences.map((e) => [e.evidenceId, e])),
    limitations: [...REGISTRY_SYSTEM_LIMITATIONS],
  }
}
