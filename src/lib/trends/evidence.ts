/**
 * M2.1 — Clasificación determinista de evidencia científica (funciones puras).
 *
 * Clasifica fuentes SOLO con campos disponibles (title, excerpt, publishedAt,
 * kind). Reglas conservadoras de keywords, sin LLM, sin red, sin BD.
 *
 * LIMITACIONES (documentadas, ver docs/SCORING.md):
 *  - Es un matcher de keywords, NO una comprensión semántica: puede
 *    clasificar mal diseños cuyo nombre no aparece literalmente y puede
 *    fallar si el título no nombra el diseño y el abstract no está disponible.
 *  - Estar indexado en PubMed NO aporta validez científica por sí mismo.
 *  - Este módulo NO hace recomendaciones médicas: describe el DISEÑO del
 *    estudio, no la verdad de sus resultados ni su aplicabilidad clínica.
 */

export type EvidenceClass =
  | "META_ANALYSIS"
  | "SYSTEMATIC_REVIEW"
  | "RCT"
  | "OBSERVATIONAL"
  | "CASE_REPORT"
  | "PRECLINICAL"
  | "NARRATIVE_REVIEW"
  | "UNCLASSIFIED"

/** Fuerza de evidencia por diseño (0-100). UNCLASSIFIED =0 (índice ≠ validez). */
export const EVIDENCE_SCORES: Record<EvidenceClass, number> = {
  META_ANALYSIS: 100,
  SYSTEMATIC_REVIEW: 90,
  RCT: 80,
  OBSERVATIONAL: 60,
  CASE_REPORT: 40,
  PRECLINICAL: 30,
  NARRATIVE_REVIEW: 35,
  UNCLASSIFIED: 0,
}

/** Clases cuya evidencia se considera "obsoleta" a partir de OUTDATED_YEARS. */
const OUTDATED_CLASSES: EvidenceClass[] = ["META_ANALYSIS", "SYSTEMATIC_REVIEW", "RCT", "OBSERVATIONAL"]
export const OUTDATED_YEARS = 5

export interface EvidenceSource {
  title?: string | null
  excerpt?: string | null
  publishedAt?: Date | null
  kind?: string | null
}

export interface EvidenceResult {
  classification: EvidenceClass
  /** Fuerza0-100 (ya con castigo de obsolescencia aplicado si aplica). */
  score: number
  /** Explicación humana y determinista de POR QUÉ esta clasificación. */
  reason: string
  /** La fuente tiene fecha y es anterior a OUTDATED_YEARS con clase ≥ observacional. */
  outdated: boolean
  classifiable: boolean
}

// ── Vocabulario `kind` extensível (futuro: collector puede guardar paper:rct) ──
const KIND_CLASS_MAP: Record<string, EvidenceClass> = {
  ma: "META_ANALYSIS", "meta-analysis": "META_ANALYSIS",
  sr: "SYSTEMATIC_REVIEW", "systematic-review": "SYSTEMATIC_REVIEW",
  rct: "RCT",
  obs: "OBSERVATIONAL", observational: "OBSERVATIONAL",
  case: "CASE_REPORT", "case-report": "CASE_REPORT",
  preclinical: "PRECLINICAL",
  review: "NARRATIVE_REVIEW", narrative: "NARRATIVE_REVIEW",
}

/** kind que NO es publicación científica (fuente terciaria/general). */
const NON_SCIENCE_KINDS = new Set(["encyclopedia", "web", "rss", "ingredient-db"])

// ── Reglas de keywords (orden = especificidad; se evalúa en ese orden) ──
// Nota: "randomized" solo cuenta con companion (trial/placebo/controlled/blind)
// para evitar falsos positivos de "randomized order/assignment" en métodos.
interface Rule { cls: EvidenceClass; re: RegExp; label: string }

const RULES: Rule[] = [
  { cls: "META_ANALYSIS", re: /\bmeta[-\s]?analys(is|es)\b/i, label: "meta-analysis" },
  { cls: "SYSTEMATIC_REVIEW", re: /\b(systematic|scoping)[-\s]review\b|\bsystematic literature review\b/i, label: "systematic/scoping review" },
  // Preclínico ANTES que RCT: ensayos en animales/células no son ensayos clínicos
  { cls: "PRECLINICAL", re: /\bin vitro\b|\bin vivo\b|\bmurine\b|\bmice\b|\bmouse\b|\brodents?\b|\brats?\b|\banimal model\b|\banimal stud(y|ies)\b|\bcell (line|culture|s)\b|\bzebrafish\b/i, label: "modelo preclínico (in vitro/animal)" },
  { cls: "RCT", re: /\b(randomi[sz]ed|rando[mz]ised)\b.*\b(trial|placebo|controlled|blind|blinding)\b|\b(randomi[sz]ed)\b.*\b(trial|placebo)\b|\bdouble[- ]blind(ed)?\b.*\b(randomi[sz]ed|trial)\b/i, label: "ensayo aleatorizado (randomized + trial/placebo/controlled/blind)" },
  { cls: "OBSERVATIONAL", re: /\bcohort stud(y|ies)\b|\bcase[- ]control\b|\bcross[- ]sectional\b|\bobservational stud(y|ies)\b|\bprospective stud(y|ies)\b|\bretrospective stud(y|ies)\b|\blongitudinal stud(y|ies)\b|\bprevalence stud(y|ies)\b|\bregistry\b|\bregister(ed|s)? (data|study)\b/i, label: "estudio observacional" },
  { cls: "CASE_REPORT", re: /\bcase report(s)?\b|\bcase series\b|\ba case of\b/i, label: "serie/caso clínico" },
  { cls: "NARRATIVE_REVIEW", re: /\breview(s)?\b|\bnarrative\b|\boverview\b|\bperspectives?\b/i, label: "revisión narrativa (review/perspectives)" },
]

/** Clasifica SOLO un texto (título o abstract) siguiendo el orden de reglas. */
function classifyText(text: string): { cls: EvidenceClass; label: string } | null {
  if (!text) return null
  for (const r of RULES) {
    if (r.re.test(text)) return { cls: r.cls, label: r.label }
  }
  return null
}

function validDate(d?: Date | null): Date | null {
  if (!d || isNaN(d.getTime())) return null
  return d
}

function yearsOld(d: Date, now: Date): number {
  return (now.getTime() - d.getTime()) / (365.25 * 24 * 60 * 60 * 1000)
}

/**
 * Clasifica una fuente de forma determinista.
 *
 * Estrategia anti-falsos-positivos:
 *  1. `kind` explícito (vocabulario extendido) tiene prioridad.
 *  2. kind no-científico (encyclopedia/web) → UNCLASSIFIED (nunca evidencia primaria).
 *  3. Se clasifica PRIMERO por título; solo si el título no nombra el diseño
 *     se usa el abstract (evita que menciones a otros estudios en el abstract
 *     contaminen la clase del artículo).
 */
export function classifyEvidence(source: EvidenceSource, now: Date = new Date()): EvidenceResult {
  const title = (source.title || "").trim()
  const excerpt = (source.excerpt || "").trim()
  const kind = (source.kind || "").trim().toLowerCase()

  if (!title && !excerpt) {
    return {
      classification: "UNCLASSIFIED", score: 0, outdated: false, classifiable: false,
      reason: "Sin título ni excerpt: no hay texto para clasificar el diseño del estudio.",
    }
  }

  // 1) kind explícito
  if (kind) {
    if (NON_SCIENCE_KINDS.has(kind)) {
      return {
        classification: "UNCLASSIFIED", score: 0, outdated: false, classifiable: false,
        reason: `kind="${kind}" no es una publicación científica (fuente terciaria/general) — no cuenta como evidencia primaria.`,
      }
    }
    const explicit = kind.startsWith("paper:") ? KIND_CLASS_MAP[kind.slice(6)] : KIND_CLASS_MAP[kind]
    if (explicit) {
      const out = applyOutdated({ classification: explicit, score: EVIDENCE_SCORES[explicit] }, source, now)
      return {
        ...out, classifiable: explicit !== "UNCLASSIFIED",
        reason: `Clase explícita por kind="${kind}".${out.outdated ? " " + outdatedSuffix(source, now) : ""}`,
      }
    }
    // kind="paper" u otro desconocido → seguir con keywords
  }

  // 2) título primero, luego abstract
  const byTitle = classifyText(title)
  const hit = byTitle || classifyText(excerpt)
  const field = byTitle ? "título" : "abstract (excerpt)"

  if (!hit) {
    return {
      classification: "UNCLASSIFIED", score: 0, outdated: false, classifiable: false,
      reason: "Sin marcadores de diseño de estudio en título ni excerpt — UNCLASSIFIED (estar indexado no aporta validez).",
    }
  }

  const applied = applyOutdated({ classification: hit.cls, score: EVIDENCE_SCORES[hit.cls] }, source, now)
  return {
    classification: hit.cls,
    score: applied.score,
    outdated: applied.outdated,
    classifiable: true,
    reason: `Clasificado como ${hit.cls} por ${field} ("${hit.label}").${applied.outdated ? " " + outdatedSuffix(source, now) : ""}`,
  }
}

function applyOutdated(
  base: { classification: EvidenceClass; score: number },
  source: EvidenceSource,
  now: Date
): { classification: EvidenceClass; score: number; outdated: boolean } {
  const d = validDate(source.publishedAt)
  const outdated =
    !!d && OUTDATED_CLASSES.includes(base.classification) && yearsOld(d, now) > OUTDATED_YEARS
  return {
    classification: base.classification,
    score: outdated ? Math.round(base.score * 0.8 * 10) / 10 : base.score,
    outdated,
  }
}

function outdatedSuffix(source: EvidenceSource, now: Date): string {
  const d = validDate(source.publishedAt)
  const y = d ? Math.floor(yearsOld(d, now)) : "?"
  return `Obsoleta: ${y} años > ${OUTDATED_YEARS} → score ×0.8.`
}

// ── Detección de evidencia contradictoria (conservadora) ──────────────────

const NEG_RE =
  /\bno significant( (clinical|statistical))? (difference|improvement|change|effect)\b|\bfailed to (show|demonstrate|improve|achieve|reach)\b|\bineffective\b|\bnot (clinically )?effective\b|\bdid not (improve|reduce|change|differ)\b|\bno evidence of\b/i
const POS_RE =
  /\bsignificantly (improved|reduced|increased|decreased)\b|\bsignificant (improvement|reduction|benefit|difference in)\b|\bsuperior to\b|\bgreater (reduction|improvement)\b|\bproved (clinically )?effective\b/i

export interface ConflictResult {
  detected: boolean
  positives: string[]
  negatives: string[]
  reason: string
}

/**
 * Detecta señales opuestas entre las DOS mejores fuentes clasificables
 * (diseño ≥ observacional, excluye revisiones y no-clasificadas).
 *
 * LIMITACIÓN: es un matcher de frases negación/positivas en abstracts; puede
 * fallar (falso positivo/negativo). Por eso un conflicto SOLO CAPTA la
 * confianza a MEDIUM y fuerza INVESTIGATE — nunca decide solo.
 */
export function detectEvidenceConflict(sources: EvidenceSource[], now: Date = new Date()): ConflictResult {
  const ranked = sources
    .map((s) => ({ s, e: classifyEvidence(s, now) }))
    .filter(
      (x) =>
        x.e.classifiable &&
        ["META_ANALYSIS", "SYSTEMATIC_REVIEW", "RCT", "OBSERVATIONAL"].includes(x.e.classification)
    )
    .sort((a, b) => b.e.score - a.e.score)
    .slice(0, 2)

  const positives: string[] = []
  const negatives: string[] = []
  const perSource: Array<{ title: string; pos: boolean; neg: boolean }> = []
  for (const { s, e } of ranked) {
    const text = `${s.title || ""} ${s.excerpt || ""}`
    const title = s.title || "(sin título)"
    const pos = POS_RE.test(text)
    const neg = NEG_RE.test(text)
    if (pos) positives.push(title)
    if (neg) negatives.push(title)
    perSource.push({ title, pos, neg })
  }
  // La contradicción requiere DOS FUENTES distintas: un solo artículo que
  // menciona resultados opuestos (p.ej. primario vs secundario) no cuenta.
  let detected = false
  for (let i = 0; i < perSource.length && !detected; i++) {
    for (let j = 0; j < perSource.length; j++) {
      if (i !== j && perSource[i].pos && perSource[j].neg) {
        detected = true
        break
      }
    }
  }
  return {
    detected,
    positives,
    negatives,
    reason: detected
      ? `Señales opuestas entre las mejores fuentes clasificables: ${positives.length} positiva(s) vs ${negatives.length} negativa(s).`
      : "Sin señales contradictorias detectables en las mejores fuentes clasificables.",
  }
}
