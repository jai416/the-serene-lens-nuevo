import { describe, it, expect, vi, afterEach } from "vitest"
import {
  estimateTokens,
  estimateTokensDetailed,
  preflight,
  KNOWN_LIMITS,
  ESTIMATOR_RATES,
  OUTPUT_RESERVE_DEFAULT,
} from "@/lib/editorial/token-budget"
import { scoreEditorialOpportunity, type EditorialContext, type TrendSignals } from "@/lib/editorial/scoring"
import { evaluateGap, type GapEvaluation } from "@/lib/editorial/gap"
import { buildContentBrief, type BriefInput, type BriefSource } from "@/lib/editorial/brief"

// ── Fórmula M3.5.7 (referencia de monotonía: M3.5.8 ≥ M3.5.7 siempre) ────
const oldEstimate = (t: string) => Math.ceil(t.length / 3)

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

const SPANISH_PROSE =
  "La piel del rostro necesita protección solar diaria porque la radiación ultravioleta acelera el envejecimiento prematuro y aumenta el riesgo de manchas. " +
  "Los dermatólogos recomiendan aplicar el protector cada mañana y repetirlo después del sudor o del contacto con el agua. " +
  "Los filtros minerales como el óxido de zinc forman una barrera física sobre la superficie de la piel y suelen tolerarse mejor en pieles sensibles. " +
  "Un estudio reciente observó mejoría en la textura tras cuatro semanas de uso continuado, aunque los autores advierten que los resultados dependen de la población estudiada. "

// ── Fase 2: estimación por componentes ────────────────────────────────────

describe("Estimador M3.5.8 — conservador por componentes", () => {
  it("texto español largo: ≥ fórmula M3.5.7 y ≥ chars/4 (cota del real≈4 chars/token)", () => {
    const long = SPANISH_PROSE.repeat(10) // ~2.4k chars
    const est = estimateTokens(long)
    expect(est).toBeGreaterThanOrEqual(oldEstimate(long))
    expect(est).toBeGreaterThanOrEqual(Math.ceil(long.length / 4))
    expect(estimateTokensDetailed(long).components.words).toBeGreaterThan(0)
  })

  it("URLs extensas: se estiman más caras que la fórmula plana (antes subestimaban)", () => {
    const url = "https://pubmed.ncbi.nlm.nih.gov/43047305/?tool=pmcentrez&report=abstract&format=pubmed"
    const d = estimateTokensDetailed(url)
    expect(d.components.urls).toBeGreaterThan(0)
    expect(d.tokens).toBeGreaterThan(oldEstimate(url))
    expect(d.tokens).toBe(Math.ceil(url.length / ESTIMATOR_RATES.url))
  })

  it("PMIDs y códigos: componente identifier con tasa 1/2 (ceil agregado)", () => {
    const text = "43047305 43048974 ev-8bd7937e-0 SPF50"
    const d = estimateTokensDetailed(text)
    expect(d.components.identifiers).toBeGreaterThan(0)
    // longezas agregadas: 8+8+13+5 = 34 → ceil(34/2) = 17
    expect(d.components.identifiers).toBe(Math.ceil((8 + 8 + "ev-8bd7937e-0".length + "SPF50".length) / 2))
    expect(d.tokens).toBeGreaterThan(oldEstimate(text))
  })

  it("JSON/metadata: los símbolos se cuentan1 a1 (antes1/3)", () => {
    const json = JSON.stringify({ claim: "El68% mejoró", evidenceId: "ev-8bd7937e-0", pmid: 43047305, ok: true })
    const d = estimateTokensDetailed(json)
    expect(d.components.symbols).toBeGreaterThan(0)
    expect(d.tokens).toBeGreaterThan(oldEstimate(json))
  })

  it("caracteres especiales (⚠ → °C «»): cada símbolo≈1 token", () => {
    const s = "⚠ aviso → °C «guía» 68% …"
    const d = estimateTokensDetailed(s)
    expect(d.components.symbols).toBeGreaterThanOrEqual(6)
    expect(d.tokens).toBeGreaterThan(oldEstimate(s))
  })

  it("excerpt largo: crece de forma estable y determinista", () => {
    const short = SPANISH_PROSE
    const doubled = SPANISH_PROSE.repeat(2)
    const e1 = estimateTokens(short)
    const e2 = estimateTokens(doubled)
    expect(e2).toBeGreaterThanOrEqual(e1)
    expect(e2).toBeLessThanOrEqual(e1 * 2 + 2)
    // mismo texto → estimación idéntica (reproducible)
    expect(estimateTokens(doubled)).toBe(e2)
    expect(JSON.stringify(estimateTokensDetailed(doubled))).toBe(JSON.stringify(estimateTokensDetailed(doubled)))
  })

  it("monotonía: para cualquier muestra, M3.5.8 ≥ M3.5.7 (ceil(len/3))", () => {
    const samples = [
      SPANISH_PROSE,
      "https://pubmed.ncbi.nlm.nih.gov/43049871/",
      JSON.stringify({ a: 1, b: "texto con símbolos ©®™" }),
      "pmid=43048974&ev=ev-8bd7937e-1 ←→ ⚠️",
      "a".repeat(997),
      "",
    ]
    for (const s of samples) expect(estimateTokens(s)).toBeGreaterThanOrEqual(oldEstimate(s))
  })
})

// ── Fase 3+4: presupuesto y preflight ─────────────────────────────────────

describe("Budget Manager M3.5.8 — magnitudes separadas sin doble contabilización", () => {
  it("las6 magnitudes quedan registradas y el presupuesto nunca excede la cuota", () => {
    const pf = preflight({ system: "s".repeat(3000), packet: "https://pubmed.ncbi.nlm.nih.gov/43047305/ ev-8bd7937e-0 →68% ".repeat(20) })
    const t = pf.tokens
    expect(t.inputBase).toBeGreaterThan(0)
    // el margen aplica SOBRE componentes inciertos (URLs/ids/símbolos)
    expect(t.uncertainBase).toBeGreaterThan(0)
    expect(t.uncertaintyMargin).toBe(Math.ceil(t.uncertainBase * KNOWN_LIMITS.UNCERTAINTY_RATIO))
    expect(t.inputTotal).toBe(t.inputBase + t.uncertaintyMargin)
    expect(t.outputReserved).toBe(OUTPUT_RESERVE_DEFAULT)
    expect(t.safetyMargin).toBe(Math.round(t.knownTpm * KNOWN_LIMITS.SAFETY_RATIO))
    expect(t.availableBudget).toBe(t.knownTpm - t.safetyMargin)
    expect(t.estimatedTotalRequest).toBe(t.inputTotal + output(t))
    // invariante: nunca se excede la cuota configurada
    expect(t.availableBudget).toBeLessThanOrEqual(t.knownTpm)
    expect(t.budgetStrict + t.outputReserved + t.safetyMargin).toBe(t.knownTpm)
    if (pf.state === "READY") expect(t.estimatedTotalRequest).toBeLessThanOrEqual(t.availableBudget)
    expect(t.confidence).toBe("APPROXIMATE")
  })
  const output = (t: { outputReserved: number }) => t.outputReserved

  it("la reserva de salida se cuenta UNA sola vez (no se doble resta)", () => {
    const a = preflight({ system: "s".repeat(3000), packet: "" })
    const b = preflight({ system: "s".repeat(3000), packet: "", outputReserve: 0 })
    // quitar la reserva solo afecta a budgetStrict, nunca a inputTotal
    expect(a.tokens.inputTotal).toBe(b.tokens.inputTotal)
    expect(b.tokens.budgetStrict).toBe(a.tokens.budgetStrict + OUTPUT_RESERVE_DEFAULT)
  })

  it("el margen de incertidumbre es configurable y separado del margen TPM", () => {
    const packet = "https://pubmed.ncbi.nlm.nih.gov/43047305/ → aviso © ".repeat(10) // componentes inciertos
    const base = preflight({ system: "s".repeat(3000), packet, uncertaintyRatio: 0 })
    const custom = preflight({ system: "s".repeat(3000), packet, uncertaintyRatio: 0.25 })
    expect(base.tokens.uncertainBase).toBeGreaterThan(0)
    expect(base.tokens.uncertaintyMargin).toBe(0)
    expect(base.tokens.inputTotal).toBe(base.tokens.inputBase)
    expect(custom.tokens.uncertaintyMargin).toBe(Math.ceil(custom.tokens.uncertainBase * 0.25))
    // el margen TPM no cambia con la incertidumbre del estimador
    expect(custom.tokens.safetyMargin).toBe(base.tokens.safetyMargin)
  })

  it("prosa pura: margen0 (holgura ya incorporada en len/3); con URLs/símbolos: margen>0", () => {
    const prose = preflight({ system: "s".repeat(3000), packet: "p".repeat(6000) })
    expect(prose.tokens.uncertainBase).toBe(0)
    expect(prose.tokens.uncertaintyMargin).toBe(0)
    const withUrls = preflight({ system: "s".repeat(3000), packet: "https://a.b/c/d https://e.f/g/h ".repeat(50) })
    expect(withUrls.tokens.uncertainBase).toBeGreaterThan(0)
    expect(withUrls.tokens.uncertaintyMargin).toBeGreaterThan(0)
  })

  it("briefText no se suma dos veces (va dentro del packet)", () => {
    const without = preflight({ system: "s".repeat(3000), packet: "p".repeat(3000) })
    const withBrief = preflight({ system: "s".repeat(3000), packet: "p".repeat(3000), briefText: SPANISH_PROSE.repeat(50) })
    expect(withBrief.tokens.brief).toBeGreaterThan(0) // desglose informativo
    expect(withBrief.tokens.inputTotal).toBe(without.tokens.inputTotal) // pero NO se suma
  })

  it("datos de configuración inválidos → BLOCKED (sin estimar)", () => {
    expect(preflight({ system: "s", packet: "p", knownTpm: 0 }).state).toBe("BLOCKED")
    expect(preflight({ system: "s", packet: "p", knownTpm: -5 }).state).toBe("BLOCKED")
    expect(preflight({ system: "s", packet: "p", outputReserve: -1 }).state).toBe("BLOCKED")
    expect(preflight({ system: "s", packet: "p", knownTpm: NaN }).state).toBe("BLOCKED")
    expect(preflight({ system: "s", packet: "p", uncertaintyRatio: -0.2 }).state).toBe("BLOCKED")
    // la reserva sola ya consume el presupuesto → nada puede caber
    expect(preflight({ system: "s", packet: "p", outputReserve: 7500 }).state).toBe("BLOCKED")
    expect(preflight({ system: "s", packet: "p", outputReserve: 7500 }).reasons.join(" ")).toContain("ninguna solicitud")
  })

  it("límite EXACTO: inputTotal == budgetStrict → READY; +1 → NEEDS_REVIEW", () => {
    // uncertaintyRatio=0 para aislar el borde: base = 1000 (system) + 2700 = 3700 == budgetStrict
    const exact = preflight({ system: "s".repeat(3000), packet: "p".repeat(8100), uncertaintyRatio: 0 })
    expect(exact.tokens.inputTotal).toBe(exact.tokens.budgetStrict)
    expect(exact.state).toBe("READY")
    const over = preflight({ system: "s".repeat(3000), packet: "p".repeat(8103), uncertaintyRatio: 0 })
    expect(over.tokens.inputTotal).toBe(exact.tokens.budgetStrict + 1)
    expect(over.state).toBe("NEEDS_REVIEW")
  })

  it("límite EXACTO del presupuesto disponible: == → NEEDS_REVIEW; +1 → BLOCKED", () => {
    // base 1000 + 6200 = 7200 == availableBudget (sin incertidumbre)
    const edge = preflight({ system: "s".repeat(3000), packet: "p".repeat(18600), uncertaintyRatio: 0 })
    expect(edge.tokens.inputTotal).toBe(edge.tokens.availableBudget)
    expect(edge.state).toBe("NEEDS_REVIEW")
    const beyond = preflight({ system: "s".repeat(3000), packet: "p".repeat(18603), uncertaintyRatio: 0 })
    expect(beyond.tokens.inputTotal).toBe(edge.tokens.availableBudget + 1)
    expect(beyond.state).toBe("BLOCKED")
  })

  it("system prompt grande → BLOCKED con razón explícita", () => {
    const pf = preflight({ system: "s".repeat(40000), packet: "p".repeat(1000) })
    expect(pf.state).toBe("BLOCKED")
    expect(pf.reasons.join(" ")).toContain("TPM conocido")
    expect(pf.estimationNote).toContain("APROXIMADA")
    expect(pf.estimationNote).toContain("8000")
    expect(pf.estimationNote).toContain("otras llamadas") // consumo previo de cuota declarado
  })

  it("estimación incierta documentada: confidence APPROXIMATE y método aproximado", () => {
    const pf = preflight({ system: "s", packet: "p" })
    expect(pf.tokens.confidence).toBe("APPROXIMATE")
    expect(pf.estimationNote).toContain("NO es tokenización real")
    expect(estimateTokensDetailed("hola").method).toContain("APROXIMADA")
  })

  it("packet idéntico → preflight idéntico (reproducible bit a bit)", () => {
    const input = { system: SPANISH_PROSE.repeat(3), packet: "https://pubmed.ncbi.nlm.nih.gov/43047305/ ev-8bd7937e-0 ".repeat(50) }
    const a = preflight(input)
    const b = preflight(input)
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
  })
})

// ── Fase 5: sin llamadas a Groq cuando el estado no es READY ─────────────

// Mock del cliente Groq: si el gate fallara, el spy se activaría.
vi.mock("@/lib/groq-chat", () => ({
  groqChatJSON: vi.fn().mockResolvedValue({}),
  groqChat: vi.fn().mockResolvedValue(""),
  NonRetryableGroqError: class NonRetryableGroqError extends Error {},
}))

describe("Preflight BLOCKED en la generación —0 llamadas al modelo", () => {
  afterEach(() => vi.clearAllMocks())

  it("packet gigante → BLOCKED, payload null y groqChatJSON NUNCA llamado", async () => {
    const { generateContentDraft } = await import("@/lib/editorial/generation")
    const { groqChatJSON } = await import("@/lib/groq-chat")
    //4 fuentes con excerpts de ~10k chars en UNA sola frase (sin puntos → una
    // evidencia enorme cada una) → packet seleccionado ≫ presupuesto TPM.
    const bigSentence =
      "A randomized controlled trial in adults applied SPF50+ photoprotection daily and UV exposure was monitored with68% improvement" +
      " la piel del rostro mostró mejoría constante sin irritación ni resequedad durante las cuatro semanas del estudio observacional".repeat(60)
    const sources: BriefSource[] = [0, 1, 2, 3].map((i) => ({
      url: `https://pubmed.ncbi.nlm.nih.gov/5555555${i}/`,
      title: `Randomized controlled trial of SPF50 photoprotection ${i}`,
      publisher: "PubMed",
      kind: "paper" as const,
      excerpt: bigSentence,
      publishedAt: new Date("2026-06-01"),
    }))
    const input = makeBriefInput(sources)
    vi.mocked(groqChatJSON).mockClear()
    const r = await generateContentDraft({ brief: buildContentBrief(input), sources })
    expect(r.status).toBe("BLOCKED")
    expect(r.validation.issues.some((i) => i.code === "PREFLIGHT_BLOCKED")).toBe(true)
    expect(r.payload).toBeNull()
    expect(r.text).toBe("")
    expect(vi.mocked(groqChatJSON)).not.toHaveBeenCalled()
  })
})
