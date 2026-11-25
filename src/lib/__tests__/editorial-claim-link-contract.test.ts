import { describe, it, expect } from "vitest"
import { checkClaimLinkContract, assertClaimLinkContract } from "@/lib/editorial/claim-link-contract"
import { auditClaims } from "@/lib/editorial/claim-audit"
import { buildEvidenceRegistry, type BriefSource } from "@/lib/editorial/evidence-registry"
import { buildContentBrief, type BriefInput } from "@/lib/editorial/brief"
import { scoreEditorialOpportunity, type EditorialContext, type TrendSignals } from "@/lib/editorial/scoring"
import { evaluateGap, type GapEvaluation } from "@/lib/editorial/gap"
import type { DraftPayload } from "@/lib/editorial/content-writer"

// ── Fase B: contrato estructural de claimLinks (respuesta del modelo) ─────

const validLink = {
  claim: "El68% de los pacientes mejoró tras4 semanas.",
  evidenceIds: ["ev-11111111-0"],
  claimType: "SCIENTIFIC",
  slideNumber: 1,
  scope: "400 pacientes en el ensayo",
  sourceUrl: "https://pubmed.ncbi.nlm.nih.gov/11111111/",
}
const draftWith = (links: unknown, slides?: unknown) => ({ format: "CAROUSEL", slides: slides ?? [{ number: 1, text: "x" }], claimLinks: links })

describe("Contrato claimLinks — campos obligatorios sin defaults", () => {
  it("claimLink COMPLETO válido → ok (compatibilidad con el formato nuevo)", () => {
    const r = checkClaimLinkContract(draftWith([validLink]))
    expect(r.ok).toBe(true)
    expect(r.issues).toHaveLength(0)
    expect(() => assertClaimLinkContract(draftWith([validLink]))).not.toThrow()
  })

  it("claim ausente → BLOCKED con índice y campo (el incidente M3.5.9)", () => {
    const { claim: _omitted, ...withoutClaim } = validLink
    const r = checkClaimLinkContract(draftWith([withoutClaim]))
    expect(r.ok).toBe(false)
    const issue = r.issues.find((i) => i.field === "claim")
    expect(issue?.index).toBe(0)
    expect(issue?.severity).toBe("BLOCKED")
    expect(issue?.code).toBe("SCHEMA_INVALID_CLAIM_LINK")
    expect(() => assertClaimLinkContract(draftWith([withoutClaim]))).toThrow(/claimLinks/)
  })

  it("claim null / vacío / numérico → BLOCKED (nunca se deriva del slide)", () => {
    for (const bad of [null, "", "   ", 123, {}, []]) {
      const r = checkClaimLinkContract(draftWith([{ ...validLink, claim: bad }]))
      expect(r.ok, `claim=${JSON.stringify(bad)}`).toBe(false)
      expect(r.issues.some((i) => i.field === "claim")).toBe(true)
    }
  })

  it("evidenceIds ausente o vacío en SCIENTIFIC → BLOCKED (sin trazabilidad)", () => {
    for (const bad of [undefined, []]) {
      const r = checkClaimLinkContract(draftWith([{ ...validLink, evidenceIds: bad }]))
      expect(r.ok).toBe(false)
      expect(r.issues.some((i) => i.field === "evidenceIds")).toBe(true)
    }
  })

  it("evidenceIds con tipos inválidos → BLOCKED", () => {
    const r = checkClaimLinkContract(draftWith([{ ...validLink, evidenceIds: ["ev-ok", 123, null] }]))
    expect(r.ok).toBe(false)
    expect(r.issues.some((i) => i.field === "evidenceIds")).toBe(true)
  })

  it("claimType desconocido → BLOCKED", () => {
    const r = checkClaimLinkContract(draftWith([{ ...validLink, claimType: "MAGIC" }]))
    expect(r.ok).toBe(false)
    expect(r.issues.some((i) => i.field === "claimType")).toBe(true)
  })

  it("slideNumber inválido (0, negativo, string) → BLOCKED", () => {
    for (const bad of [0, -1, "one", 1.5]) {
      const r = checkClaimLinkContract(draftWith([{ ...validLink, slideNumber: bad }]))
      expect(r.ok, `slideNumber=${JSON.stringify(bad)}`).toBe(false)
      expect(r.issues.some((i) => i.field === "slideNumber")).toBe(true)
    }
  })

  it("slideNumber que NO corresponde a ningún slide → BLOCKED (consistencia)", () => {
    const r = checkClaimLinkContract(draftWith([{ ...validLink, slideNumber: 9 }], [{ number: 1, text: "x" }, { number: 2, text: "y" }]))
    expect(r.ok).toBe(false)
    expect(r.issues.some((i) => i.field === "slideNumber" && i.reason.includes("no corresponde"))).toBe(true)
  })

  it("scope vacío o sourceUrl sin http(s) → BLOCKED", () => {
    expect(checkClaimLinkContract(draftWith([{ ...validLink, scope: "" }])).issues.some((i) => i.field === "scope")).toBe(true)
    expect(checkClaimLinkContract(draftWith([{ ...validLink, sourceUrl: "ftp://x" }])).issues.some((i) => i.field === "sourceUrl")).toBe(true)
  })

  it("objeto parcial ({}) → BLOCKED en todos los campos requeridos", () => {
    const r = checkClaimLinkContract(draftWith([{}]))
    expect(r.ok).toBe(false)
    const fields = r.issues.map((i) => i.field)
    expect(fields).toContain("claim")
    expect(fields).toContain("slideNumber")
    expect(fields).toContain("scope")
    expect(fields).toContain("sourceUrl")
  })

  it("elementos no-objeto y claimLinks no-array → BLOCKED estructurado", () => {
    expect(checkClaimLinkContract(draftWith([null])).issues.some((i) => i.field === "claimLinks[]")).toBe(true)
    expect(checkClaimLinkContract(draftWith("hola")).issues.some((i) => i.field === "claimLinks")).toBe(true)
    expect(checkClaimLinkContract({ format: "CAROUSEL" }).issues.some((i) => i.field === "claimLinks" && i.reason.includes("ausente"))).toBe(true)
    expect(checkClaimLinkContract(null).ok).toBe(false) // draft no-objeto
  })

  it("campos inesperados → BLOCKED (el contrato no se amplía)", () => {
    const r = checkClaimLinkContract(draftWith([{ ...validLink, inventedField: "x", otro: 1 }]))
    expect(r.ok).toBe(false)
    const issue = r.issues.find((i) => i.field === "additionalFields")
    expect(issue?.reason).toContain("inventedField")
    expect(issue?.reason).toContain("otro")
  })

  it("claimType no-SCIENTIFIC SIN evidenceIds → permitido (Stage F: no se fabrican ids)", () => {
    const { evidenceIds: _ids, ...ctaLink } = validLink
    const r = checkClaimLinkContract(draftWith([{ ...ctaLink, claimType: "CTA" }]))
    expect(r.ok).toBe(true)
  })
})

// ── Fase C: integridad claim ↔ evidence (nuevos casos) ────────────────────

const SRC_POP: BriefSource = {
  url: "https://pubmed.ncbi.nlm.nih.gov/11111111/",
  title: "A Randomized Controlled Trial of SPF50+ photoprotection in adults",
  publisher: "PubMed",
  kind: "paper",
  excerpt: "A randomized controlled trial was conducted in400 patients with dermatitis. In the trial,68% of participants improved after4 weeks.",
  publishedAt: new Date("2026-06-01"),
}
const SRC_PRE: BriefSource = {
  url: "https://pubmed.ncbi.nlm.nih.gov/22222222/",
  title: "Effect of X in an in vitro skin model",
  publisher: "PubMed",
  kind: "paper",
  excerpt: "In vitro experiments across a cell line showed barrier changes. No human data were collected.",
  publishedAt: new Date("2026-06-01"),
}
const SOURCES = [SRC_POP, SRC_PRE]

function makeBriefInput(sources: BriefSource[]): BriefInput {
  const gap: GapEvaluation = {
    status: "ANGLE_GAP", topicCoverage: "COVERED", reasons: ["x"],
    evidence: { publicItems: [], unpublishedItems: [], guideItems: [], knowledgeItems: [], keywordItems: [] },
    demandSignal: null, saturation: 1, query: { topic: "protector solar" },
  }
  const context: EditorialContext = {
    platform: "INSTAGRAM", format: "CAROUSEL", audience: "BEGINNER",
    saasAngle: "ANALYZER", freshness: { kind: "EVERGREEN" }, now: new Date("2026-06-01T00:00:00Z"),
  }
  const trend: TrendSignals = { evidence: 65, confidence: "HIGH", conflict: false, action: "MONITOR", evidenceClass: "RCT" }
  return { gap, context, score: scoreEditorialOpportunity(gap, context, trend), trend, sources, now: new Date("2026-06-01T00:00:00Z") }
}

const brief = () => buildContentBrief(makeBriefInput(SOURCES))
const registry = () => buildEvidenceRegistry({ briefId: brief().id, topic: brief().identification.topic, sources: SOURCES })
const evPop = () => registry().evidences.find((e) => e.sourceUrl === SRC_POP.url && e.numericData.some((n) => n.value === 68))!
const evPre = () => registry().evidences.find((e) => e.sourceUrl === SRC_PRE.url)!

const auditLink = (link: Record<string, unknown>) =>
  auditClaims({
    brief: brief(),
    draft: { format: "CAROUSEL", slides: [], claimLinks: [link] } as unknown as DraftPayload,
    registry: registry(),
  })

describe("Claim ↔ evidence — integridad fail-closed (Fase C)", () => {
  it("claim que EXCEDE el scope declarado → SCOPE_MISMATCH BLOCKED", () => {
    const r = auditLink({
      claim: "En400 pacientes se observó mejoría con el tratamiento.",
      evidenceIds: [evPop().evidenceId],
      claimType: "SCIENTIFIC",
      sourceUrl: SRC_POP.url,
      scope: "60 pacientes en el subestudio",
      slideNumber: 1,
    })
    const issue = r.issues.find((i) => i.code === "SCOPE_MISMATCH")
    expect(issue?.severity).toBe("BLOCKED")
    expect(issue?.field).toBe("scope")
    expect(issue?.claimLinkIndex).toBe(0)
    expect(r.claimStatuses[0].status).toBe("BLOCKED")
  })

  it("claim COHERENTE con el scope → sin SCOPE_MISMATCH (y razón explícita)", () => {
    const r = auditLink({
      claim: "En400 pacientes se observó mejoría con el tratamiento.",
      evidenceIds: [evPop().evidenceId],
      claimType: "SCIENTIFIC",
      sourceUrl: SRC_POP.url,
      scope: "400 pacientes con dermatitis",
      slideNumber: 1,
    })
    expect(r.issues.some((i) => i.code === "SCOPE_MISMATCH")).toBe(false)
    expect(r.issues).toHaveLength(0)
    expect(r.claimStatuses[0].status).toBe("VERIFIED")
    expect(r.claimStatuses[0].reasons.join(" ")).toContain("coherente con el scope")
  })

  it("claim COMPUESTO con una parte no respaldada → BLOCKED (nunca se aprueba parcialmente)", () => {
    const r = auditLink({
      claim: "El68% mejoró y además el99% notó cambios.",
      evidenceIds: [evPop().evidenceId],
      claimType: "SCIENTIFIC",
      sourceUrl: SRC_POP.url,
      slideNumber: 1,
    })
    expect(r.issues.some((i) => i.code === "ALTERED_NUMBER" && i.severity === "BLOCKED")).toBe(true)
    expect(r.claimStatuses[0].status).toBe("BLOCKED")
  })

  it("evidencia PRECLINICAL usada para claim clínico → NEEDS_REVIEW (nunca VERIFIED)", () => {
    const r = auditLink({
      claim: "La eficacia demostrada en humanos confirma el resultado del estudio.",
      evidenceIds: [evPre().evidenceId],
      claimType: "SCIENTIFIC",
      sourceUrl: SRC_PRE.url,
      slideNumber: 1,
    })
    expect(r.issues.some((i) => i.code === "PRECLINICAL_AS_CLINICAL")).toBe(true)
    expect(r.claimStatuses[0].status).not.toBe("VERIFIED")
  })

  it("evidencia real pero IRRELEVANTE para la cifra del claim → no la valida", () => {
    // la evidencia existe y es del brief, pero no contiene la cifra del claim
    const r = auditLink({
      claim: "El93% de los pacientes mejoró con el tratamiento.",
      evidenceIds: [evPop().evidenceId],
      claimType: "SCIENTIFIC",
      sourceUrl: SRC_POP.url,
      slideNumber: 1,
    })
    expect(r.issues.some((i) => i.severity === "BLOCKED")).toBe(true)
    expect(r.claimStatuses[0].status).toBe("BLOCKED")
  })

  it("un evidenceId válido NO demuestra el claim: la aprobación es solo ESTRUCTURAL", () => {
    const r = auditLink({
      claim: "El producto elimina el acné para siempre.",
      evidenceIds: [evPop().evidenceId],
      claimType: "SCIENTIFIC",
      sourceUrl: SRC_POP.url,
      slideNumber: 1,
    })
    // Sin números que auditar, el audit ESTRUCTURAL no puede refutar la frase:
    // por eso toda aprobación va acompañada de la limitación explícita de que
    // la relación semántica claim↔evidencia NO está garantizada (la evaluación
    // científica es revisión humana — el sistema no afirma semántica).
    if (r.claimStatuses[0].status === "VERIFIED") {
      expect(r.limitations.join(" ")).toContain("ESTRUCTURAL")
      expect(r.limitations.join(" ")).toContain("semántica")
      expect(r.limitations.join(" ")).toContain("NO está garantizada")
    } else {
      expect(["NEEDS_REVIEW", "BLOCKED"]).toContain(r.claimStatuses[0].status)
    }
  })
})
