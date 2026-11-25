import { describe, it, expect } from "vitest"
import {
  EDITORIAL_WEIGHTS,
  EDITORIAL_THRESHOLDS,
  contentGapFactor,
  audienceFactor,
  scientificFactor,
  platformFitFactor,
  saasFactor,
  freshnessFactor,
  scoreEditorialOpportunity,
  type EditorialContext,
  type TrendSignals,
} from "@/lib/editorial/scoring"
import type { GapEvaluation } from "@/lib/editorial/gap"
import { buildCorpusIndex } from "@/lib/editorial/corpus-index"
import { evaluateGap } from "@/lib/editorial/gap"
import { REAL_CORPUS } from "./fixtures/editorial-corpus"

const NOW = new Date("2026-06-01T00:00:00Z")

const gap = (over: Partial<GapEvaluation> = {}): GapEvaluation => ({
  status: "ANGLE_GAP",
  topicCoverage: "COVERED",
  reasons: ["gap de ángulo verificado"],
  evidence: { publicItems: [], unpublishedItems: [], guideItems: [], knowledgeItems: [], keywordItems: [] },
  demandSignal: null,
  saturation: 1,
  query: { topic: "acné" },
  ...over,
})

const ctx = (over: Partial<EditorialContext> = {}): EditorialContext => ({
  platform: "INSTAGRAM",
  format: "CAROUSEL",
  audience: "CONCRETE_CONCERN",
  saasAngle: "ANALYZER",
  freshness: { kind: "EVERGREEN" },
  now: NOW,
  ...over,
})

const trend = (over: Partial<TrendSignals> = {}): TrendSignals => ({
  evidence: 65,
  confidence: "HIGH",
  conflict: false,
  action: "MONITOR",
  evidenceClass: "RCT",
  ...over,
})

// ── Pesos ─────────────────────────────────────────────────────────────────

describe("pesos centralizados", () => {
  it("suman1.0 y coinciden con la especificación M3.2", () => {
    const sum = Object.values(EDITORIAL_WEIGHTS).reduce((a, b) => a + b, 0)
    expect(sum).toBeCloseTo(1, 10)
    expect(EDITORIAL_WEIGHTS).toEqual({
      contentGap: 0.3, audienceRelevance: 0.2, scientificConfidence: 0.2,
      platformFit: 0.15, saasRelevance: 0.1, freshness: 0.05,
    })
    expect(EDITORIAL_THRESHOLDS.HIGH).toBe(75)
    expect(EDITORIAL_THRESHOLDS.MEDIUM).toBe(55)
  })
})

// ── Factor A: Content Gap ─────────────────────────────────────────────────

describe("contentGapFactor", () => {
  it("mapea cada estado de E2 con diferenciación clara", () => {
    expect(contentGapFactor(gap({ status: "ANGLE_GAP" })).value).toBe(100)
    expect(contentGapFactor(gap({ status: "TOPIC_PARTIAL" })).value).toBe(60)
    expect(contentGapFactor(gap({ status: "NEEDS_REVIEW", topicCoverage: "PARTIAL" })).value).toBe(40)
    expect(contentGapFactor(gap({ status: "TOPIC_COVERED" })).value).toBe(10)
    expect(contentGapFactor(gap({ status: "ANGLE_COVERED" })).value).toBe(5)
  })

  it("NEEDS_REVIEW NO es gap confirmado (menor que TOPIC_PARTIAL)", () => {
    const r = contentGapFactor(gap({ status: "NEEDS_REVIEW", topicCoverage: "PARTIAL" }))
    expect(r.value).toBeLessThan(60)
    expect(r.reason).toContain("NO es gap confirmado")
  })

  it("UNKNOWN → null (excluido), nunca0 ni100", () => {
    const r = contentGapFactor(gap({ status: "UNKNOWN", topicCoverage: "UNKNOWN" }))
    expect(r.value).toBeNull()
    expect(r.missingReason).toContain("GAP_UNKNOWN")
  })
})

// ── Factor B: Audience ────────────────────────────────────────────────────

describe("audienceFactor", () => {
  it("mapea segmentos con justificación reproducible", () => {
    expect(audienceFactor(ctx({ audience: "CONCRETE_CONCERN" })).value).toBe(90)
    expect(audienceFactor(ctx({ audience: "BEGINNER" })).value).toBe(80)
    expect(audienceFactor(ctx({ audience: "ENTHUSIAST" })).value).toBe(65)
    expect(audienceFactor(ctx({ audience: "GENERAL_EDUCATION" })).value).toBe(60)
    expect(audienceFactor(ctx({ audience: "BEGINNER" })).reason).toContain("Principiantes")
  })

  it("sin segmento → null (no se inventa engagement)", () => {
    const r = audienceFactor(ctx({ audience: undefined }))
    expect(r.value).toBeNull()
    expect(r.missingReason).toContain("no se inventan métricas")
  })
})

// ── Factor C: Scientific Confidence ───────────────────────────────────────

describe("scientificFactor", () => {
  it("HIGH confidence NO sube la evidencia: evidence manda", () => {
    expect(scientificFactor(trend({ evidence: 65, confidence: "HIGH" })).value).toBe(65)
    // confidence solo ajusta fiabilidad
    expect(scientificFactor(trend({ evidence: 65, confidence: "MEDIUM" })).value).toBe(58.5)
    expect(scientificFactor(trend({ evidence: 65, confidence: "LOW" })).value).toBe(48.8) //65×0.75=48.75→round1
  })

  it("confidence HIGH con evidencia BAJA sigue siendo baja", () => {
    const r = scientificFactor(trend({ evidence: 25, confidence: "HIGH", evidenceClass: null }))
    expect(r.value).toBeLessThanOrEqual(EDITORIAL_THRESHOLDS.PRECLINICAL_CAP)
    expect(r.value).toBe(25) // evidencia25 con clase desconocida → tope preclínico no baja (25<35)
  })

  it("evidencia PRECLÍNICA nunca supera el tope35", () => {
    const r = scientificFactor(trend({ evidence: 80, confidence: "HIGH", evidenceClass: "PRECLINICAL" }))
    expect(r.value).toBe(35)
    expect(r.reason).toContain("PRECLÍNICA")
  })

  it("conflicto penaliza ×0.7", () => {
    expect(scientificFactor(trend({ evidence: 100, confidence: "HIGH", conflict: true })).value).toBe(70)
  })

  it("sin señales / evidencia null / NaN → null con reason", () => {
    expect(scientificFactor(null).value).toBeNull()
    expect(scientificFactor(undefined).value).toBeNull()
    expect(scientificFactor(trend({ evidence: null })).value).toBeNull()
    expect(scientificFactor(trend({ evidence: NaN })).missingReason).toContain("EVIDENCE_UNKNOWN")
    expect(scientificFactor(trend({ evidence: Infinity })).value).toBeNull()
  })
})

// ── Factor D: Platform Fit ────────────────────────────────────────────────

describe("platformFitFactor", () => {
  it("combinaciones válidas e inválidas", () => {
    expect(platformFitFactor(ctx(), gap()).value).toBe(70) // IG+CAROUSEL
    expect(platformFitFactor(ctx({ platform: "WEBSITE", format: "REEL" }), gap()).value).toBe(25)
    expect(platformFitFactor(ctx({ platform: "PINTEREST", format: "PIN" }), gap()).value).toBe(70)
    expect(platformFitFactor(ctx({ platform: "WEBSITE", format: "ARTICLE" }), gap()).value).toBe(70)
    expect(platformFitFactor(ctx({ platform: "WEBSITE", format: "REEL" }), gap()).reason).toContain("NO habitual")
  })

  it("bonifica coincidencia con el formato sugerido (aliases ES)", () => {
    const g = gap({ query: { topic: "acné", suggestedFormat: "carrusel" } })
    expect(platformFitFactor(ctx({ format: "CAROUSEL" }), g).value).toBe(85)
    expect(platformFitFactor(ctx({ format: "REEL" }), g).value).toBe(70) // no coincide
  })

  it("saturación penaliza artículos en web propia", () => {
    const g = gap({ saturation: 3 })
    expect(platformFitFactor(ctx({ platform: "WEBSITE", format: "ARTICLE" }), g).value).toBe(60)
  })
})

// ── Factor E: SaaS Relevance ──────────────────────────────────────────────

describe("saasFactor", () => {
  it("solo funcionalidades reales; NONE conserva valor educativo", () => {
    expect(saasFactor(ctx({ saasAngle: "ANALYZER" })).value).toBe(90)
    expect(saasFactor(ctx({ saasAngle: "KNOWLEDGE" })).value).toBe(75)
    expect(saasFactor(ctx({ saasAngle: "GUIDES" })).value).toBe(70)
    expect(saasFactor(ctx({ saasAngle: "SKIN_DIARY" })).value).toBe(65)
    expect(saasFactor(ctx({ saasAngle: "NONE" })).value).toBe(45) // sin CTA ≠0
    expect(saasFactor(ctx({ saasAngle: "NONE" })).reason).toContain("conserva su valor")
  })

  it("sin ángulo declarado → null (no asume conexión promocional)", () => {
    const r = saasFactor(ctx({ saasAngle: undefined }))
    expect(r.value).toBeNull()
    expect(r.missingReason).toContain("SAAS_ANGLE_UNKNOWN")
  })
})

// ── Factor F: Freshness ───────────────────────────────────────────────────

describe("freshnessFactor", () => {
  it("tipos con fechas reales", () => {
    expect(freshnessFactor(ctx({ freshness: { kind: "RECENT_RESEARCH" } })).value).toBe(90)
    expect(freshnessFactor(ctx({ freshness: { kind: "SEASONAL" } })).value).toBe(80)
    expect(freshnessFactor(ctx({ freshness: { kind: "EVERGREEN" } })).value).toBe(60)
    expect(freshnessFactor(ctx({ freshness: { kind: "NEEDS_VERIFICATION" } })).value).toBe(40)
  })

  it("fecha reciente ≤90 días → +10 con tope100", () => {
    const d = new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1000)
    expect(freshnessFactor(ctx({ freshness: { kind: "RECENT_RESEARCH", date: d } })).value).toBe(100)
    const e = new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1000)
    expect(freshnessFactor(ctx({ freshness: { kind: "EVERGREEN", date: e } })).value).toBe(70)
  })

  it("sin kind: deriva de la fecha real; sin nada → null (no inventa urgencia)", () => {
    const d = new Date(NOW.getTime() - 10 * 24 * 60 * 60 * 1000)
    expect(freshnessFactor(ctx({ freshness: { date: d } })).value).toBe(100) // ≤180d → research +10
    expect(freshnessFactor(ctx({ freshness: null })).value).toBeNull()
    expect(freshnessFactor(ctx({ freshness: undefined })).value).toBeNull()
    expect(freshnessFactor(ctx({ freshness: { kind: "UNKNOWN" } })).missingReason).toContain("no se inventa urgencia")
  })

  it("fecha futura → warning en reason, valor finito", () => {
    const f = new Date(NOW.getTime() + 40 * 24 * 60 * 60 * 1000)
    const r = freshnessFactor(ctx({ freshness: { kind: "RECENT_RESEARCH", date: f } }))
    expect(r.reason).toContain("futura")
    expect(Number.isFinite(r.value)).toBe(true)
  })
})

// ── Integración: scoreEditorialOpportunity ────────────────────────────────

describe("scoreEditorialOpportunity — orquestador", () => {
  it("caso completo verde: score exacto y prioridad HIGH", () => {
    // suma: gap100(30)+aud80(16)+sci40(8)+fit70(10.5)+saas75(7.5)+fresh60(3)=75.0
    const r = scoreEditorialOpportunity(gap(), ctx({ audience: "BEGINNER", saasAngle: "KNOWLEDGE" }), trend({ evidence: 40 }))
    expect(r.totalScore).toBe(75)
    expect(r.coverage).toBe(1)
    expect(r.priority).toBe("HIGH")
    expect(r.unknownFactors).toHaveLength(0)
    expect(r.breakdown.contentGap.value).toBe(100)
    expect(r.query.topic).toBe("acné")
    expect(r.platform).toBe("INSTAGRAM")
    expect(r.format).toBe("CAROUSEL")
    expect(Object.keys(r)).not.toContain("publish") // prioriza, no autoriza
    expect(Object.keys(r)).not.toContain("approved")
  })

  it("threshold HIGH:75 exacto → HIGH;74.8 → MEDIUM", () => {
    const hi = scoreEditorialOpportunity(gap(), ctx({ audience: "BEGINNER", saasAngle: "KNOWLEDGE" }), trend({ evidence: 40 }))
    expect(hi.totalScore).toBe(75)
    expect(hi.priority).toBe("HIGH")
    const lo = scoreEditorialOpportunity(gap(), ctx({ audience: "BEGINNER", saasAngle: "KNOWLEDGE" }), trend({ evidence: 39 }))
    expect(lo.totalScore).toBeLessThan(75)
    expect(lo.priority).toBe("MEDIUM")
    expect(lo.warnings.join(" ")).toContain("evidencia M2 débil")
  })

  it("threshold MEDIUM:55 exacto → MEDIUM;54.8 → LOW", () => {
    // gap ANGLE_COVERED(1.5)+aud90(18)+sci65(13)+fit70(10.5)+saas90(9)+fresh60(3)=55.0
    const mid = scoreEditorialOpportunity(
      gap({ status: "ANGLE_COVERED" }), ctx(), trend({ evidence: 65 })
    )
    expect(mid.totalScore).toBe(55)
    expect(mid.priority).toBe("MEDIUM")
    const below = scoreEditorialOpportunity(
      gap({ status: "ANGLE_COVERED" }), ctx(), trend({ evidence: 64 })
    )
    expect(below.totalScore).toBe(54.8)
    expect(below.priority).toBe("LOW")
  })

  it("coverage0.75 <0.8 → jamás HIGH aunque el score sea alto", () => {
    const r = scoreEditorialOpportunity(
      gap(),
      ctx({ audience: undefined, freshness: null }), // −0.20−0.05 → coverage0.75
      trend({ evidence: 90 })
    )
    expect(r.coverage).toBe(0.75)
    expect(r.totalScore).toBeGreaterThan(75)
    expect(r.priority).toBe("MEDIUM")
    expect(r.warnings.join(" ")).toContain("scoring incompleto")
    expect(r.unknownFactors).toContain("audienceRelevance")
    expect(r.unknownFactors).toContain("freshness")
    expect(r.warnings.join(" ")).toContain("NO equivale a una evaluación completa")
  })

  it("coverage0.8 exacto SÍ permite HIGH", () => {
    const r = scoreEditorialOpportunity(
      gap(),
      ctx({ audience: undefined }), // solo audience desconocido → coverage0.8
      trend({ evidence: 95 })
    )
    expect(r.coverage).toBe(0.8)
    expect(r.priority).toBe("HIGH")
    expect(r.unknownFactors).toContain("audienceRelevance")
    expect(r.unknownFactors).not.toContain("freshness")
  })
})

// ── Guardas de seguridad (Fase4) ──────────────────────────────────────────

describe("guardas de seguridad", () => {
  it("NEEDS_REVIEW de E2 jamás es oportunidad confirmada", () => {
    const r = scoreEditorialOpportunity(
      gap({ status: "NEEDS_REVIEW", topicCoverage: "PARTIAL" }),
      ctx(), trend({ evidence: 90 })
    )
    expect(r.priority).toBe("NEEDS_REVIEW")
    expect(r.warnings.join(" ")).toContain("no es una oportunidad confirmada")
  })

  it("UNKNOWN de E2 → NEEDS_REVIEW y contentGap excluido", () => {
    const r = scoreEditorialOpportunity(
      gap({ status: "UNKNOWN", topicCoverage: "UNKNOWN" }), ctx(), trend()
    )
    expect(r.priority).toBe("NEEDS_REVIEW")
    expect(r.breakdown.contentGap.value).toBeNull()
    expect(r.unknownFactors).toContain("contentGap")
  })

  it("confidence LOW de M2 → tope MEDIUM", () => {
    const r = scoreEditorialOpportunity(gap(), ctx(), trend({ evidence: 90, confidence: "LOW" }))
    expect(r.totalScore).toBeGreaterThan(75) // el score es alto…
    expect(r.priority).toBe("MEDIUM") // …pero LOW confidence no permite HIGH
    expect(r.warnings.join(" ")).toContain("confidence de M2 LOW")
  })

  it("evidencia débil (<40) jamás genera prioridad elevada", () => {
    const r = scoreEditorialOpportunity(gap(), ctx(), trend({ evidence: 30, evidenceClass: "OBSERVATIONAL" }))
    expect(r.priority).not.toBe("HIGH")
    expect(r.warnings.join(" ")).toContain("evidencia M2 débil")
  })

  it("conflicto científico → warning + tope MEDIUM", () => {
    const r = scoreEditorialOpportunity(gap(), ctx(), trend({ evidence: 90, conflict: true }))
    expect(r.priority).toBe("MEDIUM")
    expect(r.warnings.join(" ")).toContain("Conflicto científico")
  })

  it("trend DISCARD de M2 no se convierte en oportunidad de alta prioridad", () => {
    const r = scoreEditorialOpportunity(gap(), ctx(), trend({ evidence: 90, action: "DISCARD" }))
    expect(r.priority).toBe("MEDIUM")
    expect(r.warnings.join(" ")).toContain("DESCARTADA en M2")
  })

  it("sin señales M2 → nunca HIGH (evidencia desconocida)", () => {
    const r = scoreEditorialOpportunity(gap(), ctx(), null)
    expect(r.priority).not.toBe("HIGH")
    expect(r.warnings.join(" ")).toContain("evidencia M2 desconocida")
    expect(r.unknownFactors).toContain("scientificConfidence")
  })

  it("keywords no son demanda comprobada: warning sin efecto numérico", () => {
    const withKw = scoreEditorialOpportunity(
      gap({ demandSignal: "Keywords presentes: señal POTENCIAL…" }), ctx(), trend()
    )
    expect(withKw.warnings.join(" ")).toContain("NO demanda comprobada")
    const without = scoreEditorialOpportunity(gap(), ctx(), trend())
    expect(withKw.totalScore).toBe(without.totalScore) // las keywords no mueven el score
  })

  it("TOPIC_COVERED (overlap alto) no puede volverse HIGH por el gap", () => {
    const r = scoreEditorialOpportunity(
      gap({ status: "TOPIC_COVERED", saturation: 5 }), ctx(), trend({ evidence: 90 })
    )
    expect(r.breakdown.contentGap.value).toBe(10)
    expect(r.priority).not.toBe("HIGH") // total≈56.5 → MEDIUM
    expect(r.priority).toBe("MEDIUM")
  })
})

// ── Seguridad numérica, determinismo y E2 real ────────────────────────────

describe("seguridad numérica y determinismo", () => {
  it("NaN/Infinity en evidencia → factor null, total SIEMPRE finito en [0,100]", () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      const r = scoreEditorialOpportunity(gap(), ctx(), trend({ evidence: bad }))
      expect(r.breakdown.scientificConfidence.value).toBeNull()
      expect(Number.isFinite(r.totalScore)).toBe(true)
      expect(r.totalScore).toBeGreaterThanOrEqual(0)
      expect(r.totalScore).toBeLessThanOrEqual(100)
      expect(r.unknownFactors).toContain("scientificConfidence")
    }
  })

  it("determinismo: misma entrada → resultado idéntico", () => {
    const a = scoreEditorialOpportunity(gap(), ctx(), trend())
    const b = scoreEditorialOpportunity(gap(), ctx(), trend())
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
  })

  it("integración con E2 real (datos de producción): protector solar → prioridad baja", () => {
    const index = buildCorpusIndex(REAL_CORPUS)
    const g = evaluateGap(index, { topic: "protector solar" })
    expect(g.status).toBe("TOPIC_COVERED")
    const r = scoreEditorialOpportunity(g, ctx(), trend({ evidence: 51 }))
    expect(r.breakdown.contentGap.value).toBe(10) // cubierto → poco gap
    expect(r.priority).not.toBe("HIGH")
  })

  it("integración E2 real: keyword-only (poros) → demanda advertida, gap alto", () => {
    const index = buildCorpusIndex(REAL_CORPUS)
    const g = evaluateGap(index, { topic: "poros abiertos" })
    expect(g.status).toBe("ANGLE_GAP")
    const r = scoreEditorialOpportunity(g, ctx({ audience: "BEGINNER" }), trend({ evidence: 45 }))
    expect(r.breakdown.contentGap.value).toBe(100)
    expect(r.warnings.join(" ")).toContain("NO demanda comprobada")
  })
})
