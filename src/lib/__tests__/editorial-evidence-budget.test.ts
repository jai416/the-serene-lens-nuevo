import { describe, it, expect, vi, afterEach } from "vitest"
import { selectEvidence, computeEvidenceCoverage } from "@/lib/editorial/evidence-selector"
import { estimateTokens, estimateTokensDetailed, preflight, KNOWN_LIMITS, OUTPUT_RESERVE_DEFAULT } from "@/lib/editorial/token-budget"
import { buildWriterMessages } from "@/lib/editorial/content-writer"
import { buildEvidenceRegistry, type BriefSource } from "@/lib/editorial/evidence-registry"
import { validateContent } from "@/lib/editorial/content-validator"
import { scoreEditorialOpportunity, type EditorialContext, type TrendSignals } from "@/lib/editorial/scoring"
import { evaluateGap, type GapEvaluation } from "@/lib/editorial/gap"
import { buildContentBrief, type BriefInput } from "@/lib/editorial/brief"
import { buildCorpusIndex } from "@/lib/editorial/corpus-index"
import { REAL_CORPUS } from "./fixtures/editorial-corpus"
import { E6_REAL_SOURCES, E6_PAYLOAD, E61_PAYLOAD, E62_PAYLOAD } from "./fixtures/editorial-e6-cases"

// ── Helpers (mismo patrón que las suites editoriales) ─────────────────────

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

const SRC_A: BriefSource = {
  url: "https://pubmed.ncbi.nlm.nih.gov/11111111/",
  title: "A Randomized Controlled Trial of SPF50+ photoprotection in adults",
  publisher: "PubMed", kind: "paper",
  excerpt: "A randomized controlled trial in adults applied SPF50+ daily. UV exposure was monitored. The68% improved. Never use on broken skin.",
  publishedAt: new Date("2026-06-01"),
}
const SRC_B: BriefSource = {
  url: "https://pubmed.ncbi.nlm.nih.gov/22222222/",
  title: "Survey of athletes with dermatological conditions and sunscreen habits",
  publisher: "PubMed", kind: "paper",
  excerpt: "A survey of400 Brazilian athletes was conducted. Photoprotection habits were incomplete in most participants.",
  publishedAt: new Date("2026-06-01"),
}
const SOURCES = [SRC_A, SRC_B]

const brief = () => buildContentBrief(makeBriefInput(SOURCES))
const registry = () => buildEvidenceRegistry({ briefId: brief().id, topic: "protector solar", sources: SOURCES })

// ── Evidence Selector ─────────────────────────────────────────────────────

describe("Evidence Selector — determinismo y relevancia", () => {
  it("selección determinista: dos ejecuciones → misma huella", () => {
    const s1 = selectEvidence(registry(), brief())
    const s2 = selectEvidence(registry(), brief())
    expect(s1.reproducible).toBe(s2.reproducible)
    expect(s1.selected.map((x) => x.evidence.evidenceId)).toEqual(s2.selected.map((x) => x.evidence.evidenceId))
  })

  it("selecciona evidencia RELEVANTE para los claims (anclas/números del claim)", () => {
    const reg = registry()
    const b = brief()
    const sel = selectEvidence(reg, b)
    expect(sel.selected.length).toBeGreaterThan(0)
    // toda selección soporta al menos un claim del brief
    expect(sel.selected.every((s) => s.supportsClaims.length > 0)).toBe(true)
    // y cada claim soportado apunta a evidencias existentes del registro
    for (const s of sel.selected) {
      expect(reg.byId.has(s.evidence.evidenceId)).toBe(true)
      expect(s.supportsClaims.every((i) => i >= 0 && i < b.scientificPlan.claims.length)).toBe(true)
    }
  })

  it("evidencia IRRELEVANTE se excluye con motivo explícito", () => {
    const irrelevant: BriefSource = {
      ...SRC_A, url: "https://pubmed.ncbi.nlm.nih.gov/33333333/",
      title: "Completamente distinto sobre cosmética decorativa sin relación",
      excerpt: "Texto sin ningún número, sigla ni tema relacionado con las claims del brief actual.",
    }
    const srcs = [...SOURCES, irrelevant]
    const b = buildContentBrief(makeBriefInput(srcs))
    const reg = buildEvidenceRegistry({ briefId: b.id, topic: "protector solar", sources: srcs })
    const sel = selectEvidence(reg, b)
    const excludedIds = sel.excluded.filter((x) => x.reason === "NOT_RELEVANT_TO_ANY_CLAIM").map((x) => x.evidenceId)
    expect(excludedIds.length).toBeGreaterThan(0)
    expect(sel.selected.some((s) => s.evidence.sourceUrl === irrelevant.url)).toBe(false)
  })

  it("preserva diversidad: ninguna fuente domina más allá del cap", () => {
    const sel = selectEvidence(registry(), brief())
    const perSource = new Map<string, number>()
    for (const s of sel.selected) perSource.set(s.evidence.sourceUrl, (perSource.get(s.evidence.sourceUrl) || 0) + 1)
    for (const [, n] of perSource) expect(n).toBeLessThanOrEqual(2) // maxPerSource default2
    expect(sel.selected.length).toBeLessThanOrEqual(6) // maxTotal default6
  })

  it("duplicados exactos de hecho → excluidos como REDUNDANT_DUPLICATE", () => {
    // Dos fuentes DISTINTAS con la MISMA frase única: así cada fuente aporta
    //1 sola evidencia y el duplicado llega al bucle de dedup (con excerpts
    // multi-frase el cap por claim lo excluiría antes como no relevante).
    const sentence =
      "A randomized controlled trial in adults applied SPF50+ daily for4 weeks and UV exposure was monitored."
    const s1: BriefSource = { ...SRC_A, url: "https://pubmed.ncbi.nlm.nih.gov/44444441/", excerpt: sentence }
    const s2: BriefSource = { ...SRC_A, url: "https://pubmed.ncbi.nlm.nih.gov/44444442/", excerpt: sentence }
    const srcs = [s1, s2]
    const b = buildContentBrief(makeBriefInput(srcs))
    const reg = buildEvidenceRegistry({ briefId: b.id, topic: "protector solar", sources: srcs })
    const sel = selectEvidence(reg, b)
    // el hecho idéntico no puede estar seleccionado dos veces
    const facts = sel.selected.map((s) => s.evidence.factStatement)
    expect(new Set(facts).size).toBe(facts.length)
    expect(sel.excluded.some((x) => x.reason === "REDUNDANT_DUPLICATE")).toBe(true)
  })

  it("modelos MIXED/PRECLINICAL/HUMAN/UNKNOWN: la selección no inventa relaciones", () => {
    const mixed: BriefSource = { ...SRC_A, url: "https://pubmed.ncbi.nlm.nih.gov/55555555/", excerpt: "A survey of adults; in vitro assays were also performed." }
    const pre: BriefSource = { ...SRC_B, url: "https://pubmed.ncbi.nlm.nih.gov/66666666/", title: "Effect of X in an in vitro skin model", excerpt: "In vitro experiments across a cell line showed barrier changes." }
    const srcs = [...SOURCES, mixed, pre]
    const b = buildContentBrief(makeBriefInput(srcs))
    const reg = buildEvidenceRegistry({ briefId: b.id, topic: "protector solar", sources: srcs })
    const sel = selectEvidence(reg, b)
    const cov = computeEvidenceCoverage(reg, b, sel)
    expect(cov.modelsRepresented.length).toBeGreaterThan(0)
    expect(cov.structuralOnly).toBe(true) // cobertura ESTRUCTURAL, nunca semántica
  })

  it("abstract INSUFFICIENT (solo título) puede seleccionarse pero queda marcado", () => {
    const noAbs: BriefSource = { ...SRC_A, url: "https://pubmed.ncbi.nlm.nih.gov/77777777/", excerpt: "" }
    const srcs = [noAbs]
    const b = buildContentBrief(makeBriefInput(srcs))
    const reg = buildEvidenceRegistry({ briefId: b.id, topic: "protector solar", sources: srcs })
    expect(reg.evidences.every((e) => e.extractionStatus === "INSUFFICIENT")).toBe(true)
    const sel = selectEvidence(reg, b)
    // los ids y excerpts literales se preservan tal cual
    for (const s of sel.selected) {
      expect(s.evidence.evidenceId).toMatch(/^ev-/)
      expect(s.evidence.factStatement.length).toBeGreaterThan(0)
      expect(s.evidence.supportingExcerpt).toContain(s.evidence.factStatement)
    }
  })
})

// ── Evidence Coverage ─────────────────────────────────────────────────────

describe("Evidence Coverage — verificable y determinista", () => {
  it("informa claims cubiertos/descubiertos, fuentes, modelos, limitaciones y exclusiones", () => {
    const reg = registry()
    const b = brief()
    const sel = selectEvidence(reg, b)
    const cov = computeEvidenceCoverage(reg, b, sel)
    expect(cov.perClaim).toHaveLength(b.scientificPlan.claims.length)
    for (const c of cov.perClaim) {
      expect(typeof c.supported).toBe("boolean")
      if (c.supported) {
        expect(c.evidenceIds.length).toBeGreaterThan(0)
        expect(c.sourceUrls.length).toBeGreaterThan(0)
      }
    }
    expect(cov.sourcesParticipating.length).toBeGreaterThan(0)
    expect(cov.limitationsActive.length).toBeGreaterThan(0)
    expect(cov.excluded.length).toBe(reg.evidences.length - sel.selected.length)
    expect(cov.structuralOnly).toBe(true)
    // reproducible: misma cobertura dos veces
    const cov2 = computeEvidenceCoverage(reg, b, selectEvidence(reg, b))
    expect(JSON.stringify(cov)).toBe(JSON.stringify(cov2))
  })

  it("claim sin evidencia soportada → supported:false (degrada a revisión, no a aprobación)", () => {
    const weird: BriefSource = { ...SRC_A, url: "https://pubmed.ncbi.nlm.nih.gov/88888888/", title: "Unrelated topic about packaging materials", excerpt: "Packaging and label design considerations for cosmetics manufacturers worldwide." }
    const srcs = [weird]
    const b = buildContentBrief(makeBriefInput(srcs))
    const reg = buildEvidenceRegistry({ briefId: b.id, topic: "protector solar", sources: srcs })
    const sel = selectEvidence(reg, b)
    const cov = computeEvidenceCoverage(reg, b, sel)
    expect(cov.perClaim.some((c) => !c.supported)).toBe(true)
  })
})

// ── Token Budget + Preflight ──────────────────────────────────────────────

describe("Token Budget Manager", () => {
  it("estimateTokens es conservador (≥ ceil(chars/3)) y documentado como aproximado", () => {
    expect(estimateTokens("")).toBe(0)
    // M3.5.8: por componentes — NUNCA por debajo de la fórmula M3.5.7 (monotonía)
    expect(estimateTokens("a".repeat(300))).toBeGreaterThanOrEqual(100)
    const sample = "texto en español con acentos"
    expect(estimateTokens(sample)).toBeGreaterThanOrEqual(Math.ceil(sample.length / 3))
    expect(estimateTokensDetailed(sample).method).toContain("APROXIMADA")
    // identificadores/URLs se estiman MÁS caros que la fórmula plana (antes subestimaban)
    expect(estimateTokens("https://pubmed.ncbi.nlm.nih.gov/43047305/")).toBeGreaterThan(
      Math.ceil("https://pubmed.ncbi.nlm.nih.gov/43047305/".length / 3)
    )
  })

  it("los límites conocidos provienen del error413 real (TPM8000) sin inventar otros", () => {
    expect(KNOWN_LIMITS.GROQ_TPM).toBe(8000)
    expect(OUTPUT_RESERVE_DEFAULT).toBe(3500)
    expect(KNOWN_LIMITS.SAFETY_RATIO).toBe(0.1)
  })

  it("reserva de salida y margen de seguridad registrados", () => {
    const pf = preflight({ system: "s".repeat(300), packet: "p".repeat(600) })
    expect(pf.tokens.outputReserved).toBe(3500)
    expect(pf.tokens.safetyMargin).toBe(800)
    expect(pf.tokens.knownTpm).toBe(8000)
    expect(pf.tokens.budgetStrict).toBe(3700)
    expect(pf.tokens.budgetLoose).toBe(7200)
    expect(pf.estimationNote).toContain("APROXIMADA")
    expect(pf.estimationNote).toContain("8000")
  })

  it("packet DENTRO del presupuesto estricto → READY", () => {
    // prosa pura (sin URLs/ids/símbolos): margen de incertidumbre = 0
    // (la tasa len/3 ya lleva ≥25% de holgura) → base 3000 ≤ 3700
    const pf = preflight({ system: "s".repeat(3000), packet: "p".repeat(6000) })
    expect(pf.state).toBe("READY")
    expect(pf.tokens.inputBase).toBe(3000)
    expect(pf.tokens.uncertainBase).toBe(0)
    expect(pf.tokens.uncertaintyMargin).toBe(0)
    expect(pf.tokens.inputTotal).toBe(3000)
    expect(pf.tokens.estimatedTotalRequest).toBe(6500) // inputTotal + reserva, una sola vez
    expect(pf.reasons.join(" ")).toContain("presupuesto estricto")
  })

  it("packet FUERA del presupuesto (TPM conocida) → BLOCKED", () => {
    const pf = preflight({ system: "s".repeat(3000), packet: "p".repeat(30000) }) // (3000+30000)/3=11000 >7200
    expect(pf.state).toBe("BLOCKED")
    expect(pf.reasons.join(" ")).toContain("TPM conocido")
  })

  it("entre presupuesto estricto y loose → NEEDS_REVIEW (presupuesto no verificable)", () => {
    // prosa pura: base = 9000/3 + 8100/3 = 5700, margen 0 (sin componentes inciertos)
    const pf = preflight({ system: "s".repeat(9000), packet: "p".repeat(8100) })
    expect(pf.tokens.inputTotal).toBe(5700)
    expect(pf.state).toBe("NEEDS_REVIEW")
    expect(pf.reasons.join(" ")).toContain("NO verificable")
  })
})

// ── Preflight integrado en la generación (sin Groq) ──────────────────────

describe("Preflight en generateContentDraft — sin llamadas al modelo", () => {
  it("cobertura incompleta → NEEDS_REVIEW sin invocar Groq", async () => {
    const { generateContentDraft } = await import("@/lib/editorial/generation")
    const weird: BriefSource = { ...SRC_A, url: "https://pubmed.ncbi.nlm.nih.gov/99999999/", title: "Unrelated packaging topic", excerpt: "Packaging materials for cosmetics manufacturers worldwide." }
    const input = makeBriefInput([weird])
    // Si el preflight NO frenara, la llamada real fallaría por falta de
    // GROQ_API_KEY en el entorno de test → status BLOCKED/MODEL_ERROR.
    // El estado esperado (NEEDS_REVIEW + issue de preflight/cobertura + payload
    // null) demuestra que la generación se detuvo ANTES del modelo.
    const r = await generateContentDraft({ brief: buildContentBrief(input), sources: [weird] })
    expect(r.status).toBe("NEEDS_REVIEW")
    expect(r.validation.issues.some((i) => i.code === "EVIDENCE_COVERAGE_INCOMPLETE" || i.code === "PREFLIGHT_NEEDS_REVIEW")).toBe(true)
    expect(r.payload).toBeNull()
    expect(r.text).toBe("")
  })
})

// ── HTTP413: sin reintentos (cliente Groq) ────────────────────────────────

describe("Cliente Groq — errores permanentes sin reintento", () => {
  afterEach(() => vi.unstubAllGlobals())

  const loadGroq = async () => {
    vi.resetModules()
    vi.stubEnv("GROQ_API_KEY", "test-key")
    return import("@/lib/groq-chat")
  }

  it("HTTP413 → UN solo intento (sin reintentos idénticos)", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "Request too large", code: "rate_limit_exceeded" } }), { status: 413 })
    )
    vi.stubGlobal("fetch", fetchSpy)
    const { groqChat } = await loadGroq()
    await expect(groqChat([{ role: "user", content: "hola" }])).rejects.toThrow(/413/)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it("HTTP429 (rate limit temporal) SÍ se reintenta (distinguido del413)", async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(new Response("rate", { status: 429 }))
      .mockResolvedValueOnce(new Response("rate", { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 }))
    vi.stubGlobal("fetch", fetchSpy)
    const { groqChat } = await loadGroq()
    const out = await groqChat([{ role: "user", content: "hola" }])
    expect(out).toBe("ok")
    expect(fetchSpy).toHaveBeenCalledTimes(3)
  }, 20000)
})

// ── Regresión E6 / E6.1 / E6.2 (sin debilitar) ────────────────────────────

describe("Regresión E6/E6.1/E6.2 tras M3.5.7", () => {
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

  it("E6 sigue BLOCKED por68% · E6.1 por100% · E6.2 por100%+repetición+consejo", () => {
    const b = realBrief()
    const v6 = validateContent({ brief: b, draft: E6_PAYLOAD, sources: E6_REAL_SOURCES })
    expect(v6.status).toBe("BLOCKED")
    expect(v6.issues.some((i) => i.code === "UNSOURCED_PERCENTAGE" && i.detail.includes("68"))).toBe(true)

    const v61 = validateContent({ brief: b, draft: E61_PAYLOAD, sources: E6_REAL_SOURCES })
    expect(v61.status).toBe("BLOCKED")
    expect(v61.issues.some((i) => i.code === "UNSOURCED_PERCENTAGE" && i.detail.includes("100"))).toBe(true)

    const v62 = validateContent({ brief: b, draft: E62_PAYLOAD, sources: E6_REAL_SOURCES })
    expect(v62.status).toBe("BLOCKED")
    expect(v62.issues.some((i) => i.code === "REPETITIVE_NUMBER" && i.detail.includes("100"))).toBe(true)
    expect(v62.issues.some((i) => i.code === "ADVICE_WITH_STUDY_REF")).toBe(true)
  })

  it("el packet compacto conserva excerpts literales y evidence_id (sin truncar hechos)", () => {
    const b = realBrief()
    const { packet } = buildWriterMessages(b, E6_REAL_SOURCES)
    expect(packet).toContain("REGISTRO DE EVIDENCIA SELECCIONADO")
    expect(packet).toContain("[ev-")
    expect(packet).not.toContain("<<<FUENTE")
    // preservación literal: cada hecho seleccionado aparece completo en el packet
    const reg = buildEvidenceRegistry({ briefId: b.id, topic: b.identification.topic, sources: E6_REAL_SOURCES })
    const sel = selectEvidence(reg, b)
    for (const s of sel.selected) {
      expect(packet).toContain(s.evidence.factStatement)
      expect(packet).toContain(s.evidence.evidenceId)
    }
    // la cobertura se expone y distingue claims sin evidencia
    expect(packet).toContain("COBERTURA DE EVIDENCIA")
    expect(packet).toContain("estructural")
  })
})
