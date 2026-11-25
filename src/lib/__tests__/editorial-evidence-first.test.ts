import { describe, it, expect } from "vitest"
import {
  buildEvidenceRegistry,
  classifyEvidenceModel,
  extractNumericData,
  extractPopulation,
  extractStudyContext,
  splitSentences,
  REGISTRY_SYSTEM_LIMITATIONS,
  type EvidenceRegistry,
} from "@/lib/editorial/evidence-registry"
import { auditClaims, type ClaimAuditResult } from "@/lib/editorial/claim-audit"
import { buildResearchPacket, type DraftPayload, type ClaimLink } from "@/lib/editorial/content-writer"
import { validateContent } from "@/lib/editorial/content-validator"
import { scoreEditorialOpportunity, type EditorialContext, type TrendSignals } from "@/lib/editorial/scoring"
import { evaluateGap, type GapEvaluation } from "@/lib/editorial/gap"
import { buildContentBrief, type BriefInput, type BriefSource } from "@/lib/editorial/brief"
import { buildCorpusIndex } from "@/lib/editorial/corpus-index"
import { REAL_CORPUS } from "./fixtures/editorial-corpus"
import { E6_REAL_SOURCES, E6_PAYLOAD, E61_PAYLOAD, E62_PAYLOAD } from "./fixtures/editorial-e6-cases"

// ── Helpers ───────────────────────────────────────────────────────────────

function makeBriefInput(sources: BriefSource[], topic = "acné"): BriefInput {
  const gap: GapEvaluation = {
    status: "ANGLE_GAP", topicCoverage: "COVERED", reasons: ["Gap verificado."],
    evidence: { publicItems: [], unpublishedItems: [], guideItems: [], knowledgeItems: [], keywordItems: [] },
    demandSignal: null, saturation: 1, query: { topic },
  }
  const context: EditorialContext = {
    platform: "INSTAGRAM", format: "CAROUSEL", audience: "CONCRETE_CONCERN",
    saasAngle: "ANALYZER", freshness: { kind: "EVERGREEN" }, now: new Date("2026-06-01T00:00:00Z"),
  }
  const trend: TrendSignals = { evidence: 65, confidence: "HIGH", conflict: false, action: "MONITOR", evidenceClass: "RCT" }
  return { gap, context, score: scoreEditorialOpportunity(gap, context, trend), trend, sources, now: new Date("2026-06-01T00:00:00Z") }
}

const registryFor = (briefId: string, topic: string, sources: BriefSource[]): EvidenceRegistry =>
  buildEvidenceRegistry({ briefId, topic, sources })

const SRC68: BriefSource = {
  url: "https://pubmed.ncbi.nlm.nih.gov/60000001/",
  title: "A Randomized Controlled Trial of X for dermatitis",
  publisher: "PubMed", kind: "paper",
  excerpt: "In this randomized controlled trial,68% of patients improved after4 weeks. A survey of adults was also performed.",
  publishedAt: new Date("2026-06-01"),
}
const SRC_PRE: BriefSource = {
  url: "https://pubmed.ncbi.nlm.nih.gov/60000002/",
  title: "Effect of X in an in vitro skin model",
  publisher: "PubMed", kind: "paper",
  excerpt: "In vitro experiments across a cell line showed barrier changes. No human data were collected.",
  publishedAt: new Date("2026-06-01"),
}
const SRC_MIXED: BriefSource = {
  url: "https://pubmed.ncbi.nlm.nih.gov/60000003/",
  title: "Survey of adults with an in vitro arm",
  publisher: "PubMed", kind: "paper",
  excerpt: "A survey of adults was combined with in vitro assays to compare formulations.",
  publishedAt: new Date("2026-06-01"),
}

function draftWith(links: ClaimLink[], over: Partial<DraftPayload> = {}): DraftPayload {
  return {
    format: "CAROUSEL",
    slides: [
      { number: 1, title: "Punto1", text: "Explicación educativa1 para cuidar tu piel con evidencia de fuentes reales.", objective: "ok", visualIdea: "textura" },
      { number: 2, title: "Punto2", text: "Explicación educativa2 para cuidar tu piel con evidencia de fuentes reales.", objective: "ok", visualIdea: "textura" },
      { number: 3, title: "Punto3", text: "Explicación educativa3 para cuidar tu piel con evidencia de fuentes reales.", objective: "ok", visualIdea: "textura" },
    ],
    cta: null,
    claimLinks: links,
    ...over,
  } as DraftPayload
}

const sci = (claim: string, evidenceIds: string[], sourceUrl: string, extra: Partial<ClaimLink> = {}): ClaimLink =>
  ({ claim, evidenceIds, sourceUrl, claimType: "SCIENTIFIC", slideNumber: 1, scope: null, validationStatus: "PENDING", ...extra })

// ── Stage A/B: Evidence Extraction + Registry ─────────────────────────────

describe("Stage A/B — Evidence Registry", () => {
  const reg = () => registryFor("brief-test", "protector solar", E6_REAL_SOURCES)

  it("extrae evidencias literales con IDs estables y trazabilidad completa", () => {
    const r = reg()
    expect(r.evidences.length).toBeGreaterThan(5)
    for (const e of r.evidences) {
      expect(e.evidenceId).toMatch(/^ev-(\d+|s[0-9a-f]{8})-\d+$/)
      expect(r.sourceUrls).toContain(e.sourceUrl)
      expect(e.pmid === null || /^\d+$/.test(e.pmid)).toBe(true)
      const src = E6_REAL_SOURCES.find((s) => s.url === e.sourceUrl)!
      // el hecho es LITERAL: substring del título+abstract de la fuente
      expect(`${src.title} ${src.excerpt}`).toContain(e.factStatement)
      expect(e.supportingExcerpt).toContain(e.factStatement)
      expect(e.scientificTopic).toBe("protector solar")
      expect(e.limitations.length).toBeGreaterThan(0)
    }
    expect(r.briefId).toBe("brief-test")
    expect(r.limitations).toEqual(REGISTRY_SYSTEM_LIMITATIONS)
    expect(r.limitations.join(" ")).toContain("comprensión científica perfecta")
    expect(r.limitations.join(" ")).toContain("evidence_id")
  })

  it("IDs deterministas: dos construcciones idénticas → mismos ids", () => {
    expect(reg().evidences.map((e) => e.evidenceId)).toEqual(reg().evidences.map((e) => e.evidenceId))
  })

  it("población y contexto de estudio literales de las fuentes reales", () => {
    const r = reg()
    const athletes = r.evidences.find((e) => e.pmid === "43048974")
    expect(athletes?.population).toContain("400")
    expect(athletes?.studyContext).toBe("cross-sectional survey")
    const dual = r.evidences.find((e) => e.pmid === "43047305")
    expect(dual?.studyContext).toBe("randomized controlled trial")
    //43047305 no declara población con N → null (no se inventa)
    expect(dual?.population).toBeNull()
  })

  it("modelos experimentales propagados: MIXED / HUMAN / PRECLINICAL / UNKNOWN", () => {
    const r = reg()
    const models = new Set(r.evidences.map((e) => e.evidenceModel))
    expect(models.has("MIXED")).toBe(true) //43047305
    expect(models.has("HUMAN")).toBe(true) //43048974 (survey)
    expect(classifyEvidenceModel(SRC_PRE)).toBe("PRECLINICAL")
    expect(classifyEvidenceModel({ title: "Notas generales", excerpt: "Sin métodos." })).toBe("UNKNOWN")
  })

  it("numericData literal con unidades (percent / plain / celsius)", () => {
    expect(extractNumericData("improved by68% and56.2 units at8 °C")).toEqual([
      { value: 68, raw: "68", unit: "percent" },
      { value: 56.2, raw: "56.2", unit: null },
      { value: 8, raw: "8", unit: "celsius" },
    ])
    const r = reg()
    const withPct = r.evidences.filter((e) => e.numericData.some((n) => n.unit === "percent"))
    expect(withPct.length).toBeGreaterThan(0) // los abstracts reales contienen porcentajes
  })

  it("abstract vacío → extractionStatus INSUFFICIENT con el título como hecho", () => {
    const r = registryFor("brief-test", "x", [{ ...SRC68, excerpt: "" }])
    expect(r.evidences).toHaveLength(1)
    expect(r.evidences[0].extractionStatus).toBe("INSUFFICIENT")
    expect(r.evidences[0].factStatement).toBe(SRC68.title)
  })

  it("fuente sin título ni excerpt → sin evidencias (no se inventa nada)", () => {
    const r = registryFor("brief-test", "x", [{ url: "https://pubmed.ncbi.nlm.nih.gov/70000001/", title: "", excerpt: "" }])
    expect(r.evidences).toHaveLength(0)
  })

  it("extractores conservadores (población/contexto/oraciones)", () => {
    expect(extractPopulation("A total of400 participants in the trial.")).toContain("400")
    expect(extractPopulation("No counts here at all.")).toBeNull()
    expect(extractStudyContext("A double-blind experiment")).toBe("double-blind")
    expect(extractStudyContext("nothing detectable")).toBeNull()
    expect(splitSentences("")).toEqual([])
    expect(splitSentences("Corta. Otra oración con longitud suficiente para ser indexada correctamente aquí.")).toHaveLength(1)
  })

  it("Stage C: el packet contiene el registro y sus evidence_id", () => {
    const brief = buildContentBrief(makeBriefInput(E6_REAL_SOURCES, "protector solar"))
    const packet = buildResearchPacket(brief, E6_REAL_SOURCES)
    expect(packet).toContain("REGISTRO DE EVIDENCIA")
    expect(packet).toContain("ÚNICA FUENTE DE HECHOS")
    expect(packet).toContain("[ev-")
    expect(packet).toContain("evidenceIds")
    expect(packet).toContain("claimType")
    // M3.5.7: etiqueta de bloque agrupado por fuente (antes "hecho (literal):")
    expect(packet).toContain("hecho:")
    expect(packet).toContain("excerpt:")
  })
})

// ── Stage E: Claim Audit ──────────────────────────────────────────────────

describe("Stage E — Claim Audit", () => {
  const brief = buildContentBrief(makeBriefInput([SRC68, SRC_PRE, SRC_MIXED]))
  const registry = () => registryFor(brief.id, brief.identification.topic, [SRC68, SRC_PRE, SRC_MIXED])
  const audit = (links: ClaimLink[], reg = registry()): ClaimAuditResult =>
    auditClaims({ brief, draft: draftWith(links), registry: reg })

  it("claim con evidenceIds + número literal de ESA evidencia → VERIFIED", () => {
    const ev = registry().evidences.find((e) => e.sourceUrl === SRC68.url && e.numericData.some((n) => n.value === 68))!
    expect(ev).toBeDefined()
    const r = audit([sci("El68% de los pacientes mejoró con el tratamiento.", [ev.evidenceId], SRC68.url)])
    expect(r.claimStatuses[0].status).toBe("VERIFIED")
    expect(r.issues).toHaveLength(0)
    expect(r.limitations.join(" ")).toContain("ESTRUCTURAL")
  })

  it("evidence_id inexistente → EVIDENCE_NOT_FOUND BLOCKED", () => {
    const r = audit([sci("Afirmación con id fantasma.", ["ev-99999999-0"], SRC68.url)])
    expect(r.issues.some((i) => i.code === "EVIDENCE_NOT_FOUND" && i.severity === "BLOCKED")).toBe(true)
    expect(r.claimStatuses[0].status).toBe("BLOCKED")
  })

  it("evidencia de OTRO brief → FOREIGN_EVIDENCE BLOCKED", () => {
    const foreign = registryFor("brief-otro", "otro tema", [SRC68])
    const r = audit([sci("Afirmación con registro ajeno.", [foreign.evidences[0].evidenceId], SRC68.url)], foreign)
    expect(r.issues.some((i) => i.code === "FOREIGN_EVIDENCE" && i.severity === "BLOCKED")).toBe(true)
  })

  it("número fabricado (porcentaje inexistente en la evidencia) → FABRICATED_NUMBER BLOCKED", () => {
    const ev = registry().evidences.find((e) => e.sourceUrl === SRC_PRE.url)!
    const r = audit([sci("El97% de los usuarios notó cambios.", [ev.evidenceId], SRC_PRE.url)])
    expect(r.issues.some((i) => i.code === "FABRICATED_NUMBER" && i.severity === "BLOCKED")).toBe(true)
    expect(r.claimStatuses[0].status).toBe("BLOCKED")
  })

  it("número alterado (la evidencia SÍ tiene porcentajes pero distintos) → ALTERED_NUMBER BLOCKED", () => {
    const ev = registry().evidences.find((e) => e.sourceUrl === SRC68.url && e.numericData.some((n) => n.unit === "percent"))!
    const r = audit([sci("El85% de los pacientes mejoró con el tratamiento.", [ev.evidenceId], SRC68.url)])
    expect(r.issues.some((i) => i.code === "ALTERED_NUMBER" && i.severity === "BLOCKED")).toBe(true)
  })

  it("número plain sin respaldo → UNSUPPORTED_NUMBER BLOCKED", () => {
    const ev = registry().evidences.find((e) => e.sourceUrl === SRC_PRE.url)!
    const r = audit([sci("Se observaron42 puntos de mejora en la escala.", [ev.evidenceId], SRC_PRE.url)])
    expect(r.issues.some((i) => i.code === "UNSUPPORTED_NUMBER" && i.severity === "BLOCKED")).toBe(true)
  })

  it("número que SÍ existe en OTRA evidencia pero no en la referenciada → bloqueado (contexto incorrecto)", () => {
    const evPre = registry().evidences.find((e) => e.sourceUrl === SRC_PRE.url)!
    const r = audit([sci("El68% de los pacientes mejoró con el tratamiento.", [evPre.evidenceId], SRC_PRE.url)])
    expect(r.issues.some((i) => (i.code === "FABRICATED_NUMBER" || i.code === "ALTERED_NUMBER") && i.severity === "BLOCKED")).toBe(true)
  })

  it("población: alterada → POPULATION_ALTERED BLOCKED; no declarada → UNVERIFIABLE NEEDS_REVIEW", () => {
    const withPop = registry().evidences.find((e) => e.sourceUrl === SRC_MIXED.url && e.population !== null)!
    expect(withPop.population).toBeTruthy()
    const altered = audit([sci("En500 pacientes se observó mejoría con el tratamiento.", [withPop.evidenceId], SRC_MIXED.url)])
    expect(altered.issues.some((i) => i.code === "POPULATION_ALTERED" && i.severity === "BLOCKED")).toBe(true)

    const noPop = registry().evidences.find((e) => e.sourceUrl === SRC_PRE.url && e.population === null)!
    const unver = audit([sci("En400 pacientes se observó mejoría con el tratamiento.", [noPop.evidenceId], SRC_PRE.url)])
    expect(unver.issues.some((i) => i.code === "POPULATION_UNVERIFIABLE" && i.severity === "NEEDS_REVIEW")).toBe(true)
  })

  it("PRECLINICAL tratado como clínico → PRECLINICAL_AS_CLINICAL NEEDS_REVIEW", () => {
    const ev = registry().evidences.find((e) => e.sourceUrl === SRC_PRE.url)!
    const r = audit([sci("La eficacia demostrada en humanos confirma el resultado del estudio.", [ev.evidenceId], SRC_PRE.url)])
    expect(r.issues.some((i) => i.code === "PRECLINICAL_AS_CLINICAL")).toBe(true)
    expect(r.claimStatuses[0].status).toBe("NEEDS_REVIEW")
  })

  it("MIXED concluyente sin fuente HUMAN → MIXED_AS_CONCLUSIVE NEEDS_REVIEW", () => {
    const ev = registry().evidences.find((e) => e.sourceUrl === SRC_MIXED.url)!
    const r = audit([sci("Los resultados son clínicamente probados en humanos.", [ev.evidenceId], SRC_MIXED.url)])
    expect(r.issues.some((i) => i.code === "MIXED_AS_CONCLUSIVE")).toBe(true)
  })

  it("claimType ausente con evidenceIds → CLAIM_TYPE_MISSING NEEDS_REVIEW", () => {
    const ev = registry().evidences.find((e) => e.sourceUrl === SRC68.url && e.numericData.some((n) => n.value === 68))!
    const noType: ClaimLink = { claim: "El68% de los pacientes mejoró.", evidenceIds: [ev.evidenceId], sourceUrl: SRC68.url }
    const r = audit([noType])
    expect(r.issues.some((i) => i.code === "CLAIM_TYPE_MISSING")).toBe(true)
  })

  it("SCIENTIFIC con texto de consejo → CLAIM_TYPE_MISMATCH NEEDS_REVIEW", () => {
    const ev = registry().evidences.find((e) => e.sourceUrl === SRC68.url && e.numericData.some((n) => n.value === 68))!
    const r = audit([sci("El68% mejoró: reaplicar cada2 h para sostener el resultado.", [ev.evidenceId], SRC68.url)])
    expect(r.issues.some((i) => i.code === "CLAIM_TYPE_MISMATCH")).toBe(true)
  })

  it("GENERAL_ADVICE con contenido médico → MEDICAL_ADVICE NEEDS_REVIEW; benigno → VERIFIED", () => {
    const med = audit([sci("Consulta con un dermatólogo antes de iniciar cualquier tratamiento.", [], SRC68.url, { claimType: "GENERAL_ADVICE" })])
    expect(med.issues.some((i) => i.code === "MEDICAL_ADVICE")).toBe(true)
    expect(med.claimStatuses[0].status).toBe("NEEDS_REVIEW")

    const benign = audit([sci("Reaplicar el protector cada2 horas al estar al sol.", [], SRC68.url, { claimType: "GENERAL_ADVICE" })])
    expect(benign.issues).toHaveLength(0)
    expect(benign.claimStatuses[0].status).toBe("VERIFIED")
  })

  it("payload mixto: claim científico SIN ids → CLAIM_NO_EVIDENCE_MAPPING NEEDS_REVIEW", () => {
    const ev = registry().evidences.find((e) => e.sourceUrl === SRC68.url && e.numericData.some((n) => n.value === 68))!
    const r = audit([
      sci("El68% de los pacientes mejoró.", [ev.evidenceId], SRC68.url),
      { claim: "Afirmación científica sin mapear.", sourceUrl: SRC68.url, claimType: "SCIENTIFIC" },
    ])
    expect(r.issues.some((i) => i.code === "CLAIM_NO_EVIDENCE_MAPPING")).toBe(true)
    expect(r.claimStatuses[1].status).toBe("NEEDS_REVIEW")
  })

  it("claims sin ids en payload LEGACY → estados LEGACY + INFO (compatibilidad)", () => {
    const r = auditClaims({ brief, draft: E6_PAYLOAD, registry: registryFor(brief.id, brief.identification.topic, E6_REAL_SOURCES) })
    expect(r.claimStatuses.length).toBeGreaterThan(0)
    expect(r.claimStatuses.every((c) => c.status === "LEGACY")).toBe(true)
    expect(r.issues.some((i) => i.code === "LEGACY_CLAIM_MAPPING" && i.severity === "INFO")).toBe(true)
    expect(r.limitations.join(" ")).toContain("legacy")
  })
})

// ── Stage E a nivel de slides + repeticiones ──────────────────────────────

describe("Stage E — slides: consejo bajo referencia y números sin respaldo", () => {
  const brief = buildContentBrief(makeBriefInput([SRC68]))
  const reg = () => registryFor(brief.id, brief.identification.topic, [SRC68])
  const auditSlides = (slides: DraftPayload["slides"]) =>
    auditClaims({ brief, draft: draftWith([], { slides }), registry: reg() })

  it("consejo general junto a scientificRef → ADVICE_WITH_STUDY_REF NEEDS_REVIEW", () => {
    const r = auditSlides([
      { number: 1, title: "Consejo", text: "Reaplicar el protector cada2 horas cuando hay sol fuerte durante toda la jornada.", objective: "ok", visualIdea: "v", scientificRef: SRC68.url },
      { number: 2, title: "B", text: "Explicación educativa2 para cuidar tu piel con evidencia de fuentes reales.", objective: "ok", visualIdea: "v" },
      { number: 3, title: "C", text: "Explicación educativa3 para cuidar tu piel con evidencia de fuentes reales.", objective: "ok", visualIdea: "v" },
    ])
    expect(r.issues.some((i) => i.code === "ADVICE_WITH_STUDY_REF")).toBe(true)
  })

  it("número no presente literalmente en la fuente referenciada → SLIDE_NUMBER_UNSUPPORTED NEEDS_REVIEW", () => {
    const r = auditSlides([
      { number: 1, title: "Dato", text: "El estudio midió42 puntos de mejora en la escala dermatológica con el tratamiento.", objective: "ok", visualIdea: "v", scientificRef: SRC68.url },
      { number: 2, title: "B", text: "Explicación educativa2 para cuidar tu piel con evidencia de fuentes reales.", objective: "ok", visualIdea: "v" },
      { number: 3, title: "C", text: "Explicación educativa3 para cuidar tu piel con evidencia de fuentes reales.", objective: "ok", visualIdea: "v" },
    ])
    expect(r.issues.some((i) => i.code === "SLIDE_NUMBER_UNSUPPORTED" && i.detail.includes("42"))).toBe(true)
  })

  it("número SÍ presente en la fuente (68%) → sin issue de slide", () => {
    const r = auditSlides([
      { number: 1, title: "Dato", text: "El estudio midió68% de mejoría en los pacientes con el tratamiento.", objective: "ok", visualIdea: "v", scientificRef: SRC68.url },
      { number: 2, title: "B", text: "Explicación educativa2 para cuidar tu piel con evidencia de fuentes reales.", objective: "ok", visualIdea: "v" },
      { number: 3, title: "C", text: "Explicación educativa3 para cuidar tu piel con evidencia de fuentes reales.", objective: "ok", visualIdea: "v" },
    ])
    expect(r.issues.some((i) => i.code === "SLIDE_NUMBER_UNSUPPORTED")).toBe(false)
  })

  it("misma cifra en3 diapositivas → REPETITIVE_NUMBER NEEDS_REVIEW", () => {
    const base = "Resultado:68% de mejoría en el grupo tratado durante el ensayo."
    const r = auditSlides([
      { number: 1, title: "A", text: base, objective: "ok", visualIdea: "v" },
      { number: 2, title: "B", text: base, objective: "ok", visualIdea: "v" },
      { number: 3, title: "C", text: base, objective: "ok", visualIdea: "v" },
    ])
    expect(r.issues.some((i) => i.code === "REPETITIVE_NUMBER" && i.detail.includes("68"))).toBe(true)
  })
})

// ── Regresión con los casos REALES E6 / E6.1 / E6.2 (sin reconstruir) ────

describe("Regresión real — E6, E6.1 y E6.2 con el pipeline Evidence-First", () => {
  const realBrief = () => {
    const index = buildCorpusIndex(REAL_CORPUS)
    const gap = evaluateGap(index, { topic: "protector solar" })
    const context: EditorialContext = {
      platform: "INSTAGRAM", format: "CAROUSEL", audience: "BEGINNER", saasAngle: "ANALYZER",
      freshness: { kind: "RECENT_RESEARCH", date: new Date("2026-11-16") }, now: new Date(),
    }
    const trend: TrendSignals = { evidence: 51, confidence: "HIGH", conflict: false, action: "MONITOR", evidenceClass: "OBSERVATIONAL" }
    return buildContentBrief({ gap, context, score: scoreEditorialOpportunity(gap, context, trend), trend, sources: E6_REAL_SOURCES, now: new Date() })
  }

  it("E6: fabricado68% sigue BLOCKED + claims LEGACY (sin falsificar ids)", () => {
    const brief = realBrief()
    expect(brief.id).toBe("brief-8bd7937e")
    const v = validateContent({ brief, draft: E6_PAYLOAD, sources: E6_REAL_SOURCES })
    expect(v.status).toBe("BLOCKED")
    const pct = v.issues.find((i) => i.code === "UNSOURCED_PERCENTAGE")
    expect(pct?.severity).toBe("BLOCKED")
    expect(pct?.detail).toContain("68")
    expect(v.claimStatuses?.every((c) => c.status === "LEGACY")).toBe(true)
    expect(v.evidenceLimitations?.length).toBeGreaterThan(0)
  })

  it("E6.1: fabricado100% BLOCKED + absoluto 'ninguno' detectado", () => {
    const brief = realBrief()
    const v = validateContent({ brief, draft: E61_PAYLOAD, sources: E6_REAL_SOURCES })
    expect(v.status).toBe("BLOCKED")
    expect(v.issues.some((i) => i.code === "UNSOURCED_PERCENTAGE" && i.detail.includes("100"))).toBe(true)
    expect(v.issues.some((i) => i.code === "ABSOLUTE_UNVERIFIED")).toBe(true)
    expect(v.claimStatuses?.every((c) => c.status === "LEGACY")).toBe(true)
  })

  it("E6.2:100% fabricado en3 slides + consejo 'cada2h' + claims no alineados", () => {
    const brief = realBrief()
    const v = validateContent({ brief, draft: E62_PAYLOAD, sources: E6_REAL_SOURCES })
    expect(v.status).toBe("BLOCKED")
    //100% fabricado
    expect(v.issues.some((i) => i.code === "UNSOURCED_PERCENTAGE" && i.detail.includes("100"))).toBe(true)
    // repetición de la cifra en3 diapositivas
    expect(v.issues.some((i) => i.code === "REPETITIVE_NUMBER" && i.detail.includes("100"))).toBe(true)
    // consejo de reaplicación junto a la referencia del estudio
    expect(v.issues.some((i) => i.code === "ADVICE_WITH_STUDY_REF")).toBe(true)
    // "cada2 h" sin respaldo literal en la fuente
    expect(v.issues.some((i) => i.code === "SLIDE_NUMBER_UNSUPPORTED" && i.detail.includes("2"))).toBe(true)
    // claims sin anclas → desalineados (compatibilidad M3.5.3)
    expect(v.issues.filter((i) => i.code === "CLAIM_SOURCE_MISALIGNED").length).toBeGreaterThanOrEqual(2)
    // modelo MIXED visible
    expect(v.issues.some((i) => i.code === "EVIDENCE_MODEL" && i.detail.includes("MIXED"))).toBe(true)
    // claims legacy, sin falsificar evidence ids
    expect(v.claimStatuses?.length).toBe(5)
    expect(v.claimStatuses?.every((c) => c.status === "LEGACY")).toBe(true)
    expect(v.claimStatuses?.every((c) => c.evidenceIds.length === 0)).toBe(true)
  })
})
