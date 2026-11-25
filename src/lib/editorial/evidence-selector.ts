/**
 * M3.5.7 — Evidence Selector + Evidence Coverage (determinista, puro).
 *
 * Selecciona el SUBCONJUNTO de evidencias del registro pertinente para los
 * claims del brief, SIN alterar evidencias: la compresión ocurre por
 * SELECCIÓN, nunca truncando excerpts ni modificando hechos.
 *
 * Reglas de relevancia (por claim, ordenadas de más a menos fuerte):
 *   R1 NUMERIC : el claim contiene números que existen literalmente en el numericData
 *   R2 ANCHOR  : el claim contiene anclas neutras (UV/ZnO/50/…) en el hecho
 *   R3 TOPIC   : ≥2 tokens NO genéricos compartidos claim↔hecho
 * Sin coincidencia → la evidencia no respalda ese claim (no se fuerza).
 *
 * Cobertura: qué claims tienen evidencia, qué fuentes/modelos participan,
 * qué se excluyó y por qué. La cobertura es ESTRUCTURAL, nunca validación
 * semántica científica, y jamás aprueba contenido por sí sola.
 */

import {
  neutralAnchors,
  extractNumericData,
  type Evidence,
  type EvidenceModel,
  type EvidenceRegistry,
} from "./evidence-registry"
import { tokenize } from "./corpus-index"
import type { ContentBriefResult } from "./brief"

// ── Términos genéricos (no cuentan como coincidencia TOPIC) ──────────────

const GENERIC_TERMS = new Set([
  "piel", "sol", "solar", "protector", "proteccion", "estudio", "ensayo", "tratamiento",
  "resultado", "resultados", "pacientes", "personas", "grupo", "grupo control", "seguridad",
  "efficacy", "study", "studies", "skin", "sunscreen", "protection", "participants", "patients",
  "applicacion", "aplicar", "usar", "diario", "cuidado", "facial", "producto", "productos",
])

const MODEL_RANK: Record<EvidenceModel, number> = { HUMAN: 0, MIXED: 1, PRECLINICAL: 2, UNKNOWN: 3 }

export interface SelectionOptions {
  /** Máximo de evidencias por claim (default2). */
  maxPerClaim?: number
  /** Máximo de evidencias por fuente (default2 — diversidad sin dominio de un abstract). */
  maxPerSource?: number
  /** Máximo global (default6 — presupuesto de packet compacto M3.5.7). */
  maxTotal?: number
}

export interface SelectedEvidence {
  evidence: Evidence
  /** Claims (índices del brief.scientificPlan.claims) que esta evidencia respalda. */
  supportsClaims: number[]
  rank: 1 | 2 | 3
}

export interface ExcludedEvidence {
  evidenceId: string
  reason: "NOT_RELEVANT_TO_ANY_CLAIM" | "REDUNDANT_DUPLICATE" | "PER_SOURCE_CAP" | "GLOBAL_CAP" | "PER_CLAIM_CAP"
}

export interface EvidenceSelection {
  selected: SelectedEvidence[]
  excluded: ExcludedEvidence[]
  reproducible: string // huella determinista para verificar reproducibilidad
}

/** Tokens NO genéricos compartidos (regla R3). */
function sharedTopicalTokens(a: string, b: string): number {
  const ta = tokenize(a).filter((t) => !GENERIC_TERMS.has(t))
  const tb = new Set(tokenize(b))
  return ta.filter((t) => tb.has(t)).length
}

function evidenceText(e: Evidence): string {
  return `${e.factStatement} ${e.supportingExcerpt}`
}

function anchorIn(text: string, anchors: string[]): string[] {
  const upper = text.toUpperCase()
  return anchors.filter((a) => {
    if (/^\d+(\.\d+)?$/.test(a)) {
      return new RegExp(`(?<!\\d)${a.replace(".", "\\.")}(?!\\d)`).test(text)
    }
    return upper.includes(a.toUpperCase())
  })
}

/** Relevancia de una evidencia para UN claim → rank o null. */
function rankFor(evidence: Evidence, claim: { text: string }): 1 | 2 | 3 | null {
  const claimNumbers = extractNumericData(claim.text).map((n) => n.value)
  const text = evidenceText(evidence)
  // R1 NUMERIC: números del claim presentes literalmente en la evidencia
  if (
    claimNumbers.length > 0 &&
    claimNumbers.some((v) => evidence.numericData.some((d) => Math.abs(d.value - v) < 1e-9))
  ) {
    return 1
  }
  // R2 ANCHOR: anclas neutras del claim presentes en el hecho
  const claimAnchors = neutralAnchors(claim.text)
  if (claimAnchors.length > 0 && anchorIn(text, claimAnchors).length > 0) {
    return 2
  }
  // R3 TOPIC: ≥2 tokens no genéricos compartidos (≥1 si el claim tiene1 solo)
  const claimTokens = tokenize(claim.text).filter((t) => !GENERIC_TERMS.has(t))
  if (claimTokens.length === 0) return null
  const shared = sharedTopicalTokens(claim.text, text)
  const required = Math.min(2, claimTokens.length)
  if (shared >= required) return 3
  return null
}

/**
 * Selector determinista: registry intacto → subconjunto pertinente por claim.
 * Orden por claim (mejor rank primero) → empate por modelo (HUMAN>MIXED>
 * PRECLINICAL>UNKNOWN) → evidence_id (estabilidad). Caps por claim/fuente/
 * global. Duplicados de hecho idéntico → excluidos como redundantes.
 */
export function selectEvidence(
  registry: EvidenceRegistry,
  brief: ContentBriefResult,
  options: SelectionOptions = {}
): EvidenceSelection {
  const maxPerClaim = options.maxPerClaim ?? 2
  const maxPerSource = options.maxPerSource ?? 2
  const maxTotal = options.maxTotal ?? 6

  const claims = brief.scientificPlan.claims.map((c, i) => ({ index: i, text: c.text }))
  const selectionByEvidence = new Map<string, { supports: Set<number>; bestRank: 1 | 2 | 3 }>()

  //1) relevance por claim
  for (const claim of claims) {
    const scored = registry.evidences
      .map((e) => ({ e, rank: rankFor(e, claim) }))
      .filter((x): x is { e: Evidence; rank: 1 | 2 | 3 } => x.rank !== null)
      .sort((a, b) => {
        if (a.rank !== b.rank) return a.rank - b.rank
        const mr = MODEL_RANK[a.e.evidenceModel] - MODEL_RANK[b.e.evidenceModel]
        if (mr !== 0) return mr
        return a.e.evidenceId.localeCompare(b.e.evidenceId)
      })
      .slice(0, maxPerClaim)
    for (const { e, rank } of scored) {
      const cur = selectionByEvidence.get(e.evidenceId)
      if (cur) {
        cur.supports.add(claim.index)
        if (rank < cur.bestRank) cur.bestRank = rank
      } else {
        selectionByEvidence.set(e.evidenceId, { supports: new Set([claim.index]), bestRank: rank })
      }
    }
  }

  //2) orden global estable: mejor rank → modelo → id
  const candidates = [...selectionByEvidence.entries()]
    .map(([id, meta]) => ({ evidence: registry.byId.get(id)!, ...meta }))
    .filter((c) => c.evidence)
    .sort((a, b) => {
      if (a.bestRank !== b.bestRank) return a.bestRank - b.bestRank
      const mr = MODEL_RANK[a.evidence.evidenceModel] - MODEL_RANK[b.evidence.evidenceModel]
      if (mr !== 0) return mr
      return a.evidence.evidenceId.localeCompare(b.evidence.evidenceId)
    })

  const excluded: ExcludedEvidence[] = []
  const selected: SelectedEvidence[] = []
  const seenFacts = new Set<string>()
  const perSource = new Map<string, number>()

  // excluidos por no relevancia (todos los que no casaron con ningún claim)
  const selectedIds = new Set(selectionByEvidence.keys())
  for (const e of registry.evidences) {
    if (!selectedIds.has(e.evidenceId)) {
      excluded.push({ evidenceId: e.evidenceId, reason: "NOT_RELEVANT_TO_ANY_CLAIM" })
    }
  }

  for (const c of candidates) {
    if (selected.length >= maxTotal) {
      excluded.push({ evidenceId: c.evidence.evidenceId, reason: "GLOBAL_CAP" })
      continue
    }
    const factKey = c.evidence.factStatement.toLowerCase().replace(/\s+/g, " ").trim()
    if (seenFacts.has(factKey)) {
      excluded.push({ evidenceId: c.evidence.evidenceId, reason: "REDUNDANT_DUPLICATE" })
      continue
    }
    const srcCount = perSource.get(c.evidence.sourceUrl) || 0
    if (srcCount >= maxPerSource) {
      excluded.push({ evidenceId: c.evidence.evidenceId, reason: "PER_SOURCE_CAP" })
      continue
    }
    seenFacts.add(factKey)
    perSource.set(c.evidence.sourceUrl, srcCount + 1)
    selected.push({ evidence: c.evidence, supportsClaims: [...c.supports].sort((a, b) => a - b), rank: c.bestRank })
  }

  const reproducible = `${registry.registryId}|${selected.map((s) => s.evidence.evidenceId).join(",")}`
  return { selected, excluded, reproducible }
}

// ── Evidence Coverage (estructural, nunca semántica) ──────────────────────

export interface ClaimCoverage {
  claimIndex: number
  claim: string
  supported: boolean
  evidenceIds: string[]
  sourceUrls: string[]
  models: EvidenceModel[]
  limitations: string[]
}

export interface CoverageReport {
  perClaim: ClaimCoverage[]
  sourcesParticipating: string[]
  modelsRepresented: EvidenceModel[]
  limitationsActive: string[]
  excluded: ExcludedEvidence[]
  /** Nota permanente: la cobertura es estructural, no validación científica semántica. */
  structuralOnly: true
}

export function computeEvidenceCoverage(
  registry: EvidenceRegistry,
  brief: ContentBriefResult,
  selection: EvidenceSelection
): CoverageReport {
  const perClaim: ClaimCoverage[] = brief.scientificPlan.claims.map((c, index) => {
    const supporting = selection.selected.filter((s) => s.supportsClaims.includes(index))
    const limitations = [...new Set(supporting.flatMap((s) => s.evidence.limitations))]
    return {
      claimIndex: index,
      claim: c.text,
      supported: supporting.length > 0,
      evidenceIds: supporting.map((s) => s.evidence.evidenceId),
      sourceUrls: [...new Set(supporting.map((s) => s.evidence.sourceUrl))],
      models: [...new Set(supporting.map((s) => s.evidence.evidenceModel))],
      limitations,
    }
  })
  return {
    perClaim,
    sourcesParticipating: [...new Set(selection.selected.map((s) => s.evidence.sourceUrl))],
    modelsRepresented: [...new Set(selection.selected.map((s) => s.evidence.evidenceModel))],
    limitationsActive: [...new Set(selection.selected.flatMap((s) => s.evidence.limitations))],
    excluded: selection.excluded,
    structuralOnly: true,
  }
}
