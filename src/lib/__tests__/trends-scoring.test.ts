import { describe, it, expect } from "vitest"
import {
  FACTOR_WEIGHTS,
  MOMENTUM_MIN_OBSERVATIONS,
  CONFIDENCE_THRESHOLDS,
  scoreTrend,
  computeMomentum,
  computeAudience,
  computeOpportunity,
  computeIndependence,
  computeConfidence,
  type SourceInput,
  type TrendScoreInput,
  type ContentCorpus,
} from "@/lib/trends/scoring"

const NOW = new Date("2026-06-01T00:00:00Z")

const paper = (pmid: string, title: string, extra: Partial<SourceInput> = {}): SourceInput => ({
  url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
  title,
  publisher: "PubMed",
  kind: "paper",
  excerpt: null,
  ...extra,
})

const wiki = (title: string): SourceInput => ({
  url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title)}`,
  title,
  publisher: "Wikipedia",
  kind: "encyclopedia",
  excerpt: "An encyclopedia summary.",
})

const base = (over: Partial<TrendScoreInput> = {}): TrendScoreInput => ({
  title: "Niacinamida",
  slug: "niacinamide",
  category: "ingredient",
  origin: "both",
  internalMentions: 2,
  sources: [
    paper("111", "A randomized controlled trial of niacinamide for skin barrier"),
    paper("222", "Niacinamide and photoaging: a cohort study"),
    wiki("Niacinamide"),
  ],
  corpus: { titles: ["Rutina básica para piel grasa"], keywords: ["retinol para principiantes"] },
  history: { observations: 3, newSourcesInWindow: 4, windowDays: 14 },
  now: NOW,
  ...over,
})

describe("estructura y pesos", () => {
  it("los pesos suman exactamente1", () => {
    const sum = Object.values(FACTOR_WEIGHTS).reduce((a, b) => a + b, 0)
    expect(sum).toBeCloseTo(1, 10)
  })

  it("scoreTrend expone total, coverage, factores, confidence y overlap", () => {
    const s = scoreTrend(base())
    expect(s.total).toBeGreaterThanOrEqual(0)
    expect(s.total).toBeLessThanOrEqual(100)
    expect(s.coverage).toBeGreaterThan(0)
    expect(Object.keys(s.factors)).toHaveLength(6)
    expect(["LOW", "MEDIUM", "HIGH"]).toContain(s.confidence.level)
    for (const f of Object.values(s.factors)) {
      if (f.value !== null) {
        expect(f.value).toBeGreaterThanOrEqual(0)
        expect(f.value).toBeLessThanOrEqual(100)
      }
      expect(f.explanation.length + (f.missingReason?.length || 0)).toBeGreaterThan(0)
    }
  })

  it("idempotencia: la misma entrada produce resultados idénticos", () => {
    const a = scoreTrend(base())
    const b = scoreTrend(base())
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
  })
})

describe("momentum — jamás se inventa", () => {
  it("un snapshot insuficiente → null con INSUFFICIENT_HISTORY", () => {
    const m = computeMomentum({ observations: 1, newSourcesInWindow: 5 })
    expect(m.value).toBeNull()
    expect(m.missingReason).toContain("INSUFFICIENT_HISTORY")
    expect(m.missingReason).toContain(`≥${MOMENTUM_MIN_OBSERVATIONS}`)
  })

  it("sin historial (null/undefined) → null", () => {
    expect(computeMomentum(null).value).toBeNull()
    expect(computeMomentum(undefined).value).toBeNull()
    expect(computeMomentum({}).value).toBeNull()
  })

  it("historial sin métrica de crecimiento → null con MISSING_GROWTH", () => {
    const m = computeMomentum({ observations: 3 })
    expect(m.value).toBeNull()
    expect(m.missingReason).toContain("MISSING_GROWTH")
  })

  it("dos observaciones con crecimiento medido en0 → momentum0 (crecimiento cero NO es dato faltante)", () => {
    const m = computeMomentum({ observations: 2, newSourcesInWindow: 0 })
    expect(m.value).toBe(0)
  })

  it("crecimiento positivo → log-scaled con tope100", () => {
    expect(computeMomentum({ observations: 2, newSourcesInWindow: 1 }).value).toBe(40) //40*log2(2)
    expect(computeMomentum({ observations: 5, newSourcesInWindow: 500 }).value).toBe(100) // tope
  })

  it("en scoreTrend el factor queda null y se EXCLUYE del denominador", () => {
    const s = scoreTrend(base({ history: { observations: 1 } }))
    expect(s.factors.momentum.value).toBeNull()
    expect(s.factors.momentum.missingReason).toContain("INSUFFICIENT_HISTORY")
    expect(s.coverage).toBeCloseTo(0.8, 5) //0.2 momentum fuera, resto0.8
    // renormalización manual: total = Σ(w*v)/0.8
    const f = s.factors
    const manual =
      (0.15 * (f.credibility.value as number) +
        0.3 * (f.evidence.value as number) +
        0.15 * (f.topicRelevance.value as number) +
        0.1 * (f.audience.value as number) +
        0.1 * (f.opportunity.value as number)) /
      0.8
    expect(s.total).toBeCloseTo(Math.round(manual * 10) / 10, 5)
  })
})

describe("independencia y duplicados", () => {
  it("URLs duplicadas cuentan una vez", () => {
    const u = computeIndependence([paper("111", "A randomized controlled trial of X"), paper("111", "A randomized controlled trial of X")])
    expect(u.units).toHaveLength(1)
  })

  it("mismo PMID con URLs distintas (espejos) cuenta una vez", () => {
    const u = computeIndependence([
      paper("111", "Some long title about skin barrier function"),
      { ...paper("111", "Some long title about skin barrier function"), url: "https://www.ncbi.nlm.nih.gov/pubmed/111/" },
    ])
    expect(u.units).toHaveLength(1)
  })

  it("títulos normalizados idénticos (≥3 tokens) con URLs distintas cuentan una vez", () => {
    const u = computeIndependence([
      { url: "https://example.org/a", title: "Niacinamide for skin barrier repair", publisher: "Journal X", kind: "paper" },
      { url: "https://mirror.org/b", title: "  Niacinamide for skin-barrier   repair! ", publisher: "Journal X", kind: "paper" },
    ])
    expect(u.units).toHaveLength(1)
    expect(u.notes.some((n) => n.includes("título normalizado"))).toBe(true)
  })

  it("títulos cortos NO se deduplican por título (demasiado genéricos)", () => {
    const u = computeIndependence([
      { url: "https://en.wikipedia.org/wiki/Retinol", title: "Retinol", kind: "encyclopedia", publisher: "Wikipedia" },
      { url: "https://example.org/retinol", title: "Retinol", kind: "paper", publisher: "PubMed" },
    ])
    expect(u.units).toHaveLength(2)
  })

  it("Wikipedia no es fuente primaria", () => {
    const u = computeIndependence([wiki("Niacinamide"), paper("111", "A randomized controlled trial of niacinamide")])
    expect(u.primaryUnits).toHaveLength(1)
    expect(u.independentPrimaryCount).toBe(1)
  })

  it("papers del mismo publisher identificable no inflan la independencia", () => {
    const same = (n: string) => ({ url: `https://j.example.org/${n}`, title: `Study ${n} of dermatitis treatments`, publisher: "J Dermatol", kind: "paper" })
    const u = computeIndependence([same("a"), same("b"), same("c")])
    expect(u.primaryUnits).toHaveLength(3)
    expect(u.independentPrimaryCount).toBe(1) // mismo publisher →1 grupo
  })

  it("publisher índice (PubMed) no agrupa: se documenta la limitación", () => {
    const u = computeIndependence([paper("1", "First long study title here"), paper("2", "Second long study title here")])
    expect(u.independentPrimaryCount).toBe(2)
    expect(u.notes.some((n) => n.includes("índice"))).toBe(true)
  })

  it("publisher ausente no se adivina", () => {
    const u = computeIndependence([{ url: "https://x.org/1", title: "A very long unique title about skin", kind: "paper" }])
    expect(u.notes.some((n) => n.includes("sin publisher"))).toBe(true)
    expect(u.primaryUnits[0].publisher).toBe("")
  })
})

describe("factores individuales", () => {
  it("credibilidad: PubMed70, Wikipedia40, desconocido30 (media ponderada)", () => {
    const onlyWiki = scoreTrend(base({ sources: [wiki("Niacinamide"), wiki("Nicotinamide")] }))
    expect(onlyWiki.factors.credibility.value).toBe(40)
    const onlyPapers = scoreTrend(base({ sources: [paper("1", "A randomized controlled trial of X"), paper("2", "A cohort study of Y")] }))
    expect(onlyPapers.factors.credibility.value).toBe(70)
    const unknown = scoreTrend(base({ sources: [{ url: "https://x.org/1", title: "A very long unique study title", kind: "paper" }] }))
    expect(unknown.factors.credibility.value).toBe(30)
  })

  it("evidencia:0.7*mejor +0.3*segunda; sin clasificables →20; sin fuentes → null", () => {
    const s = scoreTrend(base({ sources: [paper("1", "A randomized controlled trial of X"), paper("2", "A cohort study of Y"), wiki("W")] }))
    // RCT80 + OBS60 →80*0.7+60*0.3=74 (wiki no clasificable no aporta)
    expect(s.factors.evidence.value).toBe(74)
    const unclass = scoreTrend(base({ sources: [paper("1", "Plain descriptive title"), paper("2", "Another plain title")] }))
    expect(unclass.factors.evidence.value).toBe(20)
    expect(unclass.factors.evidence.explanation).toContain("no aporta validez")
    const none = scoreTrend(base({ sources: [] }))
    expect(none.factors.evidence.value).toBeNull()
    expect(none.factors.evidence.missingReason).toContain("SIN_FUENTES")
  })

  it("evidencia obsoleta baja el factor (×0.8 en la fuente)", () => {
    const old = scoreTrend(
      base({ sources: [paper("1", "A randomized controlled trial of X", { publishedAt: new Date("2010-01-01") })] })
    )
    //64 (80×0.8 por obsoleta) ×0.7 — única fuente clasificable, sin segunda
    expect(old.factors.evidence.value).toBe(44.8)
  })

  it("audiencia:0 medido vs null desconocido son distintos", () => {
    const zero = scoreTrend(base({ internalMentions: 0, origin: "external" }))
    expect(zero.factors.audience.value).toBe(0)
    expect(zero.factors.audience.missingReason).toBeUndefined()
    const unknown = scoreTrend(base({ internalMentions: null }))
    expect(unknown.factors.audience.value).toBeNull()
    expect(unknown.factors.audience.missingReason).toContain("NO es prueba")
  })

  it("audiencia con tope100 y bonus origin=both", () => {
    const s = scoreTrend(base({ internalMentions: 10, origin: "both" }))
    expect(s.factors.audience.value).toBe(100) //350+15 → clamp
  })

  it("relevancia temática: léxico + categoría", () => {
    const s = scoreTrend(base())
    // todas las fuentes con léxico skin... → ratio alto
    expect(s.factors.topicRelevance.value).toBeGreaterThanOrEqual(80)
    const noSources = scoreTrend(base({ sources: [] }))
    expect(noSources.factors.topicRelevance.value).toBeNull()
  })

  it("oportunidad conservadora sin corpus", () => {
    const s = scoreTrend(base({ corpus: null }))
    expect(s.factors.opportunity.value).toBe(20)
    expect(s.factors.opportunity.explanation).toContain("CONSERVADORA")
    expect(s.overlap).toBe(100)
  })

  it("oportunidad: overlap alto con el blog → score bajo", () => {
    const s = scoreTrend(base({ corpus: { titles: ["Niacinamida para la piel"], keywords: ["niacinamida beneficios"] } }))
    expect(s.overlap).toBeGreaterThanOrEqual(50)
    expect(s.factors.opportunity.value).toBeLessThan(50)
  })

  it("score total siempre dentro de [0,100] con entradas extremas", () => {
    const weird = scoreTrend({
      category: "desconocida",
      internalMentions: 9999,
      origin: "both",
      sources: [{ url: "https://x.org/a", title: "Randomized controlled trial of something", kind: "paper", publishedAt: new Date("1990-01-01") }],
      corpus: null,
      history: { observations: 9, newSourcesInWindow: 100000 },
      now: NOW,
    })
    expect(weird.total).toBeGreaterThanOrEqual(0)
    expect(weird.total).toBeLessThanOrEqual(100)
    expect(weird.factors.momentum.value).toBe(100)
    expect(weird.factors.audience.value).toBe(100)
  })
})

describe("confidence", () => {
  const confIn = (over: Partial<Parameters<typeof computeConfidence>[0]> = {}) => ({
    coverage: 1,
    independentPrimarySources: 3,
    primaryUnitCount: 3,
    classifiableRatio: 1,
    conflict: false,
    ...over,
  })

  it("HIGH alcanzable con cobertura+fuentes+clasificables suficientes", () => {
    const c = computeConfidence(confIn())
    expect(c.rawScore).toBeGreaterThanOrEqual(CONFIDENCE_THRESHOLDS.HIGH)
    expect(c.level).toBe("HIGH")
    expect(c.restrictions).toHaveLength(0)
  })

  it("thresholds: por debajo de0.55 → LOW", () => {
    const c = computeConfidence(confIn({ coverage: 0.6, independentPrimarySources: 0, primaryUnitCount: 0, classifiableRatio: 0 }))
    expect(c.rawScore).toBeLessThan(CONFIDENCE_THRESHOLDS.MEDIUM)
    expect(c.level).toBe("LOW")
    expect(c.restrictions.some((r) => r.includes("cero fuentes primarias"))).toBe(true)
  })

  it("contradicción → tope MEDIUM aunque el score alcance HIGH", () => {
    const c = computeConfidence(confIn({ conflict: true }))
    expect(c.level).toBe("MEDIUM")
    expect(c.restrictions.some((r) => r.includes("contradictoria"))).toBe(true)
  })

  it("fuente primaria única → jamás HIGH", () => {
    const c = computeConfidence(confIn({ independentPrimarySources: 1, primaryUnitCount: 1, classifiableRatio: 1 }))
    expect(c.level).not.toBe("HIGH")
    expect(c.restrictions.some((r) => r.includes("una sola fuente primaria"))).toBe(true)
  })

  it("cero fuentes clasificables → reduce la confianza (tope MEDIUM)", () => {
    const c = computeConfidence(confIn({ classifiableRatio: 0 }))
    expect(c.level).toBe("MEDIUM")
    expect(c.restrictions.some((r) => r.includes("clasificable"))).toBe(true)
  })

  it("sin fuentes primarias → LOW", () => {
    const c = computeConfidence(confIn({ primaryUnitCount: 0, independentPrimarySources: 0, classifiableRatio: 0 }))
    expect(c.level).toBe("LOW")
  })

  it("en scoreTrend: wiki-solo termina LOW", () => {
    const s = scoreTrend(base({ sources: [wiki("Niacinamide"), wiki("Nicotinamide")] }))
    expect(s.confidence.level).toBe("LOW")
    expect(s.confidence.inputs.independentPrimarySources).toBe(0)
  })

  it("en scoreTrend: papers múltiples clasificables sin conflicto → ≥MEDIUM", () => {
    const s = scoreTrend(base())
    expect(["MEDIUM", "HIGH"]).toContain(s.confidence.level)
    expect(s.evidenceConflict).toBe(false)
  })
})

describe("conflicto en scoreTrend", () => {
  it("dos RCTs con resultados opuestos → conflict=true y confidence capada", () => {
    const s = scoreTrend(
      base({
        sources: [
          paper("1", "Randomized controlled trial of niacinamide", { excerpt: "Hydration significantly improved with treatment." }),
          paper("2", "Randomized controlled trial of nicotinamide", { excerpt: "There was no significant difference between groups." }),
          paper("3", "A cohort study of niacinamide users", { excerpt: "Users reported benefits." }),
        ],
      })
    )
    expect(s.evidenceConflict).toBe(true)
    expect(s.confidence.level).toBe("MEDIUM")
    expect(s.conflictReason).toContain("opuestas")
  })

  it("un duplicado con frases opuestas NO genera conflicto (dedupe antes)", () => {
    const dup = paper("1", "Randomized controlled trial of X", { excerpt: "No significant difference was found. Hydration significantly improved." })
    const s = scoreTrend(base({ sources: [dup, dup, paper("2", "A cohort study of Y")] }))
    expect(s.evidenceConflict).toBe(false)
  })
})

// ── Hardening M2.1.2: entradas numéricas inválidas ────────────────────────

describe("hardening — NaN/Infinity nunca contaminan el score", () => {
  it("audiencia NaN → null INVALID_AUDIENCE (no0 artificial)", () => {
    const a = computeAudience(NaN, "both")
    expect(a.value).toBeNull()
    expect(a.missingReason).toContain("INVALID_AUDIENCE")
    expect(a.missingReason).toContain("NaN")
  })

  it("audiencia ±Infinity → null INVALID_AUDIENCE", () => {
    expect(computeAudience(Infinity).value).toBeNull()
    expect(computeAudience(-Infinity).value).toBeNull()
  })

  it("audiencia negativa → null INVALID_AUDIENCE (no es una medición)", () => {
    const a = computeAudience(-5, "external")
    expect(a.value).toBeNull()
    expect(a.missingReason).toContain("negativo")
  })

  it("audiencia enorme → tope100, no se desborda", () => {
    expect(computeAudience(1e9, "both").value).toBe(100)
  })

  it("momentum con crecimiento NaN/±Infinity → null INVALID_GROWTH", () => {
    expect(computeMomentum({ observations: 3, newSourcesInWindow: NaN }).missingReason).toContain("INVALID_GROWTH")
    expect(computeMomentum({ observations: 3, newSourcesInWindow: Infinity }).value).toBeNull()
    expect(computeMomentum({ observations: 3, newSourcesInWindow: -Infinity }).value).toBeNull()
  })

  it("momentum con observaciones NaN → null INVALID_HISTORY", () => {
    const m = computeMomentum({ observations: NaN, newSourcesInWindow: 5 })
    expect(m.value).toBeNull()
    expect(m.missingReason).toContain("INVALID_HISTORY")
  })

  it("momentum con crecimiento negativo medido →0 válido (clamp, no null)", () => {
    const m = computeMomentum({ observations: 3, newSourcesInWindow: -3 })
    expect(m.value).toBe(0)
  })

  it("scoreTrend con menciones NaN → audience null, total FINITO y coverage sin ese factor", () => {
    const s = scoreTrend(base({ internalMentions: NaN }))
    expect(s.factors.audience.value).toBeNull()
    expect(s.factors.audience.missingReason).toContain("INVALID_AUDIENCE")
    expect(Number.isFinite(s.total)).toBe(true)
    expect(s.total).toBeGreaterThanOrEqual(0)
    expect(s.total).toBeLessThanOrEqual(100)
    expect(s.coverage).toBeCloseTo(0.9, 5) // momentum+cred+evid+topic+opp (0.9) sin audience
  })

  it("scoreTrend con menciones negativas → excluida del total", () => {
    const s = scoreTrend(base({ internalMentions: -5 }))
    expect(s.factors.audience.value).toBeNull()
    expect(Number.isFinite(s.total)).toBe(true)
    expect(s.coverage).toBeCloseTo(0.9, 5)
  })

  it("computeConfidence con entradas no finitas → LOW con INVALID_INPUT", () => {
    const c = computeConfidence({
      coverage: NaN,
      independentPrimarySources: Infinity,
      primaryUnitCount: 3,
      classifiableRatio: 1,
      conflict: false,
    })
    expect(c.level).toBe("LOW")
    expect(c.rawScore).toBe(0)
    expect(c.restrictions.some((r) => r.includes("INVALID_INPUT"))).toBe(true)
  })

  it("regresión: puntuaciones normales intactas tras el hardening", () => {
    const s = scoreTrend(base())
    expect(s.factors.momentum.value).toBe(92.9) //40·log2(5)
    expect(s.factors.credibility.value).toBe(60) // (70+70+40)/3
    expect(s.factors.evidence.value).toBe(74) // 80·0.7+60·0.3
    expect(s.factors.topicRelevance.value).toBe(100)
    expect(s.factors.audience.value).toBe(85) //2·35+15
    expect(s.factors.opportunity.value).toBe(87) // (100−0)·(0.5+0.5·0.74)
    expect(s.coverage).toBe(1)
    expect(s.total).toBe(82) // Σ(w·v) redondeado — pin de regresión
    expect(s.confidence.level).toBe("HIGH")
  })
})

describe("computeOpportunity — blindaje de la función exportada", () => {
  const corpus: ContentCorpus = { titles: ["Rutina para piel grasa"] }

  it("evidence=200 (fuera de rango) → se acota a100 y el resultado queda ≤100", () => {
    const r = computeOpportunity("Niacinamida", "niacinamide", corpus, 200)
    expect(r.value).not.toBeNull()
    expect(r.value as number).toBeLessThanOrEqual(100)
    expect(r.value as number).toBeGreaterThanOrEqual(0)
    expect(Number.isFinite(r.value)).toBe(true)
  })

  it("evidence=-50 → se acota a0 (factor neutral0.5)", () => {
    const r = computeOpportunity("Niacinamida", "niacinamide", corpus, -50)
    expect(r.value).toBe(50) // overlap0 →100·(0.5+0)
    expect(Number.isFinite(r.value)).toBe(true)
  })

  it("evidence NaN/±Infinity → neutral0.5 (desconocida, no0)", () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      const r = computeOpportunity("Niacinamida", "niacinamide", corpus, bad)
      // neutral0.5 → (0.5 +0.5·0.5)=0.75 →100·0.75=75 (gap completo)
      expect(r.value).toBe(75)
      expect(Number.isFinite(r.value)).toBe(true)
      expect(r.explanation).toContain("inválida")
    }
  })

  it("resultado SIEMPRE acotado a0-100 con evidencia válida", () => {
    for (const e of [0, 50, 100]) {
      const r = computeOpportunity("Niacinamida", "niacinamide", corpus, e)
      expect(r.value as number).toBeGreaterThanOrEqual(0)
      expect(r.value as number).toBeLessThanOrEqual(100)
      expect(r.overlap).toBeGreaterThanOrEqual(0)
      expect(r.overlap).toBeLessThanOrEqual(100)
    }
  })
})

describe("hardening — deduplicación de URLs (tracking vs identidad)", () => {
  const art = (url: string, title: string): SourceInput => ({ url, title, publisher: "Journal X", kind: "paper" })

  it("a) URL idéntica con tracking diferente → duplicada (una sola unidad)", () => {
    const u = computeIndependence([
      art("https://j.example.org/a?id=5&utm_source=fb&utm_campaign=x", "A very long unique study title about skin"),
      art("https://j.example.org/a?fbclid=xyz&id=5", "A very long unique study title about skin"),
    ])
    expect(u.units).toHaveLength(1)
  })

  it("b) URLs con identificador de artículo DIFERENTE → NO duplicadas", () => {
    const u = computeIndependence([
      art("https://j.example.org/a?id=111", "First long study title about dermatitis"),
      art("https://j.example.org/a?id=222", "Second long study title about dermatitis"),
    ])
    expect(u.units).toHaveLength(2)
  })

  it("c) URLs equivalentes con/sin barra final → duplicadas", () => {
    const u = computeIndependence([
      art("https://x.org/p/1/", "A very long unique study title about skin"),
      art("https://x.org/p/1", "A very long unique study title about skin"),
    ])
    expect(u.units).toHaveLength(1)
  })

  it("d) mismo PMID en URLs diferentes (con tracking) → duplicadas", () => {
    const u = computeIndependence([
      art("https://pubmed.ncbi.nlm.nih.gov/12345/?utm_source=ncbi", "A very long unique study title about skin"),
      art("https://www.ncbi.nlm.nih.gov/pubmed/12345/", "A very long unique study title about skin"),
    ])
    expect(u.units).toHaveLength(1)
    expect(u.independentPrimaryCount).toBe(1)
  })
})

// ── M2.1.3: la categoría de confidence NUNCA depende del redondeo visual ──

describe("confidence — fronteras sin redondeo previo (M2.1.3)", () => {
  // raw =0.4·cov +0.3·min(indep/3,1) +0.3·ratio ; con indep=3 →0.3 y ratio=1 →0.3
  // (rawScore es SOLO presentación a1 decimal; la categoría usa precisión completa)
  const mkCov = (coverage: number, ratio =1) => ({
    coverage,
    independentPrimarySources: 3,
    primaryUnitCount: 3,
    classifiableRatio: ratio,
    conflict: false,
  })
  const round1 = (n: number) => Math.round(n * 10) / 10

  it("en torno a0.75 (0.749/0.750/0.751) → MEDIUM: el corte HIGH sigue en0.80", () => {
    for (const cov of [0.3725, 0.375, 0.3775]) {
      const expected = 0.4 * cov + 0.6
      const c = computeConfidence(mkCov(cov))
      expect(c.rawScore).toBe(round1(expected)) // presentación redondeada
      expect(c.level).toBe("MEDIUM") // <0.80 → jamás HIGH por redondeo
    }
  })

  it("umbral HIGH exacto:0.799→MEDIUM ·0.800→HIGH ·0.801→HIGH", () => {
    const cases = [
      [0.4975, "MEDIUM"],
      [0.5, "HIGH"],
      [0.5025, "HIGH"],
    ] as const
    for (const [cov, level] of cases) {
      const c = computeConfidence(mkCov(cov))
      expect(c.level).toBe(level)
    }
    expect(computeConfidence(mkCov(0.5)).rawScore).toBe(0.8) // presentación de0.800
  })

  it("DEFECTO CORREGIDO: raw0.77 exacto (caso retinol) → MEDIUM aunque el valor mostrado redondee a0.8", () => {
    const c = computeConfidence(mkCov(0.8, 0.5)) //0.32+0.3+0.15=0.77
    expect(c.rawScore).toBe(0.8) // presentación redondeada…
    expect(c.level).toBe("MEDIUM") // …pero la categoría usa precisión completa (<0.80)
  })

  it("límite MEDIUM:0.549→LOW ·0.550→MEDIUM ·0.551→MEDIUM (cov0.4 + ratio variable)", () => {
    const cases = [
      [0.2966666666666667, "LOW"],
      [0.3, "MEDIUM"],
      [0.30333333333333334, "MEDIUM"],
    ] as const
    for (const [ratio, level] of cases) {
      const expected = 0.4 * 0.4 + 0.3 + 0.3 * ratio
      const c = computeConfidence(mkCov(0.4, ratio))
      expect(c.rawScore).toBe(round1(expected))
      expect(c.level).toBe(level)
    }
  })

  it("LOW genuino por umbral (sin caps): raw0.40 → LOW con restrictions vacías", () => {
    const c = computeConfidence(mkCov(0.1, 0.2)) //0.04+0.3+0.06=0.40
    expect(c.rawScore).toBe(0.4)
    expect(c.level).toBe("LOW")
    expect(c.restrictions).toHaveLength(0) // es el umbral, no un cap
  })
})
