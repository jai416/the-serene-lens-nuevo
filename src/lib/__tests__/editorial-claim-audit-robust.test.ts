import { describe, it, expect } from "vitest"
import { auditClaims, type ClaimStatus } from "@/lib/editorial/claim-audit"
import { buildEvidenceRegistry, type BriefSource } from "@/lib/editorial/evidence-registry"
import { buildContentBrief, type BriefInput } from "@/lib/editorial/brief"
import { scoreEditorialOpportunity, type EditorialContext, type TrendSignals } from "@/lib/editorial/scoring"
import { evaluateGap, type GapEvaluation } from "@/lib/editorial/gap"
import type { DraftPayload } from "@/lib/editorial/content-writer"

// ── Fixtures (mismo patrón que las suites editoriales) ─────────────────────

const SRC: BriefSource = {
  url: "https://pubmed.ncbi.nlm.nih.gov/11111111/",
  title: "A Randomized Controlled Trial of SPF50+ photoprotection in adults",
  publisher: "PubMed",
  kind: "paper",
  excerpt: "A randomized controlled trial in adults applied SPF50+ daily. UV exposure was monitored. In the trial,68% of participants improved after4 weeks. Never use on broken skin.",
  publishedAt: new Date("2026-06-01"),
}

function makeBriefInput(sources: BriefSource[], topic = "protector solar"): BriefInput {
  const gap: GapEvaluation = {
    status: "ANGLE_GAP", topicCoverage: "COVERED", reasons: ["Gap verificado."],
    evidence: { publicItems: [], unpublishedItems: [], guideItems: [], knowledgeItems: [], keywordItems: [] },
    demandSignal: null, saturation: 1, query: { topic },
  }
  const context: EditorialContext = {
    platform: "INSTAGRAM", format: "CAROUSEL", audience: "BEGINNER",
    saasAngle: "ANALYZER", freshness: { kind: "EVERGREEN" }, now: new Date("2026-06-01T00:00:00Z"),
  }
  const trend: TrendSignals = { evidence: 65, confidence: "HIGH", conflict: false, action: "MONITOR", evidenceClass: "RCT" }
  return { gap, context, score: scoreEditorialOpportunity(gap, context, trend), trend, sources, now: new Date("2026-06-01T00:00:00Z") }
}

const brief = () => buildContentBrief(makeBriefInput([SRC]))
const registry = () => buildEvidenceRegistry({ briefId: brief().id, topic: brief().identification.topic, sources: [SRC] })
const validId = () => {
  const evs = registry().evidences
  // la evidencia que contiene literalmente el68% del claim de prueba
  const ev = evs.find((e) => e.numericData.some((d) => d.value === 68 && d.unit === "percent")) ?? evs[0]
  return ev.evidenceId
}

/** Ejecuta auditClaims SIN permitir que un TypeError escape (el incidente M3.5.9). */
function auditWith(draft: unknown) {
  const run = () =>
    auditClaims({
      brief: brief(),
      draft: draft as DraftPayload,
      registry: registry(),
    })
  expect(run).not.toThrow()
  return run()
}

const validLink = () => ({
  claim: "El68% de los participantes mejoró con el tratamiento.",
  sourceUrl: SRC.url,
  evidenceIds: [validId()],
  claimType: "SCIENTIFIC",
})

// ── Claim Audit defensivo (FASE 2) ─────────────────────────────────────────

describe("Claim Audit defensivo — claimLinks malformados nunca tiran TypeError", () => {
  it("claim undefined → issue estructurado + BLOCKED (incidente M3.5.9)", () => {
    const r = auditWith({ format: "CAROUSEL", slides: [], claimLinks: [{ evidenceIds: [validId()], claimType: "SCIENTIFIC" }] })
    const issue = r.issues.find((i) => i.code === "MALFORMED_CLAIM_LINK")
    expect(issue).toBeDefined()
    expect(issue?.severity).toBe("BLOCKED")
    expect(issue?.claimLinkIndex).toBe(0)
    expect(issue?.field).toBe("claim")
    expect(issue?.reason).toContain("ausente")
    expect(issue?.claimStatus).toBe("BLOCKED")
    const st = r.claimStatuses[0]
    expect(st.status).toBe("BLOCKED")
    expect(st.claim).toBeNull() // nunca inventa texto ni aprueba por omisión
    expect(st.reasons.join(" ")).toContain("malformado")
  })

  it("claim null → BLOCKED, claim null en el estado", () => {
    const r = auditWith({ format: "CAROUSEL", slides: [], claimLinks: [{ claim: null, evidenceIds: [validId()] }] })
    expect(r.issues.find((i) => i.code === "MALFORMED_CLAIM_LINK")?.reason).toContain("null")
    expect(r.claimStatuses[0].status).toBe("BLOCKED")
    expect(r.claimStatuses[0].claim).toBeNull()
  })

  it("claim vacío → BLOCKED (el valor real se conserva: vacío, no un placeholder)", () => {
    const r = auditWith({ format: "CAROUSEL", slides: [], claimLinks: [{ claim: "   ", evidenceIds: [] }] })
    const issue = r.issues.find((i) => i.code === "MALFORMED_CLAIM_LINK")
    expect(issue?.field).toBe("claim")
    expect(issue?.reason).toContain("vacío")
    expect(r.claimStatuses[0].status).toBe("BLOCKED")
    expect(r.claimStatuses[0].claim).toBe("   ")
  })

  it("claim de tipo incorrecto (numérico) → BLOCKED con el tipo real", () => {
    const r = auditWith({ format: "CAROUSEL", slides: [], claimLinks: [{ claim: 123, evidenceIds: [validId()] }] })
    const issue = r.issues.find((i) => i.code === "MALFORMED_CLAIM_LINK")
    expect(issue?.reason).toContain("tipo incorrecto (number)")
    expect(r.claimStatuses[0].status).toBe("BLOCKED")
    expect(r.claimStatuses[0].claim).toBeNull()
  })

  it("claimLinks ausente → sin excepción, sin claims aprobados, limitación explícita", () => {
    const r = auditWith({ format: "CAROUSEL", slides: [] })
    expect(r.claimStatuses).toHaveLength(0) // nada aprobado por omisión
    expect(r.limitations.join(" ")).toContain("claimLinks ausente")
  })

  it("claimLinks de tipo incorrecto (string) → MALFORMED_CLAIM_LINKS BLOCKED", () => {
    const r = auditWith({ format: "CAROUSEL", slides: [], claimLinks: "no-soy-un-array" })
    const issue = r.issues.find((i) => i.code === "MALFORMED_CLAIM_LINKS")
    expect(issue?.severity).toBe("BLOCKED")
    expect(issue?.field).toBe("claimLinks")
    expect(r.claimStatuses).toHaveLength(0)
  })

  it("evidenceIds malformados (string, no array) → BLOCKED con campo exacto", () => {
    const r = auditWith({ format: "CAROUSEL", slides: [], claimLinks: [{ claim: "Texto válido.", evidenceIds: "ev-1" }] })
    const issue = r.issues.find((i) => i.code === "MALFORMED_CLAIM_LINK")
    expect(issue?.field).toBe("evidenceIds")
    expect(r.claimStatuses[0].status).toBe("BLOCKED")
  })

  it("evidenceIds con elemento no-string → BLOCKED con índice del elemento", () => {
    const r = auditWith({ format: "CAROUSEL", slides: [], claimLinks: [{ claim: "Texto válido.", evidenceIds: ["ev-ok", 123] }] })
    const issue = r.issues.find((i) => i.code === "MALFORMED_CLAIM_LINK")
    expect(issue?.field).toBe("evidenceIds[1]")
    expect(r.claimStatuses[0].status).toBe("BLOCKED")
  })

  it("claimType inválido → BLOCKED (nunca VERIFIED por tipo inventado)", () => {
    const r = auditWith({ format: "CAROUSEL", slides: [], claimLinks: [{ claim: "Texto válido.", evidenceIds: [validId()], claimType: "MAGIC" }] })
    const issue = r.issues.find((i) => i.code === "MALFORMED_CLAIM_LINK")
    expect(issue?.field).toBe("claimType")
    expect(r.claimStatuses[0].status).toBe("BLOCKED")
    expect(r.claimStatuses[0].status).not.toBe("VERIFIED")
  })

  it("slideNumber inválido en el claimLink → BLOCKED con campo slideNumber", () => {
    const r = auditWith({ format: "CAROUSEL", slides: [], claimLinks: [{ claim: "Texto válido.", evidenceIds: [], slideNumber: "one" }] })
    const issue = r.issues.find((i) => i.code === "MALFORMED_CLAIM_LINK")
    expect(issue?.field).toBe("slideNumber")
    expect(r.claimStatuses[0].status).toBe("BLOCKED")
  })

  it("objeto parcial y elementos no-objetos → BLOCKED en cada índice", () => {
    const r = auditWith({ format: "CAROUSEL", slides: [], claimLinks: [{}, null, "hola", 42, [1, 2]] })
    expect(r.issues.filter((i) => i.code === "MALFORMED_CLAIM_LINK")).toHaveLength(5)
    expect(r.claimStatuses).toHaveLength(5)
    expect(r.claimStatuses.every((c) => c.status === "BLOCKED")).toBe(true)
    expect(r.claimStatuses.map((c) => c.index)).toEqual([0, 1, 2, 3, 4])
  })

  it("mezcla de links válidos e inválidos: el válido audita, el inválido BLOCKED", () => {
    const r = auditWith({ format: "CAROUSEL", slides: [], claimLinks: [validLink(), { evidenceIds: [validId()] }] })
    expect(r.claimStatuses).toHaveLength(2)
    expect(r.claimStatuses[0].claim).toBe("El68% de los participantes mejoró con el tratamiento.")
    expect(r.claimStatuses[0].status).toBe("VERIFIED") // los caminos válidos siguen intactos
    expect(r.claimStatuses[1].status).toBe("BLOCKED")
    expect(r.claimStatuses[1].claim).toBeNull()
    expect(r.issues.some((i) => i.code === "MALFORMED_CLAIM_LINK" && i.claimLinkIndex === 1)).toBe(true)
  })

  it("slides malformados: array inválido, número inválido y elementos no-objetos", () => {
    const notArray = auditWith({ format: "CAROUSEL", slides: "nope", claimLinks: [] })
    expect(notArray.issues.find((i) => i.code === "MALFORMED_SLIDES")?.severity).toBe("BLOCKED")

    const badNumber = auditWith({ format: "CAROUSEL", slides: [{ number: "one", text: "texto" }], claimLinks: [] })
    const issue = badNumber.issues.find((i) => i.code === "MALFORMED_SLIDE")
    expect(issue?.field).toBe("number")
    expect(issue?.severity).toBe("BLOCKED")

    const nullSlide = auditWith({ format: "CAROUSEL", slides: [null], claimLinks: [] })
    expect(nullSlide.issues.find((i) => i.code === "MALFORMED_SLIDE")?.severity).toBe("BLOCKED")

    const badText = auditWith({ format: "CAROUSEL", slides: [{ number: 1, text: 42 }], claimLinks: [] })
    expect(badText.issues.find((i) => i.code === "MALFORMED_SLIDE")?.field).toBe("text")
  })

  it("tabla integral: ningún draft malformado lanza una excepción no controlada", () => {
    const drafts: unknown[] = [
      undefined,
      null,
      "no-objeto",
      [],
      { claimLinks: undefined },
      { claimLinks: null },
      { claimLinks: {} },
      { claimLinks: [undefined] },
      { claimLinks: [{ claim: undefined }] },
      { claimLinks: [{ claim: {} }] },
      { claimLinks: [{ claim: "x", evidenceIds: {} }] },
      { claimLinks: [{ claim: "x", evidenceIds: [{}] }] },
      { claimLinks: [{ claim: "x", claimType: 7 }] },
      { claimLinks: [{ claim: "x", slideNumber: -3 }] },
      { slides: 42, claimLinks: [] },
      { slides: [{ number: 0, text: "x" }], claimLinks: [] },
      { slides: [42], claimLinks: [] },
    ]
    for (const d of drafts) {
      expect(() => auditWith(d)).not.toThrow()
    }
  })

  it("ningún claim malformado recibe aprobación por omisión", () => {
    const r = auditWith({
      format: "CAROUSEL",
      slides: [],
      claimLinks: [{}, { claim: null }, { claim: "" }, { claim: 9, evidenceIds: ["x"] }, { claim: "ok", claimType: "WHAT" }],
    })
    expect(r.claimStatuses).toHaveLength(5)
    for (const c of r.claimStatuses as ClaimStatus[]) {
      expect(c.status).toBe("BLOCKED")
    }
  })
})
