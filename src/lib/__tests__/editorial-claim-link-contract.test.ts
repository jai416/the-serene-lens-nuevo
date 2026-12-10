import { describe, it, expect } from "vitest"
import { checkClaimLinkContract, assertClaimLinkContract } from "@/lib/editorial/claim-link-contract"
import { auditClaims } from "@/lib/editorial/claim-audit"
import { buildEvidenceRegistry, type BriefSource } from "@/lib/editorial/evidence-registry"
import { buildContentBrief, type BriefInput } from "@/lib/editorial/brief"
import { scoreEditorialOpportunity, type EditorialContext, type TrendSignals } from "@/lib/editorial/scoring"
import { evaluateGap, type GapEvaluation } from "@/lib/editorial/gap"
import type { DraftPayload } from "@/lib/editorial/content-writer"
import { buildWriterMessages } from "@/lib/editorial/content-writer"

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

// ── M3.5.27 — reproducción del SCHEMA_FAILED de M3.5.26 + fix de generación ──

describe("M3.5.27 — M3.5.26 reproducido y reglas de generación corregidas", () => {
  const slides6 = [1, 2, 3, 4, 5, 6].map((n) => ({
    number: n,
    title: `slide ${n}`,
    text: `texto del slide ${n}`,
    objective: "x",
    visualIdea: "y",
    scientificRef: "",
  }))

  /** Claim científico TAL COMO salió en M3.5.26 (pasaba el contrato). */
  const m326Scientific = {
    claim: "La AAD sugiere seguir sus recomendaciones para aplicar protector solar",
    evidenceIds: ["ev-s80e5c183-0"],
    claimType: "SCIENTIFIC",
    slideNumber: 3,
    scope: "UNKNOWN",
    sourceUrl: "https://www.aad.org/public/everyday-care/sun-protection/shade-clothing-sunscreen/how-to-apply-sunscreen",
  }

  /** Consejo GENERAL_ADVICE tal como salió en M3.5.26: scope/sourceUrl vacíos. */
  const m326General = (slide: number) => ({
    claim: `Consejo general del slide ${slide}`,
    evidenceIds: [],
    claimType: "GENERAL_ADVICE",
    slideNumber: slide,
    scope: "",
    sourceUrl: "",
  })

  const m326Draft = {
    format: "CAROUSEL",
    slides: slides6,
    claimLinks: [m326Scientific, m326General(4), m326General(5), m326General(6)],
  }

  it("reproduce EXACTAMENTE los6 errores de M3.5.26 (el contrato sigue rechazando, intacto)", () => {
    const r = checkClaimLinkContract(m326Draft)
    expect(r.ok).toBe(false)
    expect(r.issues).toHaveLength(6) //3 consejos × (scope + sourceUrl)
    expect(r.issues.every((i) => i.code === "SCHEMA_INVALID_CLAIM_LINK" && i.severity === "BLOCKED")).toBe(true)
    expect(r.issues.map((i) => `${i.index}.${i.field}`).sort()).toEqual([
      "1.scope",
      "1.sourceUrl",
      "2.scope",
      "2.sourceUrl",
      "3.scope",
      "3.sourceUrl",
    ])
    // el claim científico de M3.5.26 no tuvo issues → sin regresión allí
    expect(r.issues.some((i) => i.index === 0)).toBe(false)
  })

  it("draft corregido según las nuevas reglas →0 issues (scope específico + URLs reales de las fuentes)", () => {
    const aad = "https://www.aad.org/public/everyday-care/sun-protection/shade-clothing-sunscreen/how-to-apply-sunscreen"
    const fda = "https://www.fda.gov/drugs/understanding-over-counter-medicines/sunscreen-how-help-protect-your-skin-sun"
    const fixedGeneral = (slide: number, scope: string, url: string) => ({
      claim: `Consejo general del slide ${slide}`,
      evidenceIds: [],
      claimType: "GENERAL_ADVICE",
      slideNumber: slide,
      scope,
      sourceUrl: url,
    })
    const fixed = {
      format: "CAROUSEL",
      slides: slides6,
      claimLinks: [
        m326Scientific,
        fixedGeneral(4, "Aplicación previa a la exposición según la guía de la AAD", aad),
        fixedGeneral(5, "Reaplicación cada2 horas según la guía de la AAD", aad),
        fixedGeneral(6, "Vigencia del producto y zonas de aplicación según la FDA", fda),
      ],
    }
    const r = checkClaimLinkContract(fixed)
    expect(r.issues).toEqual([])
    expect(r.ok).toBe(true)
  })

  it("regresión: los casos inválidos SIGUEN bloqueados (el contrato no se debilitó)", () => {
    // scope con solo espacios → trim deja vacío → BLOCKED
    expect(checkClaimLinkContract(draftWith([{ ...validLink, scope: "   " }])).ok).toBe(false)
    // sourceUrl sin protocolo / vacío → BLOCKED
    expect(checkClaimLinkContract(draftWith([{ ...validLink, sourceUrl: "www.sin-protocolo.org/x" }])).ok).toBe(false)
    expect(checkClaimLinkContract(draftWith([{ ...validLink, sourceUrl: "" }])).ok).toBe(false)
    // SCIENTIFIC sin evidenceIds → sigue BLOCKED (trazabilidad)
    expect(checkClaimLinkContract(draftWith([{ ...validLink, evidenceIds: [] }])).ok).toBe(false)
    // claimLinks ausente → sigue BLOCKED
    expect(checkClaimLinkContract({ format: "CAROUSEL", slides: [{ number: 1 }] }).ok).toBe(false)
  })

  it("el prompt de generación exige las reglas corregidas (system + packet)", () => {
    const msgs = buildWriterMessages(brief(), SOURCES)
    // regla científica corregida: sin claimLink respaldado y sin campos vacíos
    expect(msgs.system).toContain("NO emitas su claimLink")
    expect(msgs.system).toContain("scope/sourceUrl vacíos")
    // consejos diferenciados (SIN evidenceIds)
    expect(msgs.system).toContain("GENERAL_ADVICE")
    // spec de claimLinks: requisitos obligatorios para TODO claimType
    expect(msgs.system).toContain("scope=texto específico NO vacío")
    expect(msgs.system).toContain("sourceUrl=URL EXACTA")
    expect(msgs.system).toContain("sin URLs inventadas")
    expect(msgs.system).toContain("sin fuente → NO emitas ese claimLink")
    // packet: trazabilidad claim↔fuente intacta
    expect(msgs.packet).toContain("claimLinks[].evidenceIds")
    expect(msgs.packet).toContain("HECHO LITERAL")
  })
})
