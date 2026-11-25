import { describe, it, expect } from "vitest"
import {
  buildContentBrief,
  type BriefInput,
  type BriefSource,
  type ContentBriefResult,
} from "@/lib/editorial/brief"
import {
  scoreEditorialOpportunity,
  type EditorialContext,
  type TrendSignals,
} from "@/lib/editorial/scoring"
import type { GapEvaluation } from "@/lib/editorial/gap"
import { evaluateGap } from "@/lib/editorial/gap"
import { buildCorpusIndex } from "@/lib/editorial/corpus-index"
import { REAL_CORPUS } from "./fixtures/editorial-corpus"

const NOW = new Date("2026-06-01T00:00:00Z")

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

const gapSynthetic = (over: Partial<GapEvaluation> = {}): GapEvaluation => ({
  status: "ANGLE_GAP",
  topicCoverage: "COVERED",
  reasons: ["Tema públicamente cubierto pero sin coincidencia del ángulo: posible GAP de ángulo."],
  evidence: { publicItems: [], unpublishedItems: [], guideItems: ["Guía existente del tema"], knowledgeItems: [], keywordItems: [] },
  demandSignal: null,
  saturation: 1,
  query: { topic: "acné", angle: "marcas post-acné" },
  ...over,
})

const RCT_SOURCE: BriefSource = {
  url: "https://pubmed.ncbi.nlm.nih.gov/43047220/",
  title: "A Randomized Controlled Study of an HMWHA-Containing Mask in Skin Repair",
  publisher: "PubMed",
  kind: "paper",
  excerpt: "A randomized, double-blind, placebo-controlled trial in participants with dry skin.",
  publishedAt: new Date("2026-11-05"),
}

const OBS_SOURCE: BriefSource = {
  url: "https://pubmed.ncbi.nlm.nih.gov/43048974/",
  title: "Dermatological conditions in endurance athletes: prevalence and associated factors",
  publisher: "PubMed",
  kind: "paper",
  excerpt: "Cross-sectional observational study of dermatological conditions.",
  publishedAt: new Date("2026-11-16"),
}

const PRECLINICAL_SOURCE: BriefSource = {
  url: "https://pubmed.ncbi.nlm.nih.gov/42939784/",
  title: "Retinol Stimulates Growth Factor Production in an in vitro Skin Model",
  publisher: "PubMed",
  kind: "paper",
  excerpt: "In vitro experiments and a murine model were used.",
  publishedAt: new Date("2026-10-20"),
}

const DEFAULT_SOURCES = [RCT_SOURCE, OBS_SOURCE]

function makeBrief(
  opts: {
    gap?: GapEvaluation
    ctx?: EditorialContext
    trend?: TrendSignals | null
    sources?: BriefSource[]
    score?: BriefInput["score"]
  } = {}
): ContentBriefResult {
  const g = opts.gap ?? gapSynthetic()
  const c = opts.ctx ?? ctx()
  const t = opts.trend === undefined ? trend() : opts.trend
  const s = opts.score ?? scoreEditorialOpportunity(g, c, t)
  return buildContentBrief({ gap: g, context: c, score: s, trend: t, sources: opts.sources ?? DEFAULT_SOURCES, now: NOW })
}

describe("Content Brief — identificación y estructura", () => {
  it("caso completo: READY_FOR_REVIEW con campos de identificación", () => {
    const b = makeBrief()
    expect(b.status).toBe("READY_FOR_REVIEW")
    expect(b.isComplete).toBe(true)
    expect(b.id).toMatch(/^brief-[0-9a-f]{8}$/)
    expect(b.identification.topic).toBe("acné")
    expect(b.identification.angle).toBe("marcas post-acné")
    expect(b.identification.audienceLabel).toContain("preocupación concreta")
    expect(b.identification.intent).toBeTruthy()
    expect(b.identification.language).toBe("es")
  })

  it("el brief NO contiene campos de publicación/aprobación/permisos", () => {
    const b = makeBrief()
    const keys = Object.keys(b)
    for (const forbidden of ["publish", "approved", "autoPublish", "permission", "published"]) {
      expect(keys).not.toContain(forbidden)
    }
    expect(JSON.stringify(b)).not.toContain('"publish"')
  })

  it("el plan de contenido respeta plataforma y formato de E3", () => {
    const b = makeBrief({ ctx: ctx({ platform: "WEBSITE", format: "ARTICLE" }) })
    expect(b.contentPlan.platform).toBe("WEBSITE")
    expect(b.contentPlan.format).toBe("ARTICLE")
    expect(b.contentPlan.narrativeStructure[0]).toContain("H1 con intención de búsqueda")
    expect(b.contentPlan.objective).toContain("premium") // estética declarada
    expect(b.contentPlan.keyPoints).toContain("acné")
    expect(b.contentPlan.keyPoints).toContain("marcas post-acné")
    expect(b.contentPlan.hookSuggestion).toContain("E5") // marcado como sugerido, se reescibe
  })

  it("combinación plataforma/formato no válida se expone como advertencia", () => {
    const b = makeBrief({ ctx: ctx({ platform: "WEBSITE", format: "REEL" }) })
    expect(b.status).toBe("READY_FOR_REVIEW")
    expect(b.justification.e3Breakdown.platformFit.value).toBe(25)
    expect(b.justification.e3Breakdown.platformFit.reason).toContain("NO habitual")
    expect(b.humanReview.warnings.join(" ")).toContain("no habitual")
  })
})

describe("Content Brief — estados de E3 y E2", () => {
  it("E3 NEEDS_REVIEW → brief NEEDS_REVIEW", () => {
    const g = gapSynthetic({ status: "NEEDS_REVIEW", topicCoverage: "PARTIAL" })
    const b = makeBrief({ gap: g })
    expect(b.justification.e3Priority).toBe("NEEDS_REVIEW")
    expect(b.status).toBe("NEEDS_REVIEW")
    expect(b.humanReview.editorialReadiness).toBe("NEEDS_REVIEW")
  })

  it("E2 UNKNOWN → NEEDS_REVIEW, nunca oportunidad confirmada", () => {
    const g = gapSynthetic({ status: "UNKNOWN", topicCoverage: "UNKNOWN" })
    const b = makeBrief({ gap: g })
    expect(b.status).toBe("NEEDS_REVIEW")
    expect(b.justification.e2Status).toBe("UNKNOWN")
    expect(b.isComplete).toBe(false)
  })

  it("E2 TOPIC_COVERED → brief posible pero con gap bajo (score MEDIUM)", () => {
    const g = gapSynthetic({ status: "TOPIC_COVERED", saturation: 4, reasons: ["Cobertura pública saturada."] })
    const b = makeBrief({ gap: g })
    expect(b.justification.e2Status).toBe("TOPIC_COVERED")
    expect(b.justification.e3Breakdown.contentGap.value).toBe(10)
    expect(["READY_FOR_REVIEW", "NEEDS_REVIEW"]).toContain(b.status)
  })

  it("E2 TOPIC_PARTIAL → brief listo con justificación de cobertura parcial", () => {
    const g = gapSynthetic({ status: "TOPIC_PARTIAL", topicCoverage: "PARTIAL" })
    const b = makeBrief({ gap: g })
    expect(b.justification.e2TopicCoverage).toBe("PARTIAL")
    expect(b.status).toBe("READY_FOR_REVIEW")
    expect(b.justification.e3Breakdown.contentGap.value).toBe(60)
  })

  it("tendencia DISCARD de M2 → BLOCKED (sin brief de producción)", () => {
    const b = makeBrief({ trend: trend({ action: "DISCARD", evidence: 20 }) })
    expect(b.status).toBe("BLOCKED")
    expect(b.humanReview.editorialReadiness).toBe("BLOCKED")
    expect(b.humanReview.scientificRisks.join(" ")).toContain("DESCARTADA")
    expect(b.isComplete).toBe(false)
  })

  it("tema vacío → BLOCKED", () => {
    const b = makeBrief({ gap: gapSynthetic({ query: { topic: "   " } }) })
    expect(b.status).toBe("BLOCKED")
  })

  it("sin señales M2 (trend null) → NEEDS_REVIEW con missingInfo", () => {
    const b = makeBrief({ trend: null })
    expect(b.status).toBe("NEEDS_REVIEW")
    expect(b.humanReview.missingInfo.join(" ")).toContain("Sin señales M2")
  })
})

describe("Content Brief — plan científico", () => {
  it("evidencia clínica: claims respaldados con RCT/observacional", () => {
    const b = makeBrief()
    expect(b.scientificPlan.clinicalAllowed).toBe(true)
    expect(b.scientificPlan.claims).toHaveLength(2)
    expect(b.scientificPlan.claims.map((c) => c.support)).toEqual(["CLINICAL", "CLINICAL"])
    const rct = b.scientificPlan.claims[0]
    expect(rct.evidenceClass).toBe("RCT")
    expect(rct.sourceUrl).toBe(RCT_SOURCE.url)
    expect(rct.limitations.length).toBeGreaterThan(0)
    expect(rct.mustAvoid.length).toBeGreaterThan(0)
    expect(b.scientificPlan.evidenceBreakdown.find((x) => x.classification === "RCT")?.count).toBe(1)
  })

  it("evidencia exclusivamente preclínica → afirmaciones limitadas, nunca clínicas", () => {
    const b = makeBrief({
      sources: [PRECLINICAL_SOURCE],
      trend: trend({ evidence: 30, evidenceClass: "PRECLINICAL" }),
    })
    expect(b.scientificPlan.clinicalAllowed).toBe(false)
    expect(b.scientificPlan.claims[0].support).toBe("PRECLINICAL")
    expect(b.scientificPlan.claims[0].mustAvoid.join(" ")).toContain("clínica")
    expect(b.scientificPlan.claims[0].limitations.join(" ")).toContain("NO demuestran eficacia en humanos")
    expect(b.humanReview.scientificRisks.join(" ")).toContain("preclínica")
    expect(b.status).toBe("READY_FOR_REVIEW") // se limita, no se bloquea
  })

  it("ausencia de fuentes → sin afirmaciones inventadas + NEEDS_REVIEW", () => {
    const b = makeBrief({ sources: [] })
    expect(b.scientificPlan.claims).toHaveLength(0)
    expect(b.scientificPlan.sourcesUsed).toHaveLength(0)
    expect(b.status).toBe("NEEDS_REVIEW")
    expect(b.isComplete).toBe(false)
    expect(b.scientificPlan.uncertainties.join(" ")).toContain("NO se puede respaldar ninguna afirmación")
    expect(b.scientificPlan.avoidClaims.length).toBeGreaterThan(0) // reglas globales siguen presentes
    expect(b.humanReview.scientificRisks.join(" ")).toContain("Sin fuentes")
  })

  it("citas: el texto de cada claim es el título REAL de la fuente (cero invención)", () => {
    const b = makeBrief()
    expect(b.scientificPlan.claims.map((c) => c.text).sort()).toEqual(
      [RCT_SOURCE.title, OBS_SOURCE.title].sort()
    )
    for (const c of b.scientificPlan.claims) {
      expect(DEFAULT_SOURCES.some((s) => s.title === c.text)).toBe(true)
      expect(DEFAULT_SOURCES.some((s) => s.url === c.sourceUrl)).toBe(true)
    }
    expect(b.scientificPlan.avoidClaims.join(" ")).toContain("Porcentajes o cifras sin fuente")
    expect(b.scientificPlan.avoidClaims.join(" ")).toContain("Diagnósticos")
  })

  it("evidencia conflictiva → revisión obligatoria + NEEDS_REVIEW", () => {
    const b = makeBrief({ trend: trend({ conflict: true }) })
    expect(b.status).toBe("NEEDS_REVIEW")
    expect(b.humanReview.scientificRisks.join(" ")).toContain("revisión OBLIGATORIA")
  })

  it("evidencia NaN/Infinity → NEEDS_REVIEW sin afirmaciones de respaldo", () => {
    for (const bad of [NaN, Infinity]) {
      const b = makeBrief({ trend: trend({ evidence: bad }) })
      expect(b.status).toBe("NEEDS_REVIEW")
      expect(b.humanReview.missingInfo.join(" ")).toContain("no finita")
      expect(Number.isFinite(b.justification.e3TotalScore)).toBe(true)
    }
  })
})

describe("Content Brief — datos desconocidos y cobertura", () => {
  it("factores sin dato → missingInfo + cobertura insuficiente → NEEDS_REVIEW", () => {
    const b = makeBrief({ ctx: ctx({ audience: undefined, freshness: null, saasAngle: undefined }) })
    expect(b.status).toBe("NEEDS_REVIEW")
    expect(b.isComplete).toBe(false)
    const missing = b.humanReview.missingInfo.join(" ")
    expect(missing).toContain("audienceRelevance")
    expect(missing).toContain("freshness")
    expect(missing).toContain("saasRelevance")
    expect(b.status).not.toBe("READY_FOR_REVIEW")
  })

  it("cobertura parcial (0.8) → READY pero NUNCA completo", () => {
    const b = makeBrief({ ctx: ctx({ audience: undefined }) }) // coverage0.8
    expect(b.status).toBe("READY_FOR_REVIEW")
    expect(b.isComplete).toBe(false)
    expect(b.humanReview.warnings.join(" ")).toContain("NO completo")
    expect(b.justification.e3Coverage).toBe(0.8)
  })

  it("freshness NEEDS_VERIFICATION → verificación pendiente", () => {
    const b = makeBrief({ ctx: ctx({ freshness: { kind: "NEEDS_VERIFICATION" } }) })
    expect(b.humanReview.needsVerification.join(" ")).toContain("Freshness")
  })

  it("keywords no son demanda: advertencia de verificación presente", () => {
    const g = gapSynthetic({ demandSignal: "Keywords del tema: señal POTENCIAL — NO es prueba de demanda real." })
    const b = makeBrief({ gap: g })
    expect(b.justification.matchingWarnings.join(" ")).toContain("NO es prueba de demanda real")
    expect(b.humanReview.needsVerification.join(" ")).toContain("demanda real")
  })
})

describe("Content Brief — relación SaaS y CTA", () => {
  it("relación presente (ANALYZER): CTA natural con motivo", () => {
    const b = makeBrief()
    expect(b.saasRelation.related).toBe(true)
    expect(b.saasRelation.cta?.text.toLowerCase()).toContain("analiza")
    expect(b.saasRelation.cta?.whyNatural).toBeTruthy()
    expect(b.contentPlan.cta?.text).toBe(b.saasRelation.cta?.text)
  })

  it("sin relación real (NONE): sin CTA, sin promoción forzada", () => {
    const b = makeBrief({ ctx: ctx({ saasAngle: "NONE" }) })
    expect(b.saasRelation.related).toBe(false)
    expect(b.saasRelation.cta).toBeNull()
    expect(b.contentPlan.cta).toBeNull()
    expect(b.saasRelation.reason).toContain("NO se fuerza promoción")
  })

  it("ángulo de producto desconocido → CTA no aplicable", () => {
    const b = makeBrief({ ctx: ctx({ saasAngle: "UNKNOWN" }) })
    expect(b.saasRelation.related).toBe(false)
    expect(b.saasRelation.cta).toBeNull()
    expect(b.saasRelation.reason).toContain("no se asume conexión")
  })
})

describe("Content Brief — determinismo y casos reales", () => {
  it("determinismo: misma entrada → mismo brief", () => {
    const a = makeBrief()
    const b = makeBrief()
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
  })

  it("caso real: 'piel sensible' (E2 real con keywords) → brief con advertencias de demanda", () => {
    const index = buildCorpusIndex(REAL_CORPUS)
    const g = evaluateGap(index, { topic: "piel sensible" })
    const b = makeBrief({ gap: g })
    expect(b.identification.topic).toBe("piel sensible")
    expect(b.justification.matchingWarnings.join(" ")).toContain("NO es prueba de demanda real")
    expect(b.humanReview.needsVerification.length).toBeGreaterThan(0)
    expect(["READY_FOR_REVIEW", "NEEDS_REVIEW"]).toContain(b.status)
  })

  it("caso real: acné con ángulo 'marcas post-acné' → verificación de guías pendiente", () => {
    const index = buildCorpusIndex(REAL_CORPUS)
    const g = evaluateGap(index, { topic: "acné", angle: "marcas post-acné" })
    expect(g.status).toBe("ANGLE_GAP")
    const b = makeBrief({ gap: g })
    expect(b.status).toBe("READY_FOR_REVIEW")
    expect(b.humanReview.needsVerification.join(" ")).toContain("guías del tema")
    expect(b.justification.e2Status).toBe("ANGLE_GAP")
  })
})
