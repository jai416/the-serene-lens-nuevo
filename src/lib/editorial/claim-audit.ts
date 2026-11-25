/**
 * M3.5.5 — Evidence-First Pipeline · Stage E (Claim Audit) y
 * Stage F (Advice vs Scientific Evidence).
 *
 * FUNCIONAL: puro, determinista, sin LLM, sin red, sin BD.
 *
 * Audita claims contra el Evidence Registry CERRADO:
 *  - existencia y pertenencia de los evidence_id (trazabilidad);
 *  - números fabricados/alterados y población alterada (comparación literal);
 *  - modelos PRECLINICAL/MIXED nunca como eficacia clínica concluyente;
 *  - separación consejo-general vs evidencia científica (claimType).
 *
 * NO resuelve alineación semántica con regex: si no puede garantizarse →
 * NEEDS_REVIEW con LIMITATION explícita. Nunca aprueba solo por existir
 * un evidence_id.
 */

import type { ValidationIssue } from "./content-validator"
import type { DraftPayload } from "./content-writer"
import type { ContentBriefResult } from "./brief"
import {
  buildEvidenceRegistry,
  CLINICAL_ASSERTION_RES,
  type EvidenceRegistry,
  type NumericDatum,
} from "./evidence-registry"

export type ClaimValidationStatus = "VERIFIED" | "NEEDS_REVIEW" | "BLOCKED" | "LEGACY"

export type ClaimType = "SCIENTIFIC" | "GENERAL_ADVICE" | "EDITORIAL" | "PROMOTIONAL" | "CTA"

export interface ClaimStatus {
  index: number
  /** M3.5.10: null cuando el claimLink es malformado (nunca se inventa texto). */
  claim: string | null
  status: ClaimValidationStatus
  evidenceIds: string[]
  claimType: ClaimType | null
  reasons: string[]
}

export interface ClaimAuditResult {
  issues: ValidationIssue[]
  claimStatuses: ClaimStatus[]
  limitations: string[]
}

// ── Patrones (deterministas; NO resuelven semántica) ─────────────────────

/** Consejos generales de skincare. */
const GENERAL_ADVICE_RES = /\breaplic(ar|a|aci[óo]n)\b|\bcada \d+\s*h\b|\busa (protector|ropa|sombra|limpiador)|\bcombina con (ropa|sombra)|\baplicaci[óo]n generosa|\bprotege(t)? (del|contra) el sol|\bhidr[áa]tate\b|\blleva ropa\b/i

/** Consejos que requieren respaldo médico/científico. */
const MEDICAL_ADVICE_RES = /\btratamiento m[ée]dico\b|\bdosis\b|\bmedicamento\b|\bantib[iói]tico\b|\brecet(ar|a|ado)\b|\bconsulta con (un|una) dermat[óo]log|\benfermedad\b|\bdiagn[óo]stic/i

/** Conteo poblacional dentro de un claim ("a400 atletas", "en100 pacientes"). */
function claimPopulationCount(claim: string): number | null {
  const m = claim.match(/\b(?:a|en|de|among|in)\s*(\d{1,4})\s+(?:atletas|pacientes|participantes|personas|adultos|sujetos|volunteers|patients|participants|subjects|athletes|adults)\b/i)
  return m ? Number(m[1]) : null
}

/** M3.5.11 Fase C: conteos poblacionales DECLARADOS en un scope
 *  ("400 atletas de resistencia", "60 pacientes"). Solo números junto a
 *  palabras de población: no confunde "10 h/semana" con población. */
function scopePopulationCounts(scope: string): number[] {
  const out: number[] = []
  const re = /\b(\d{1,4})\s+(?:de\s+)?(?:atletas|pacientes|participantes|personas|adultos|sujetos|volunteers|patients|participants|subjects|athletes|adults)\b/gi
  for (const m of scope.matchAll(re)) out.push(Number(m[1]))
  return [...new Set(out)]
}

/**
 * M3.5.13 Fase A — separación LÉXICA de proposiciones de un claim compuesto.
 * Detecta conectores/boundaries (`,;`, conectores causales/contrastivos) con
 * proposiciones mínimas de15 chars. NO es separación semántica: la
 * correspondencia proposición↔evidencia numérica se audita por números
 * literales y la semántica queda siempre para revisión humana (fail-closed).
 * Devuelve [] cuando el claim es de UNA sola proposición.
 */
export function splitClaimPropositions(claim: string): string[] {
  const cleaned = (claim || "").replace(/\.\s*$/, "") // punto final no separa
  const parts = cleaned
    .split(/;|\s+(?:y|o|pero|mientras que|por lo que|además|ya que|lo que|con lo que)\s+/i)
    .map((p) => p.trim().replace(/^,|,$/g, ""))
    .filter((p) => p.length >= 15)
  return parts.length >= 2 ? parts : []
}

interface NumericMention {
  value: number
  unit: "percent" | "hours" | null
}

/** Menciones numéricas del claim con unidad (percent/hours/plain). */
function extractMentions(text: string): NumericMention[] {
  const out: NumericMention[] = []
  const re = /(?<!\d)(?<!\d[.,])(\d+(?:[.,]\d+)?)\s*(%|h(?![a-zá-úéíóú]))?/g
  for (const m of (text || "").matchAll(re)) {
    const value = Number(m[1].replace(",", "."))
    if (!Number.isFinite(value)) continue
    if (value >= 1900 && value <= 2100 && !m[2]) continue // años: no son resultado
    const suffix = m[2] || ""
    out.push({ value, unit: suffix === "%" ? "percent" : suffix === "h" ? "hours" : null })
  }
  return out
}

function dataHasEqual(data: NumericDatum[], value: number, unit: "percent" | "hours" | null): boolean {
  return data.some((d) => Math.abs(d.value - value) < 1e-9 && (unit === null || d.unit === unit))
}

function dataHasUnit(data: NumericDatum[], unit: "percent" | "hours"): boolean {
  return data.some((d) => d.unit === unit)
}

const issue = (code: string, severity: ValidationIssue["severity"], detail: string): ValidationIssue => ({ code, severity, detail })

// ── M3.5.10: validación defensiva de forma ────────────────────────────────
// Reproduce el incidente M3.5.9 (claimLink sin campo `claim` → TypeError en
// claimPopulationCount). Un link malformado genera un issue ESTRUCTURADO y un
// estado BLOCKED: nunca una excepción y nunca aprobación por omisión.

const CLAIM_TYPE_VALUES: readonly string[] = ["SCIENTIFIC", "GENERAL_ADVICE", "EDITORIAL", "PROMOTIONAL", "CTA"]

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

interface ShapeError {
  field: string
  reason: string
}

/** Forma de un claimLink. null = válido. No rellena huecos: reporta la ausencia. */
function linkShapeError(raw: unknown): ShapeError | null {
  if (!isRecord(raw)) {
    return { field: "claimLinks[]", reason: `elemento no es un objeto (tipo ${raw === null ? "null" : Array.isArray(raw) ? "array" : typeof raw})` }
  }
  if (!("claim" in raw) || raw.claim === undefined) return { field: "claim", reason: "campo claim ausente" }
  if (raw.claim === null) return { field: "claim", reason: "claim es null" }
  if (typeof raw.claim !== "string") return { field: "claim", reason: `claim de tipo incorrecto (${typeof raw.claim})` }
  if (raw.claim.trim() === "") return { field: "claim", reason: "claim vacío" }
  if (raw.evidenceIds !== undefined && raw.evidenceIds !== null) {
    if (!Array.isArray(raw.evidenceIds)) return { field: "evidenceIds", reason: `evidenceIds de tipo incorrecto (${typeof raw.evidenceIds})` }
    for (let i = 0; i < raw.evidenceIds.length; i++) {
      if (typeof raw.evidenceIds[i] !== "string") return { field: `evidenceIds[${i}]`, reason: `evidence_id de tipo incorrecto (${typeof raw.evidenceIds[i]})` }
    }
  }
  if (raw.claimType !== undefined && raw.claimType !== null && (typeof raw.claimType !== "string" || !CLAIM_TYPE_VALUES.includes(raw.claimType))) {
    return { field: "claimType", reason: `claimType inválido (${String(raw.claimType).slice(0, 40)})` }
  }
  if (raw.slideNumber !== undefined && raw.slideNumber !== null) {
    const sn = raw.slideNumber
    if (typeof sn !== "number" || !Number.isInteger(sn) || sn < 1) {
      return { field: "slideNumber", reason: `slideNumber inválido (${String(sn).slice(0, 40)})` }
    }
  }
  return null
}

function malformedLinkIssue(index: number, shape: ShapeError): ValidationIssue {
  return {
    code: "MALFORMED_CLAIM_LINK",
    severity: "BLOCKED",
    detail: `claimLink #${index} malformado (${shape.field}): ${shape.reason}. No se audita ni se aprueba.`,
    claimLinkIndex: index,
    field: shape.field,
    reason: shape.reason,
    claimStatus: "BLOCKED",
  }
}

// ── Stage E: auditoría de claims ──────────────────────────────────────────

export function auditClaims(args: {
  brief: ContentBriefResult
  draft: DraftPayload
  registry: EvidenceRegistry
}): ClaimAuditResult {
  const { brief, registry } = args
  const draftAny = (args.draft ?? null) as unknown as Record<string, unknown> | null
  const issues: ValidationIssue[] = []
  const claimStatuses: ClaimStatus[] = []
  const limitations: string[] = []

  //── Contenedor claimLinks (M3.5.10): ausente → limitación explícita;
  //   tipo inválido → issue BLOCKED. Nunca se asume un array inexistente. ──
  const rawLinks = draftAny?.claimLinks
  let links: unknown[] = []
  if (rawLinks === undefined || rawLinks === null) {
    limitations.push("claimLinks ausente en el payload: no hay claims que auditar (nada se aprueba por omisión).")
  } else if (!Array.isArray(rawLinks)) {
    issues.push({
      code: "MALFORMED_CLAIM_LINKS",
      severity: "BLOCKED",
      detail: `claimLinks de tipo incorrecto (${typeof rawLinks}): se esperaba un array de claimLinks.`,
      field: "claimLinks",
      reason: `tipo ${typeof rawLinks}`,
    })
  } else {
    links = rawLinks
  }

  // Trazabilidad: el registro debe pertenecer a este brief
  if (registry.briefId !== brief.id) {
    issues.push(issue("FOREIGN_EVIDENCE", "BLOCKED", `Registro de evidencia perteneciente a otro brief (${registry.briefId} ≠ ${brief.id}).`))
  }

  const anyWithIds = links.some((l) => isRecord(l) && Array.isArray(l.evidenceIds) && l.evidenceIds.length > 0)
  let legacyClaimCount = 0

  links.forEach((rawLink, index) => {
    //── Gate de forma (M3.5.10): malformado → issue estructurado + BLOCKED ──
    const shape = linkShapeError(rawLink)
    if (shape) {
      issues.push(malformedLinkIssue(index, shape))
      // Si el campo claim existe como string (aunque esté vacío) se conserva
      // el valor REAL; si no existe o no es string → null (nunca se inventa).
      const realClaim =
        isRecord(rawLink) && typeof rawLink.claim === "string" ? (rawLink.claim as string) : null
      claimStatuses.push({
        index,
        claim: realClaim,
        status: "BLOCKED",
        evidenceIds: [],
        claimType: null,
        reasons: [`claimLink malformado (${shape.field}): ${shape.reason}`],
      })
      return
    }
    const link = rawLink as { claim: string; evidenceIds?: string[]; claimType?: ClaimType | null; scope?: string | null }
    const ids: string[] = link.evidenceIds ?? []
    const reasons: string[] = []

    //── M3.5.13 Fase A: claim compuesto (separación LÉXICA, no semántica) ──
    const propositions = splitClaimPropositions(link.claim)
    const isCompound = propositions.length >= 2
    if (isCompound) {
      const withoutNumeric = propositions.filter((p) => extractMentions(p).length === 0)
      issues.push({
        code: "COMPOUND_CLAIM",
        severity: "NEEDS_REVIEW",
        detail: `claimLink #${index}: claim compuesto con ${propositions.length} proposiciones independientes (separación léxica). ${withoutNumeric.length} sin cifras verificables: su respaldo requiere revisión humana proposición por proposición.`,
        claimLinkIndex: index,
        field: "claim",
        reason: `${propositions.length} proposiciones detectadas (léxico); correspondencia semántica = revisión humana`,
        claimStatus: "NEEDS_REVIEW",
      })
    }

    //── Adaptador de compatibilidad: payloads históricos sin evidenceIds ──
    if (ids.length === 0) {
      const ctype = link.claimType ?? null
      // Stage F: los tipos no científicos NO requieren evidencia
      if (ctype && ctype !== "SCIENTIFIC") {
        let st: ClaimValidationStatus = "VERIFIED"
        if (ctype === "GENERAL_ADVICE" && MEDICAL_ADVICE_RES.test(link.claim || "")) {
          issues.push(issue("MEDICAL_ADVICE", "NEEDS_REVIEW", `Consejo GENERAL_ADVICE con contenido médico: requiere respaldo científico/revisión. "${(link.claim || "").slice(0, 60)}…".`))
          st = "NEEDS_REVIEW"
          reasons.push("consejo médico sin respaldo")
        } else {
          reasons.push(`tipo ${ctype}: no requiere evidencia científica (Stage F).`)
        }
        if (isCompound && st === "VERIFIED") {
          st = "NEEDS_REVIEW"
          reasons.push("claim compuesto: evaluar cada proposición por separado (revisión humana)")
        }
        claimStatuses.push({ index, claim: link.claim, status: st, evidenceIds: [], claimType: ctype, reasons })
        return
      }
      if (anyWithIds) {
        // payload mixto: los claims científicos nuevos DEBEN mapear evidencia
        issues.push(issue("CLAIM_NO_EVIDENCE_MAPPING", "NEEDS_REVIEW", `Claim sin mapeo a evidencia: "${(link.claim || "").slice(0, 60)}…".`))
        claimStatuses.push({ index, claim: link.claim, status: "NEEDS_REVIEW", evidenceIds: [], claimType: ctype, reasons: ["Sin evidenceIds en un payload con claims mapeados."] })
      } else {
        // payload LEGACY (E6/E6.1/E6.2): sin ids → no se falsifican; los
        // guards existentes (numéricos/anchors) siguen gobernando.
        legacyClaimCount++
        reasons.push("Payload legacy sin evidenceIds: audit estructural no aplicable; rigen los guards numéricos y de anclas existentes.")
        claimStatuses.push({ index, claim: link.claim, status: "LEGACY", evidenceIds: [], claimType: ctype, reasons })
      }
      return
    }

    let status: ClaimValidationStatus = "VERIFIED"

    //1) existencia y pertenencia
    const evs = []
    for (const id of ids) {
      const ev = registry.byId.get(id)
      if (!ev) {
        issues.push(issue("EVIDENCE_NOT_FOUND", "BLOCKED", `Claim referencia evidence_id inexistente "${id}": "${(link.claim || "").slice(0, 50)}…".`))
        status = "BLOCKED"
        reasons.push(`evidence_id inexistente: ${id}`)
        continue
      }
      if (!registry.sourceUrls.includes(ev.sourceUrl)) {
        issues.push(issue("FOREIGN_EVIDENCE", "BLOCKED", `Evidencia ${id} procede de una fuente fuera del brief: ${ev.sourceUrl}.`))
        status = "BLOCKED"
        reasons.push(`fuente ajena: ${ev.sourceUrl}`)
        continue
      }
      evs.push(ev)
    }
    if (evs.length === 0) {
      claimStatuses.push({ index, claim: link.claim, status: "BLOCKED", evidenceIds: ids, claimType: link.claimType ?? null, reasons })
      return
    }

    //2) población: si el claim afirma un conteo, la evidencia debe declararlo
    const popCount = claimPopulationCount(link.claim)
    if (popCount !== null) {
      const declared = evs.filter((e) => e.population && e.population.includes(String(popCount)))
      if (declared.length > 0) {
        reasons.push(`población ${popCount} verificada en evidencia literal`)
      } else if (evs.every((e) => e.population === null)) {
        issues.push(issue("POPULATION_UNVERIFIABLE", "NEEDS_REVIEW", `Claim con población "${popCount}" pero la(s) evidencia(s) no declaran población: verificar.`))
        status = status === "BLOCKED" ? "BLOCKED" : "NEEDS_REVIEW"
        reasons.push("población no verificable en la fuente")
      } else {
        issues.push(issue("POPULATION_ALTERED", "BLOCKED", `Población alterada: claim "${popCount}" no coincide con la población literal de la evidencia.`))
        status = "BLOCKED"
        reasons.push("población alterada")
      }
    }

    //── M3.5.11 Fase C: el scope DECLARADO limita el claim ──
    // (coherencia numérica estructural; el scope es metadata del modelo y NO
    //  sirve para auto-validar: solo detecta que el claim excede su alcance)
    if (popCount !== null && typeof link.scope === "string" && link.scope.trim() !== "") {
      const scopeCounts = scopePopulationCounts(link.scope)
      if (scopeCounts.length > 0 && !scopeCounts.includes(popCount)) {
        issues.push({
          code: "SCOPE_MISMATCH",
          severity: "BLOCKED",
          detail: `Claim afirma población ${popCount} pero el scope declarado la limita a ${scopeCounts.join(", ")}: el claim excede el alcance de la evidencia.`,
          claimLinkIndex: index,
          field: "scope",
          reason: `claim=${popCount} fuera del scope (${scopeCounts.join(", ")})`,
          claimStatus: "BLOCKED",
        })
        status = "BLOCKED"
        reasons.push(`claim excede el scope (claim=${popCount}, scope=${scopeCounts.join(",")})`)
      } else if (scopeCounts.includes(popCount)) {
        reasons.push(`población ${popCount} coherente con el scope declarado`)
      }
    }

    //3) números: solo contra la evidencia referenciada (nunca cruzada)
    const mentionCount = claimPopulationCount(link.claim)
    for (const m of extractMentions(link.claim)) {
      if (mentionCount !== null && m.value === mentionCount && m.unit === null) continue // ya validado como población
      const supported = evs.some((e) => dataHasEqual(e.numericData, m.value, m.unit))
      if (supported) {
        reasons.push(`número ${m.value}${m.unit === "percent" ? "%" : m.unit === "hours" ? "h" : ""} presente literalmente en la evidencia`)
        continue
      }
      if (m.unit === "percent") {
        const anyPercent = evs.some((e) => dataHasUnit(e.numericData, "percent"))
        if (anyPercent) {
          issues.push(issue("ALTERED_NUMBER", "BLOCKED", `Número alterado: ${m.value}% no coincide con los porcentajes literales de la evidencia referenciada.`))
          status = "BLOCKED"
          reasons.push(`porcentaje alterado: ${m.value}`)
        } else {
          issues.push(issue("FABRICATED_NUMBER", "BLOCKED", `Número fabricado: la evidencia referenciada no contiene ${m.value}% (ni ningún porcentaje).`))
          status = "BLOCKED"
          reasons.push(`porcentaje fabricado: ${m.value}`)
        }
      } else if (m.unit === "hours") {
        issues.push(issue("FABRICATED_NUMBER", "BLOCKED", `Número fabricado: la evidencia no declara ${m.value} horas.`))
        status = "BLOCKED"
        reasons.push(`horas fabricadas: ${m.value}`)
      } else {
        issues.push(issue("UNSUPPORTED_NUMBER", "BLOCKED", `Número ${m.value} sin respaldo literal en la evidencia referenciada.`))
        status = "BLOCKED"
        reasons.push(`número sin respaldo: ${m.value}`)
      }
    }

    //4) modelos: PRECLINICAL/MIXED nunca como eficacia clínica concluyente
    const models = evs.map((e) => e.evidenceModel)
    const hasHuman = models.includes("HUMAN")
    const clinicalClaim = CLINICAL_ASSERTION_RES.some((re) => re.test(link.claim || ""))
    if (clinicalClaim && !hasHuman && models.every((m) => m === "PRECLINICAL")) {
      issues.push(issue("PRECLINICAL_AS_CLINICAL", "NEEDS_REVIEW", `Claim clínico apoyado solo en evidencia PRECLINICAL: "${(link.claim || "").slice(0, 60)}…".`))
      status = status === "BLOCKED" ? "BLOCKED" : "NEEDS_REVIEW"
      reasons.push("preclínico tratado como clínico")
    } else if (clinicalClaim && !hasHuman && models.includes("MIXED")) {
      issues.push(issue("MIXED_AS_CONCLUSIVE", "NEEDS_REVIEW", `Claim concluyente apoyado en evidencia MIXED sin fuente HUMAN: separar resultados por modelo.`))
      status = status === "BLOCKED" ? "BLOCKED" : "NEEDS_REVIEW"
      reasons.push("mixed tratado como concluyente")
    }

    //5) Stage F: tipado consejo vs ciencia
    const claimType = link.claimType ?? null
    if (!claimType) {
      issues.push(issue("CLAIM_TYPE_MISSING", "NEEDS_REVIEW", `Claim sin claimType (SCIENTIFIC|GENERAL_ADVICE|EDITORIAL|PROMOTIONAL|CTA): "${(link.claim || "").slice(0, 50)}…".`))
      status = status === "BLOCKED" ? "BLOCKED" : "NEEDS_REVIEW"
      reasons.push("claimType ausente")
    } else if (claimType === "SCIENTIFIC" && GENERAL_ADVICE_RES.test(link.claim || "")) {
      issues.push(issue("CLAIM_TYPE_MISMATCH", "NEEDS_REVIEW", `Claim de tipo SCIENTIFIC contiene consejo general: reclasificar como GENERAL_ADVICE. "${(link.claim || "").slice(0, 60)}…".`))
      status = status === "BLOCKED" ? "BLOCKED" : "NEEDS_REVIEW"
      reasons.push("consejo general tipado como científico")
    } else if (claimType === "GENERAL_ADVICE" && MEDICAL_ADVICE_RES.test(link.claim || "")) {
      issues.push(issue("MEDICAL_ADVICE", "NEEDS_REVIEW", `Consejo GENERAL_ADVICE con contenido médico: requiere respaldo científico/revisión. "${(link.claim || "").slice(0, 60)}…".`))
      status = status === "BLOCKED" ? "BLOCKED" : "NEEDS_REVIEW"
      reasons.push("consejo médico sin respaldo")
    }

    if (status === "VERIFIED") {
      limitations.push(`Claim "${(link.claim || "").slice(0, 50)}…": verificación ESTRUCTURAL únicamente (ids, números, población, modelo) — la relación semántica claim↔evidencia NO está garantizada.`)
      reasons.push("verificación estructural completa (la semántica queda para revisión humana)")
    }

    //── M3.5.13 Fase A: un claim compuesto NUNCA se aprueba como VERIFIED ──
    if (isCompound) {
      if (status === "VERIFIED") {
        status = "NEEDS_REVIEW"
        reasons.push("claim compuesto: el respaldo debe evaluarse proposición por proposición (revisión humana)")
      }
      limitations.push(
        `Claim compuesto #${index}: ${propositions.length} proposiciones detectadas léxicamente; el respaldo numérico se audita por número literal y la correspondencia semántica proposición↔evidencia queda para revisión humana.`
      )
    }

    claimStatuses.push({ index, claim: link.claim, status, evidenceIds: ids, claimType, reasons })
  })

  //── Slides validados en forma (M3.5.10) antes de recorrerlos ──
  const rawSlides = draftAny?.slides
  const validSlides: { number: number; text: string; scientificRef: string }[] = []
  if (rawSlides !== undefined && rawSlides !== null) {
    if (!Array.isArray(rawSlides)) {
      issues.push({
        code: "MALFORMED_SLIDES",
        severity: "BLOCKED",
        detail: `slides de tipo incorrecto (${typeof rawSlides}): se esperaba un array.`,
        field: "slides",
        reason: `tipo ${typeof rawSlides}`,
      })
    } else {
      rawSlides.forEach((rawSlide, i) => {
        if (!isRecord(rawSlide)) {
          issues.push({
            code: "MALFORMED_SLIDE",
            severity: "BLOCKED",
            detail: `slide #${i} malformado: no es un objeto (tipo ${rawSlide === null ? "null" : typeof rawSlide}).`,
            field: `slides[${i}]`,
            reason: `tipo ${rawSlide === null ? "null" : typeof rawSlide}`,
          })
          return
        }
        const numOk = typeof rawSlide.number === "number" && Number.isInteger(rawSlide.number) && rawSlide.number >= 1
        const textOk = rawSlide.text === undefined || rawSlide.text === null || typeof rawSlide.text === "string"
        const refOk = rawSlide.scientificRef === undefined || rawSlide.scientificRef === null || typeof rawSlide.scientificRef === "string"
        if (!numOk || !textOk || !refOk) {
          const field = !numOk ? "number" : !textOk ? "text" : "scientificRef"
          const reason = !numOk
            ? `número de slide inválido (${String(rawSlide.number).slice(0, 40)})`
            : !textOk
              ? `text de tipo incorrecto (${typeof rawSlide.text})`
              : `scientificRef de tipo incorrecto (${typeof rawSlide.scientificRef})`
          issues.push({
            code: "MALFORMED_SLIDE",
            severity: "BLOCKED",
            detail: `slide ${numOk ? `#${rawSlide.number}` : `#${i}`} malformado (${field}): ${reason}.`,
            slideNumber: numOk ? (rawSlide.number as number) : undefined,
            field,
            reason,
          })
          return
        }
        validSlides.push({
          number: rawSlide.number as number,
          text: (rawSlide.text as string) ?? "",
          scientificRef: (rawSlide.scientificRef as string) ?? "",
        })
      })
    }
  }

  //── Stage E a nivel de payload: repetición innecesaria de datos ──
  const slideNumbers = new Map<number, Set<number>>()
  for (const s of validSlides) {
    for (const m of extractMentions(s.text || "")) {
      const set = slideNumbers.get(m.value) || new Set<number>()
      set.add(s.number)
      slideNumbers.set(m.value, set)
    }
  }
  for (const [value, slidesSet] of slideNumbers) {
    if (slidesSet.size >= 3) {
      issues.push(issue("REPETITIVE_NUMBER", "NEEDS_REVIEW", `La cifra ${value} se repite en ${slidesSet.size} diapositivas: reducir repetición innecesaria.`))
    }
  }

  //── Stage E/F a nivel de slide: consejo bajo referencia + números sin respaldo ──
  for (const s of validSlides) {
    const refUrl = (s.scientificRef || "").match(/https?:\/\/\S+/)?.[0]
    if (!refUrl) continue
    const srcData: NumericDatum[] = registry.evidences.filter((e) => e.sourceUrl === refUrl).flatMap((e) => e.numericData)
    const text = s.text || ""
    if (GENERAL_ADVICE_RES.test(text)) {
      issues.push(issue("ADVICE_WITH_STUDY_REF", "NEEDS_REVIEW", `Diapositiva ${s.number}: consejo general junto a referencia de estudio (${refUrl}) — el lector puede atribuirlo al estudio.`))
    }
    // números no-% (los % ya los cubre UNSOURCED_PERCENTAGE)
    for (const m of extractMentions(text)) {
      if (m.unit === "percent") continue
      if (m.value >= 1900 && m.value <= 2100) continue
      if (!dataHasEqual(srcData, m.value, m.unit)) {
        issues.push(issue("SLIDE_NUMBER_UNSUPPORTED", "NEEDS_REVIEW", `Diapositiva ${s.number}: número ${m.value}${m.unit === "hours" ? "h" : ""} no presente literalmente en la fuente referenciada (${refUrl}).`))
      }
    }
  }

  if (legacyClaimCount > 0) {
    issues.push(issue("LEGACY_CLAIM_MAPPING", "INFO", "Payload sin evidenceIds (compatibilidad legacy): el audit estructural de claims no aplica; gobiernan los guards numéricos y de anclas existentes."))
    limitations.push("Claims legacy sin evidenceIds: trazabilidad claim→evidencia no verificable en este payload.")
  }

  return { issues, claimStatuses, limitations: Array.from(new Set(limitations)) }
}

/** Helper reutilizado por validateContent para construir el registro. */
export { buildEvidenceRegistry }
