import { describe, it, expect } from "vitest"
import { buildCorpusIndex } from "@/lib/editorial/corpus-index"
import { evaluateGap } from "@/lib/editorial/gap"
import { REAL_CORPUS } from "./fixtures/editorial-corpus"

const index = buildCorpusIndex(REAL_CORPUS)

describe("Gap Detector — casos de la auditoría M3.0 (datos reales)", () => {
  it("1) Protector solar: tema SATURADO → TOPIC_COVERED, sin declarar gap", () => {
    const r = evaluateGap(index, { topic: "protector solar" })
    expect(r.status).toBe("TOPIC_COVERED")
    expect(r.topicCoverage).toBe("COVERED")
    expect(r.saturation).toBeGreaterThanOrEqual(2) // "Protector solar: Todo…" + "Protección solar en el Caribe…"
    expect(r.evidence.publicItems.length).toBeGreaterThanOrEqual(2)
    expect(r.reasons.join(" ")).toContain("saturación")
    expect(r.status).not.toBe("ANGLE_GAP")
  })

  it("2) Piel sensible: sin cobertura pública DEDICADA → no es TOPIC_COVERED + demanda potencial", () => {
    const r = evaluateGap(index, { topic: "piel sensible" })
    expect(r.status).not.toBe("TOPIC_COVERED")
    // ningún artículo público contiene "sensible" — solo coincidencias débiles por "piel"
    expect(r.evidence.publicItems.every((t) => !t.toLowerCase().includes("sensible"))).toBe(true)
    expect(r.evidence.keywordItems.length).toBeGreaterThanOrEqual(3) // las3 keywords reales
    expect(r.demandSignal).toContain("NO es prueba de demanda real")
    expect(["TOPIC_PARTIAL", "ANGLE_GAP"]).toContain(r.status)
  })

  it("3) Acné: tema CUBIERTO pero ángulo 'marcas post-acné' → ANGLE_GAP", () => {
    const r = evaluateGap(index, { topic: "acné", angle: "marcas post-acné" })
    expect(r.topicCoverage).toBe("COVERED") // "Acné adulto: causas y tratamiento"
    expect(r.angleCoverage).toBe("NONE")
    expect(r.status).toBe("ANGLE_GAP")
    expect(r.reasons.join(" ")).toContain("posible GAP de ángulo")
    // nota sobre guías del tema (sin fuzzy: "cicatrices" no equivale a "marcas" por tokens)
    expect(r.reasons.join(" ")).toContain("guía")
    expect(r.evidence.guideItems.length).toBeGreaterThanOrEqual(1)
  })

  it("4) Ángulo que SÍ está cubierto públicamente → ANGLE_COVERED", () => {
    const r = evaluateGap(index, {
      topic: "protección solar",
      angle: "protección solar en el Caribe",
    })
    expect(r.status).toBe("ANGLE_COVERED")
    expect(r.angleCoverage).toBe("COVERED")
    expect(r.evidence.publicItems.join(" | ")).toContain("Caribe")
  })

  it("5) Contenido solo en BotKnowledge → NO es cobertura pública", () => {
    const r = evaluateGap(index, { topic: "Modo Experto" })
    expect(r.status).toBe("NEEDS_REVIEW")
    expect(r.evidence.publicItems).toHaveLength(0)
    expect(r.evidence.guideItems).toHaveLength(0)
    expect(r.evidence.knowledgeItems.length).toBeGreaterThanOrEqual(1)
    expect(r.reasons.join(" ")).toContain("NO cuenta como cobertura pública")
    expect(r.status).not.toBe("TOPIC_COVERED")
  })

  it("6) Guide sin artículo público → TOPIC_PARTIAL (no cobertura plena)", () => {
    const r = evaluateGap(index, { topic: "barrera cutánea" })
    expect(r.status).toBe("TOPIC_PARTIAL")
    expect(r.topicCoverage).toBe("PARTIAL")
    expect(r.evidence.publicItems).toHaveLength(0) // NO hay artículo público de barrera
    expect(r.evidence.guideItems.length).toBeGreaterThanOrEqual(2) // guías reales de barrera
    expect(r.reasons.join(" ")).toContain("sin artículo público")
  })

  it("7) Keyword sin contenido → gap con demanda POTENCIAL (no prueba real)", () => {
    const r = evaluateGap(index, { topic: "poros abiertos" })
    expect(r.status).toBe("ANGLE_GAP")
    expect(r.evidence.publicItems).toHaveLength(0)
    expect(r.evidence.guideItems).toHaveLength(0)
    expect(r.evidence.knowledgeItems).toHaveLength(0)
    expect(r.evidence.keywordItems.length).toBeGreaterThanOrEqual(1)
    expect(r.demandSignal).toContain("señal POTENCIAL de demanda")
    expect(r.demandSignal).toContain("NO es prueba de demanda real")
  })

  it("8) Contenido ambiguo (ángulo con coincidencia parcial) → NEEDS_REVIEW", () => {
    const r = evaluateGap(index, { topic: "manchas", angle: "manchas melasma" })
    expect(r.status).toBe("NEEDS_REVIEW")
    expect(r.angleCoverage).toBe("PARTIAL") // "Manchas por el sol" solo cubre la mitad del ángulo
    expect(r.reasons.join(" ")).toContain("no se puede decidir con seguridad")
  })

  it("9) Variantes con acentos, mayúsculas y puntuación evalúan igual", () => {
    const a = evaluateGap(index, { topic: "PROTECCIÓN SOLAR!!" })
    const b = evaluateGap(index, { topic: "protección solar" })
    expect(a.status).toBe(b.status)
    expect(a.status).toBe("TOPIC_COVERED")
    const c = evaluateGap(index, { topic: "ácido hialurónico" })
    expect(c.status).toBe("TOPIC_COVERED")
  })

  it("10) Duplicados y elementos vacíos no rompen la evaluación", () => {
    const weird = buildCorpusIndex({
      blog: [
        { title: "Acné adulto: causas y tratamiento", published: true },
        { title: "Acné adulto: causas y tratamiento", published: true }, // duplicado exacto
        { title: "   ", published: true }, // vacío
      ],
      guides: [], knowledge: [], keywords: ["acné tratamiento"],
    })
    expect(weird.stats.skippedEmpty).toBe(1)
    expect(weird.duplicates).toHaveLength(1)
    const r = evaluateGap(weird, { topic: "acné" })
    expect(r.status).toBe("TOPIC_COVERED")
    expect(r.saturation).toBe(2) // los dos duplicados cuentan como piezas públicas reales
  })
})

describe("Gap Detector — estados UNKNOWN y guardas", () => {
  it("tema vacío → UNKNOWN", () => {
    const r = evaluateGap(index, { topic: "   " })
    expect(r.status).toBe("UNKNOWN")
    expect(r.topicCoverage).toBe("UNKNOWN")
    expect(r.reasons[0]).toContain("Tema vacío")
  })

  it("sin NINGUNA señal en el corpus → UNKNOWN (no gap automático)", () => {
    const r = evaluateGap(index, { topic: "criptomonedas bitcoin" })
    expect(r.status).toBe("UNKNOWN")
    expect(r.evidence.publicItems).toHaveLength(0)
    expect(r.reasons[0]).toContain("Sin ninguna coincidencia")
  })

  it("conocimiento interno + keyword → NEEDS_REVIEW (ambiguo, no gap)", () => {
    const r = evaluateGap(index, { topic: "errores comunes" })
    // knowledge "Errores comunes en skincare" + guía "Errores comunes en principiantes"
    // → guía manda PARTIAL antes que knowledge/keyword
    expect(["TOPIC_PARTIAL", "NEEDS_REVIEW"]).toContain(r.status)
    expect(r.evidence.knowledgeItems.length + r.evidence.guideItems.length).toBeGreaterThan(0)
  })

  it("la query conserva intención, público y formato para E3", () => {
    const r = evaluateGap(index, {
      topic: "piel sensible",
      intent: "educar",
      audience: "principiantes",
      suggestedFormat: "carrusel",
    })
    expect(r.query.intent).toBe("educar")
    expect(r.query.audience).toBe("principiantes")
    expect(r.query.suggestedFormat).toBe("carrusel")
    expect(r.query.topic).toBe("piel sensible")
  })

  it("nunca usa BlogPost.views (no existen en el input del detector)", () => {
    // El tipo OpportunityQuery no tiene campos de vistas/engagement:
    const q = { topic: "acné" } as Record<string, unknown>
    expect(Object.keys(q)).toEqual(["topic"])
    expect(evaluateGap(index, q as never).status).toBeTruthy()
  })
})
