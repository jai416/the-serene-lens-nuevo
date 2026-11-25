import { describe, it, expect } from "vitest"
import {
  recommendTrend,
  THRESHOLDS,
  type Action,
} from "@/lib/trends/recommend"
import {
  scoreTrend,
  type TrendScore,
  type FactorKey,
  type SourceInput,
  type TrendScoreInput,
  type ConfidenceLevel,
} from "@/lib/trends/scoring"

const NOW = new Date("2026-06-01T00:00:00Z")

const paper = (pmid: string, title: string, excerpt?: string): SourceInput => ({
  url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
  title,
  publisher: "PubMed",
  kind: "paper",
  excerpt: excerpt ?? null,
})

/** TrendScore sintético completo para reglas unitarias. */
function mkScore(over: {
  values?: Partial<Record<FactorKey, number | null>>
  confidence?: ConfidenceLevel
  conflict?: boolean
  overlap?: number
  independent?: number
  coverage?: number
  sourceCount?: number
  category?: string
}): TrendScore {
  const defaults: Record<FactorKey, number> = {
    momentum: null as unknown as number,
    credibility: 60,
    evidence: 65,
    topicRelevance: 75,
    audience: 30,
    opportunity: 60,
  }
  const values = { ...defaults, ...over.values }
  const factors = {} as TrendScore["factors"]
  for (const key of Object.keys(defaults) as FactorKey[]) {
    const v = values[key]
    factors[key] = {
      key,
      value: v === undefined ? null : v,
      weight: 0,
      explanation: "fixture",
      ...(v === null || v === undefined ? { missingReason: "fixture missing" } : {}),
    }
  }
  return {
    total: 60,
    coverage: over.coverage ?? 0.8,
    factors,
    confidence: {
      level: over.confidence ?? "MEDIUM",
      rawScore: 0.7,
      restrictions: [],
      inputs: { coverage: over.coverage ?? 0.8, independentPrimarySources: over.independent ?? 2, classifiableRatio: 1, conflict: over.conflict ?? false },
    },
    overlap: over.overlap ?? 40,
    independentPrimarySources: over.independent ?? 2,
    sourceCount: over.sourceCount ?? 3,
    evidenceConflict: over.conflict ?? false,
    conflictReason: over.conflict ? "fixture: señales opuestas" : "sin conflicto",
    category: over.category ?? "ingredient",
  }
}

describe("THRESHOLDS", () => {
  it("están exportados y son ajustables (documentados en SCORING.md)", () => {
    expect(THRESHOLDS.createContent.evidence).toBe(60)
    expect(THRESHOLDS.createContent.minConfidence).toBe("MEDIUM")
    expect(THRESHOLDS.discard.topicRelevance).toBe(40)
  })
})

describe("CREATE_CONTENT — restricciones duras", () => {
  const green = { values: { momentum: 50, credibility: 70, evidence: 75, topicRelevance: 85, audience: 45, opportunity: 70 } }

  it("escenario completo verde → CREATE_CONTENT con razones", () => {
    const r = recommendTrend(mkScore(green))
    expect(r.action).toBe("CREATE_CONTENT")
    expect(r.reasons.length).toBeGreaterThan(0)
    expect(r.reasons.join(" ")).toContain("revisión humana")
  })

  it("confidence LOW jamás → CREATE_CONTENT", () => {
    expect(recommendTrend(mkScore({ ...green, confidence: "LOW" })).action).not.toBe("CREATE_CONTENT")
  })

  it("evidencia insuficiente (<60) jamás → CREATE_CONTENT", () => {
    expect(recommendTrend(mkScore({ ...green, values: { ...green.values, evidence: 59 } })).action).not.toBe("CREATE_CONTENT")
  })

  it("<2 fuentes independientes jamás → CREATE_CONTENT", () => {
    const r = recommendTrend(mkScore({ ...green, independent: 1 }))
    expect(r.action).not.toBe("CREATE_CONTENT")
    expect(r.reasons.join(" ")).toContain("fuentes primarias independientes")
  })

  it("cobertura <0.7 jamás → CREATE_CONTENT", () => {
    expect(recommendTrend(mkScore({ ...green, coverage: 0.69 })).action).not.toBe("CREATE_CONTENT")
  })

  it("evidencia contradictoria jamás → CREATE_CONTENT", () => {
    expect(recommendTrend(mkScore({ ...green, conflict: true })).action).not.toBe("CREATE_CONTENT")
  })

  it("relevancia temática <70 jamás → CREATE_CONTENT", () => {
    expect(recommendTrend(mkScore({ ...green, values: { ...green.values, topicRelevance: 69 } })).action).not.toBe("CREATE_CONTENT")
  })

  it("overlap >50 (ya cubierto) jamás → CREATE_CONTENT", () => {
    expect(recommendTrend(mkScore({ ...green, overlap: 51 })).action).not.toBe("CREATE_CONTENT")
  })

  it("audiencia sin señal y categoría no-core jamás → CREATE_CONTENT", () => {
    const r = recommendTrend(mkScore({ ...green, values: { ...green.values, audience: 0 }, category: "research" }))
    expect(r.action).not.toBe("CREATE_CONTENT")
    expect(r.reasons.join(" ")).toContain("no es core")
  })

  it("audiencia0 SÍ permite si la categoría es core (ingredient/concern)", () => {
    const r = recommendTrend(mkScore({ ...green, values: { ...green.values, audience: 0 }, category: "ingredient" }))
    expect(r.action).toBe("CREATE_CONTENT")
  })
})

describe("DISCARD", () => {
  it("relevancia temática <40 → DISCARD", () => {
    const r = recommendTrend(mkScore({ values: { topicRelevance: 39 } }))
    expect(r.action).toBe("DISCARD")
    expect(r.reasons.join(" ")).toContain("fuera del alcance")
  })

  it("combo débil (evidencia<40 + audiencia medida en0 + credibilidad<50) → DISCARD", () => {
    const r = recommendTrend(mkScore({ values: { evidence: 39, audience: 0, credibility: 49, topicRelevance: 60 } }))
    expect(r.action).toBe("DISCARD")
    expect(r.reasons.join(" ")).toContain("Combo débil")
  })

  it("audiencia DESCONOCIDA (null) no cumple el combo de0 medido → no DISCARD", () => {
    const r = recommendTrend(mkScore({ values: { evidence: 39, audience: null, credibility: 49, topicRelevance: 60 } }))
    expect(r.action).not.toBe("DISCARD")
  })

  it("sin NINGUNA fuente → DISCARD (evidencia imposible)", () => {
    const r = recommendTrend(mkScore({ sourceCount: 0, independent: 0 }))
    expect(r.action).toBe("DISCARD")
    expect(r.reasons.join(" ")).toContain("Sin fuentes verificables")
  })

  it("momentum ausente NUNCA es motivo de DISCARD", () => {
    const r = recommendTrend(mkScore({ values: { momentum: null, topicRelevance: 70, evidence: 65, credibility: 60 } }))
    expect(r.action).not.toBe("DISCARD")
  })
})

describe("INVESTIGATE", () => {
  it("audiencia fuerte con confidence LOW → INVESTIGATE", () => {
    const r = recommendTrend(mkScore({ values: { audience: 60, evidence: 55, topicRelevance: 60 }, confidence: "LOW" }))
    expect(r.action).toBe("INVESTIGATE")
    expect(r.reasons.join(" ")).toContain("audiencia")
  })

  it("evidencia fuerte con cobertura incompleta → INVESTIGATE", () => {
    const r = recommendTrend(mkScore({ values: { evidence: 80, topicRelevance: 60, audience: 10 }, coverage: 0.6, confidence: "MEDIUM" }))
    expect(r.action).toBe("INVESTIGATE")
    expect(r.reasons.join(" ")).toContain("cobertura")
  })

  it("conflicto de evidencia → INVESTIGATE (revisión manual)", () => {
    const r = recommendTrend(mkScore({ conflict: true, values: { topicRelevance: 60, evidence: 55, audience: 10 } }))
    expect(r.action).toBe("INVESTIGATE")
    expect(r.reasons.join(" ")).toContain("contradictoria")
  })

  it("tema muy relevante con evidencia débil → INVESTIGATE", () => {
    const r = recommendTrend(mkScore({ values: { topicRelevance: 75, evidence: 45, audience: 10 } }))
    expect(r.action).toBe("INVESTIGATE")
    expect(r.reasons.join(" ")).toContain("evidencia débil")
  })
})

describe("MONITOR y casos engañosos", () => {
  it("valores intermedios sin señales fuertes → MONITOR", () => {
    const r = recommendTrend(mkScore({ values: { audience: 10, evidence: 55, topicRelevance: 60 } }))
    expect(r.action).toBe("MONITOR")
    expect(r.reasons.join(" ")).toContain("MONITOR")
  })

  it("trend nuevo sin momentum pero fuerte en el resto → NO DISCARD (MONITOR)", () => {
    const r = recommendTrend(
      mkScore({
        values: { momentum: null, credibility: 70, evidence: 70, topicRelevance: 80, audience: 45, opportunity: 65 },
        overlap: 60, // ya parcialmente cubierto → no toca CREATE_CONTENT
        confidence: "MEDIUM",
      })
    )
    expect(r.action).not.toBe("DISCARD")
    expect(r.action).toBe("MONITOR")
    expect(r.reasons.join(" ")).toContain("Momentum sin medir")
  })

  it("viral sin evidencia (audiencia100, evidencia20) → nunca CREATE_CONTENT", () => {
    const r = recommendTrend(
      mkScore({ values: { audience: 100, evidence: 20, credibility: 30, topicRelevance: 90, opportunity: 80 }, confidence: "MEDIUM" })
    )
    expect(r.action).not.toBe("CREATE_CONTENT")
  })

  it("idempotencia: la misma entrada produce la misma recomendación", () => {
    const s = mkScore({ values: { audience: 60, evidence: 55, topicRelevance: 60 }, confidence: "LOW" })
    const a = recommendTrend(s)
    const b = recommendTrend(s)
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
  })
})

describe("integración con scoreTrend real (fixtures)", () => {
  const realInput = (over: Partial<TrendScoreInput> = {}): TrendScoreInput => ({
    title: "Niacinamida",
    slug: "niacinamide",
    category: "ingredient",
    origin: "both",
    internalMentions: 3,
    sources: [
      paper("1", "A randomized controlled trial of niacinamide for skin barrier", "Hydration significantly improved with niacinamide."),
      paper("2", "Niacinamide for acne: a cohort study", "Lesions significantly improved over12 weeks."),
      paper("3", "Nicotinamide and pigmentation: randomized trial", "Pigmentation significantly improved in the treatment group."),
    ],
    corpus: { titles: ["Rutina para piel grasa"], keywords: ["retinol para principiantes"] },
    history: { observations: 4, newSourcesInWindow: 3, windowDays: 14 },
    now: NOW,
    ...over,
  })

  it("pipeline completo: tendencia fuerte y limpia → acción sin DISCARD", () => {
    const s = scoreTrend(realInput())
    const r = recommendTrend(s)
    expect(r.action).not.toBe("DISCARD")
    // sin conflicto (las3 mejoran), evidencia ≥60 (3 RCTs) → candidata o monitor
    expect(s.evidenceConflict).toBe(false)
    expect(["CREATE_CONTENT", "INVESTIGATE", "MONITOR"]).toContain(r.action)
  })

  it("pipeline: señal interna fuerte pero sin historial → MONITOR (no descarta, no inventa momentum)", () => {
    const s = scoreTrend(realInput({ history: { observations: 1 } }))
    const r = recommendTrend(s)
    expect(s.factors.momentum.value).toBeNull()
    expect(r.action).not.toBe("DISCARD")
    expect(["MONITOR", "INVESTIGATE", "CREATE_CONTENT"]).toContain(r.action as Action)
  })

  it("pipeline: tema sin fuentes útiles y fuera de alcance → DISCARD", () => {
    const s = scoreTrend(
      realInput({
        category: "research",
        internalMentions: 0,
        origin: "external",
        sources: [{ url: "https://example.org/x", title: "An unrelated biomedical note", kind: "paper" }],
      })
    )
    expect(recommendTrend(s).action).toBe("DISCARD")
  })
})
