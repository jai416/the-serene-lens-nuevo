import { describe, it, expect } from "vitest"
import {
  validateContent,
  classifyEvidenceModel,
  neutralAnchors,
  extractPercentValues,
  numericEqual,
  ABSOLUTE_WORDS,
} from "@/lib/editorial/content-validator"
import { WRITER_SYSTEM_PROMPT, type DraftPayload } from "@/lib/editorial/content-writer"
import { scoreEditorialOpportunity, type EditorialContext, type TrendSignals } from "@/lib/editorial/scoring"
import { evaluateGap, type GapEvaluation } from "@/lib/editorial/gap"
import { buildContentBrief, type BriefInput, type BriefSource } from "@/lib/editorial/brief"
import { buildCorpusIndex } from "@/lib/editorial/corpus-index"
import { REAL_CORPUS } from "./fixtures/editorial-corpus"
import { E6_REAL_SOURCES, E6_PAYLOAD, E61_PAYLOAD } from "./fixtures/editorial-e6-cases"

// ── Brief REAL de E6 (mismas entradas → mismo id) ─────────────────────────

function buildRealE6Brief(): BriefInput {
  const index = buildCorpusIndex(REAL_CORPUS)
  const gap = evaluateGap(index, { topic: "protector solar" })
  const context: EditorialContext = {
    platform: "INSTAGRAM",
    format: "CAROUSEL",
    audience: "BEGINNER",
    saasAngle: "ANALYZER",
    freshness: { kind: "RECENT_RESEARCH", date: new Date("2026-11-16") },
    now: new Date(),
  }
  const trend: TrendSignals = { evidence: 51, confidence: "HIGH", conflict: false, action: "MONITOR", evidenceClass: "OBSERVATIONAL" }
  const score = scoreEditorialOpportunity(gap, context, trend)
  return { gap, context, score, trend, sources: E6_REAL_SOURCES, now: new Date() }
}

const realBrief = () => buildContentBrief(buildRealE6Brief())

// ── Helpers para casos sintéticos ─────────────────────────────────────────

const NOW = new Date("2026-06-01T00:00:00Z")

const SRC: BriefSource = {
  url: "https://pubmed.ncbi.nlm.nih.gov/11111111/",
  title: "A Randomized Controlled Trial of SPF50+ photoprotection",
  publisher: "PubMed",
  kind: "paper",
  excerpt:
    "A randomized controlled trial in patients applied SPF50+ daily. UV exposure was monitored. The68.4% improved. Never use on broken skin. Patients used the product every day.",
  publishedAt: new Date("2026-06-01"),
}

function makeBrief(sources: BriefSource[] = [SRC]) {
  const gap: GapEvaluation = {
    status: "ANGLE_GAP",
    topicCoverage: "COVERED",
    reasons: ["Gap de ángulo verificado."],
    evidence: { publicItems: [], unpublishedItems: [], guideItems: [], knowledgeItems: [], keywordItems: [] },
    demandSignal: null,
    saturation: 1,
    query: { topic: "acné" },
  }
  const context: EditorialContext = {
    platform: "INSTAGRAM",
    format: "CAROUSEL",
    audience: "CONCRETE_CONCERN",
    saasAngle: "ANALYZER",
    freshness: { kind: "EVERGREEN" },
    now: NOW,
  }
  const trend: TrendSignals = { evidence: 65, confidence: "HIGH", conflict: false, action: "MONITOR", evidenceClass: "RCT" }
  return buildContentBrief({ gap, context, score: scoreEditorialOpportunity(gap, context, trend), trend, sources, now: NOW })
}

const slides = (n = 3) =>
  Array.from({ length: n }, (_, i) => ({
    number: i + 1,
    title: `Punto ${i + 1}`,
    text: `Explicación educativa número ${i + 1} para cuidar tu piel, con evidencia verificable de fuentes reales y pasos claros.`,
    objective: "Explicar",
    visualIdea: "Textura limpia",
  }))

/** Claim con anclas (SPF50/UV) alineado al SRC por defecto. */
const ALIGNED_CLAIM = "Trial SPF50+ con UV monitorizado"

const pay = (over: Partial<DraftPayload> = {}): DraftPayload =>
  ({
    format: "CAROUSEL",
    slides: slides(),
    cta: null,
    claimLinks: [{ claim: ALIGNED_CLAIM, sourceUrl: SRC.url }],
    ...over,
  }) as DraftPayload

const codes = (v: ReturnType<typeof validateContent>) => v.issues.map((i) => i.code)

// ── Regresión E6 (68 % fabricado) ─────────────────────────────────────────

describe("Regresión E6 — estadística fabricada68 %", () => {
  it("el brief real se reconstruye con identidad verificada (brief-8bd7937e)", () => {
    const b = realBrief()
    expect(b.id).toBe("brief-8bd7937e")
    expect(b.status).toBe("READY_FOR_REVIEW")
    expect(b.isComplete).toBe(true)
  })

  it("el carrusel real de E6 queda BLOCKED por el68 % fabricado", () => {
    const v = validateContent({ brief: realBrief(), draft: E6_PAYLOAD, sources: E6_REAL_SOURCES })
    expect(v.status).toBe("BLOCKED")
    expect(v.passed).toBe(false)
    const pct = v.issues.find((i) => i.code === "UNSOURCED_PERCENTAGE")
    expect(pct?.severity).toBe("BLOCKED")
    expect(pct?.detail).toContain("68")
    // la fuente asociada43048974 NO contiene68 (regresión del bug de substring)
    expect(pct?.detail).toContain("43048974")
    // y se conserva el issue de claim sin fuente
    expect(codes(v)).toContain("UNBACKED_CLAIM")
  })

  it("el claim de400 atletas NO genera falsos positivos", () => {
    const v = validateContent({ brief: realBrief(), draft: E6_PAYLOAD, sources: E6_REAL_SOURCES })
    expect(v.issues.every((i) => !(i.code === "UNSOURCED_PERCENTAGE" && i.detail.includes("400")))).toBe(true)
    expect(v.issues.every((i) => !(i.code === "CLAIM_SOURCE_MISALIGNED" && i.detail.includes("400")))).toBe(true)
  })
})

// ── Regresión E6.1 (100 % fabricado) ──────────────────────────────────────

describe("Regresión E6.1 — atribución numérica falsa100 %", () => {
  it("el carrusel real de E6.1 queda BLOCKED por el100 % fabricado", () => {
    const v = validateContent({ brief: realBrief(), draft: E61_PAYLOAD, sources: E6_REAL_SOURCES })
    expect(v.status).toBe("BLOCKED")
    const pct = v.issues.find((i) => i.code === "UNSOURCED_PERCENTAGE")
    expect(pct?.severity).toBe("BLOCKED")
    expect(pct?.detail).toContain("100")
    expect(pct?.detail).toContain("43047305") // la fuente citada no contiene la cifra
  })

  it("el68 % de E6 NO reaparece en E6.1", () => {
    const v = validateContent({ brief: realBrief(), draft: E61_PAYLOAD, sources: E6_REAL_SOURCES })
    expect(v.issues.every((i) => !(i.code === "UNSOURCED_PERCENTAGE" && i.detail.includes("68%")))).toBe(true)
  })

  it("claims de E6.1 con anclas reales (UV, SPF50, PA++++, ZnO,400) NO se marcan mal alineados", () => {
    const v = validateContent({ brief: realBrief(), draft: E61_PAYLOAD, sources: E6_REAL_SOURCES })
    const misaligned = v.issues.filter((i) => i.code === "CLAIM_SOURCE_MISALIGNED")
    // los4 claims reales tienen anclas presentes en sus fuentes →0 desalineados
    expect(misaligned).toHaveLength(0)
  })

  it("'ningún' sin equivalente en la fuente → ABSOLUTE_UNVERIFIED (NEEDS_REVIEW)", () => {
    const v = validateContent({ brief: realBrief(), draft: E61_PAYLOAD, sources: E6_REAL_SOURCES })
    const abs = v.issues.find((i) => i.code === "ABSOLUTE_UNVERIFIED")
    expect(abs?.severity).toBe("NEEDS_REVIEW")
    expect(abs?.detail).toContain("ninguno") // label del absoluto detectado
  })

  it("modelo MIXED del estudio43047305 visible como INFO (no clínica automática)", () => {
    const v = validateContent({ brief: realBrief(), draft: E61_PAYLOAD, sources: E6_REAL_SOURCES })
    const model = v.issues.find((i) => i.code === "EVIDENCE_MODEL")
    expect(model?.severity).toBe("INFO")
    expect(model?.detail).toContain("MIXED")
  })
})

// ── Fase2 — absolutos y cifras retóricas ──────────────────────────────────

describe("Fase2 — absolutos y cifras retóricicas", () => {
  it("'100 por ciento' fabricado → BLOCKED; respaldado → sin issue", () => {
    const fabricated = makeBrief([SRC])
    const v1 = validateContent({
      brief: fabricated,
      draft: pay({ claimLinks: [{ claim: "Garantía del100 por ciento en todos los casos", sourceUrl: SRC.url }], text: "Resultado:100 por ciento de mejoría declarada en la prueba." }),
      sources: [SRC],
    })
    expect(v1.status).toBe("BLOCKED")
    expect(v1.issues.some((i) => i.code === "ABSOLUTE_UNVERIFIED" && i.severity === "BLOCKED")).toBe(true)

    const backed: BriefSource = { ...SRC, url: "https://pubmed.ncbi.nlm.nih.gov/22222222/", excerpt: "We achieved100% completion in the protocol." }
    const v2 = validateContent({
      brief: makeBrief([backed]),
      draft: pay({ claimLinks: [{ claim: "Protocolo completado al100 por ciento según el estudio", sourceUrl: backed.url }], text: "El protocolo se completó al100 por ciento según los datos del ensayo." }),
      sources: [backed],
    })
    expect(v2.issues.some((i) => i.code === "ABSOLUTE_UNVERIFIED")).toBe(false)
  })

  it("'0 %' fabricado → BLOCKED (guard numérico con asociación)", () => {
    const v = validateContent({
      brief: makeBrief([SRC]),
      draft: pay({ claimLinks: [{ claim: "Efectos adversos:0% de los participantes", sourceUrl: SRC.url }], text: "Resultado:0% de efectos adversos observados." }),
      sources: [SRC],
    })
    expect(v.status).toBe("BLOCKED")
    expect(v.issues.some((i) => i.code === "UNSOURCED_PERCENTAGE" && i.severity === "BLOCKED")).toBe(true)
  })

  it("absoluto cualitativo sin respaldo → NEEDS_REVIEW; con equivalente EN en la fuente → sin issue", () => {
    const unsupported = validateContent({
      brief: makeBrief([SRC]),
      draft: pay({ claimLinks: [{ claim: ALIGNED_CLAIM, sourceUrl: SRC.url }], text: "Este producto siempre funciona igual de bien para todas las personas con acné." }),
      sources: [SRC],
    })
    expect(unsupported.status).toBe("NEEDS_REVIEW")
    expect(unsupported.issues.some((i) => i.code === "ABSOLUTE_UNVERIFIED" && i.detail.includes("siempre"))).toBe(true)

    // SRC contiene "Never" → "nunca" respaldado (asociado vía claim)
    const supported = validateContent({
      brief: makeBrief([SRC]),
      draft: pay({
        claimLinks: [{ claim: "Nunca aplicar sobre piel lesionada según el ensayo", sourceUrl: SRC.url }],
        text: "Consejo del ensayo: nunca lo uses sobre piel lesionada; aplica el protector SPF50+ cada mañana.",
      }),
      sources: [SRC],
    })
    expect(supported.issues.some((i) => i.code === "ABSOLUTE_UNVERIFIED" && i.detail.includes("nunca"))).toBe(false)
  })

  it("'todos los días' respaldado por 'every day' en la fuente → sin issue (falso positivo evitado)", () => {
    const v = validateContent({
      brief: makeBrief([SRC]),
      draft: pay({
        claimLinks: [
          { claim: ALIGNED_CLAIM, sourceUrl: SRC.url },
          { claim: "Todos los días se aplicó SPF50+ según el protocolo del ensayo", sourceUrl: SRC.url },
        ],
        text: "Aplica el protector todos los días según el protocolo del estudio con SPF50+ y monitoreo UV.",
      }),
      sources: [SRC],
    })
    expect(v.issues.some((i) => i.code === "ABSOLUTE_UNVERIFIED" && i.detail.includes("todos"))).toBe(false)
  })

  it("SPF50+, PA++++ y números absolutos NO generan issues de porcentaje", () => {
    const v = validateContent({
      brief: makeBrief([SRC]),
      draft: pay({ claimLinks: [{ claim: ALIGNED_CLAIM, sourceUrl: SRC.url }], text: "El estudio usó SPF50+/PA++++ en400 participantes durante68,4 días de seguimiento UV." }),
      sources: [SRC],
    })
    // "68,4" SÍ es un % implícito? No lleva % → no entra al guard de porcentajes
    expect(v.issues.some((i) => i.code === "UNSOURCED_PERCENTAGE")).toBe(false)
  })

  it("lista de absolutos exportada para documentación", () => {
    expect(ABSOLUTE_WORDS.map((a) => a.label)).toContain("siempre")
    expect(ABSOLUTE_WORDS.map((a) => a.label)).toContain("completamente")
  })
})

// ── Fase3 — alineación claim↔fuente ──────────────────────────────────────

describe("Fase3 — alineación conservadora claim↔fuente", () => {
  it("anclas presentes en la fuente → sin CLAIM_SOURCE_MISALIGNED", () => {
    const v = validateContent({ brief: makeBrief([SRC]), draft: pay(), sources: [SRC] })
    expect(v.issues.some((i) => i.code === "CLAIM_SOURCE_MISALIGNED")).toBe(false)
  })

  it("anclas AUSENTES en la fuente asociada → NEEDS_REVIEW (posible atribución incorrecta)", () => {
    const v = validateContent({
      brief: makeBrief([SRC]),
      draft: pay({ claimLinks: [{ claim: "Meta-análisis con999 pacientes mostró1000 puntos de mejora", sourceUrl: SRC.url }] }),
      sources: [SRC],
    })
    const issue = v.issues.find((i) => i.code === "CLAIM_SOURCE_MISALIGNED")
    expect(issue?.severity).toBe("NEEDS_REVIEW")
    expect(issue?.detail).toContain("999")
    expect(v.status).not.toBe("READY_FOR_REVIEW")
  })

  it("claim SIN anclas verificables → NEEDS_REVIEW (no se inventa certeza)", () => {
    const v = validateContent({
      brief: makeBrief([SRC]),
      draft: pay({ claimLinks: [{ claim: "Los protectores modernos combinan filtrado y reparación", sourceUrl: SRC.url }] }),
      sources: [SRC],
    })
    const issue = v.issues.find((i) => i.code === "CLAIM_SOURCE_MISALIGNED")
    expect(issue?.severity).toBe("NEEDS_REVIEW")
    expect(issue?.detail).toContain("sin anclas verificables")
  })

  it("claim genérico reutilizado varias veces → GENERIC_CLAIM_LINK", () => {
    const v = validateContent({
      brief: makeBrief([SRC]),
      draft: pay({ claimLinks: [
        { claim: ALIGNED_CLAIM, sourceUrl: SRC.url },
        { claim: ALIGNED_CLAIM, sourceUrl: SRC.url },
      ] }),
      sources: [SRC],
    })
    expect(v.issues.some((i) => i.code === "GENERIC_CLAIM_LINK")).toBe(true)
  })

  it("neutralAnchors extrae números, siglas y fórmulas", () => {
    expect(neutralAnchors("Estudio SPF50+ con UV en400 sujetos usando ZnO")).toEqual(["50", "400", "UV", "ZnO"])
    expect(neutralAnchors("Los protectores modernos combinan filtrado")).toHaveLength(0)
  })
})

// ── Fase4 — modelos de evidencia ──────────────────────────────────────────

describe("Fase4 — HUMAN / PRECLINICAL / MIXED / UNKNOWN", () => {
  it("clasifica los tres modelos y UNKNOWN", () => {
    expect(classifyEvidenceModel({ title: "A randomized controlled trial in patients with acne", excerpt: "" })).toBe("HUMAN")
    expect(classifyEvidenceModel({ title: "Effect of X", excerpt: "In vitro permeation across cell line and mice were performed." })).toBe("PRECLINICAL")
    expect(
      classifyEvidenceModel({ title: "Dermatological survey", excerpt: "A survey of400 adults; in vitro assays were also performed." })
    ).toBe("MIXED")
    expect(classifyEvidenceModel({ title: "Notas sobre texturas", excerpt: "Descripción general sin métodos." })).toBe("UNKNOWN")
  })

  it("MIXED visible como INFO; HUMAN no genera ruido", () => {
    const mixed: BriefSource = { ...SRC, url: "https://pubmed.ncbi.nlm.nih.gov/33333333/", excerpt: "A survey of adults; in vitro assays were also performed." }
    const vMixed = validateContent({
      brief: makeBrief([mixed]),
      draft: pay({ claimLinks: [{ claim: "Protocolo con SPF50+ diario", sourceUrl: mixed.url }] }),
      sources: [mixed],
    })
    expect(vMixed.issues.some((i) => i.code === "EVIDENCE_MODEL" && i.detail.includes("MIXED"))).toBe(true)
    expect(vMixed.status).toBe("READY_FOR_REVIEW") // INFO no degrada

    const vHuman = validateContent({ brief: makeBrief([SRC]), draft: pay(), sources: [SRC] })
    expect(vHuman.issues.some((i) => i.code === "EVIDENCE_MODEL")).toBe(false)
  })

  it("sobreafirmación clínica sin fuente HUMAN (solo PRECLINICAL/MIXED) → EVIDENCE_MODEL_OVERCLAIM", () => {
    const pre: BriefSource = { ...SRC, url: "https://pubmed.ncbi.nlm.nih.gov/44444444/", title: "Effect of X in an in vitro skin model", excerpt: "In vitro experiments and a murine model were used." }
    const v = validateContent({
      brief: makeBrief([pre]),
      draft: pay({
        claimLinks: [{ claim: "Trial SPF50+ con UV monitorizado", sourceUrl: pre.url }],
        text: "La eficacia demostrada en humanos de este tratamiento está científicamente comprobada para el acné.",
      }),
      sources: [pre],
    })
    expect(v.issues.some((i) => i.code === "EVIDENCE_MODEL_OVERCLAIM")).toBe(true)
    expect(v.status).toBe("NEEDS_REVIEW")
  })
})

// ── Fase5 — control editorial (INFO = warnings, no bloqueos) ──────────────

describe("Fase5 — control editorial determinista", () => {
  it("palabra repetida → DUPLICATED_WORD (INFO)", () => {
    const v = validateContent({
      brief: makeBrief([SRC]),
      draft: pay({ slides: [{ ...slides()[0], text: "El el protector debe aplicarse cada mañana con cuidado y constancia." }, ...slides().slice(1)] }),
      sources: [SRC],
    })
    expect(v.issues.some((i) => i.code === "DUPLICATED_WORD" && i.severity === "INFO")).toBe(true)
  })

  it("frase colgante → INCOMPLETE_PHRASE (INFO)", () => {
    const v = validateContent({
      brief: makeBrief([SRC]),
      draft: pay({ slides: [{ ...slides()[0], text: "Este párrafo termina de forma abrupta porque el modelo se quedó sin continuar con la idea principal para" }, ...slides().slice(1)] }),
      sources: [SRC],
    })
    expect(v.issues.some((i) => i.code === "INCOMPLETE_PHRASE" && i.severity === "INFO")).toBe(true)
  })

  it("hook genérico de manual → GENERIC_HOOK (INFO)", () => {
    const v = validateContent({
      brief: makeBrief([SRC]),
      draft: pay({ hook: "La clave para una piel saludable" }),
      sources: [SRC],
    })
    expect(v.issues.some((i) => i.code === "GENERIC_HOOK" && i.severity === "INFO")).toBe(true)
  })

  it("cliché promocional → PROMO_CLICHE (INFO); acento omitido → ACCENT_TYPO (INFO)", () => {
    const v = validateContent({
      brief: makeBrief([SRC]),
      draft: pay({ slides: [{ ...slides()[0], text: "Este es el mejor protector del mercado: conseguilo despues de leer esta guía completa para tu rutina." }, ...slides().slice(1)] }),
      sources: [SRC],
    })
    expect(v.issues.some((i) => i.code === "PROMO_CLICHE" && i.severity === "INFO")).toBe(true)
    expect(v.issues.some((i) => i.code === "ACCENT_TYPO" && i.detail.includes("despues"))).toBe(true)
  })

  it("los problemas de estilo NO degradan el estado (warnings, no bloqueos científicos)", () => {
    const v = validateContent({
      brief: makeBrief([SRC]),
      draft: pay({ hook: "La clave para una piel saludable" }), // solo GENERIC_HOOK INFO
      sources: [SRC],
    })
    expect(v.status).toBe("READY_FOR_REVIEW")
    expect(v.passed).toBe(true)
    expect(v.issues.some((i) => i.code === "GENERIC_HOOK" && i.severity === "INFO")).toBe(true)
    // pero ningún issue científico/neutro está presente
    expect(v.issues.every((i) => i.severity === "INFO")).toBe(true)
  })
})

// ── Falsos positivos exigidos (spec6) ─────────────────────────────────────

describe("Sin falsos positivos — cifras respaldadas y valores técnicos", () => {
  it("cifra respaldada por SU fuente y contexto → sin issues", () => {
    const v = validateContent({
      brief: makeBrief([SRC]),
      draft: pay({ claimLinks: [{ claim: "El68.4% de los pacientes mejoró con SPF50+", sourceUrl: SRC.url }], text: "Resultado del ensayo: el68.4% de los pacientes mejoró con SPF50+ bajo monitoreo UV." }),
      sources: [SRC],
    })
    expect(v.issues.some((i) => i.code === "UNSOURCED_PERCENTAGE")).toBe(false)
    expect(v.issues.some((i) => i.code === "CLAIM_SOURCE_MISALIGNED")).toBe(false)
    expect(v.status).toBe("READY_FOR_REVIEW")
  })

  it("equivalencias decimales: '68,4%' en el contenido ≡ '68.4%' en la fuente", () => {
    expect(extractPercentValues("mejora del68,4%")).toEqual([68.4])
    expect(numericEqual(68.4, extractPercentValues("68.4%")[0])).toBe(true)
    const v = validateContent({
      brief: makeBrief([SRC]),
      draft: pay({ claimLinks: [{ claim: "Mejora del68,4% registrada", sourceUrl: SRC.url }], text: "Se registró una mejora del68,4% en el grupo de tratamiento con SPF50+." }),
      sources: [SRC],
    })
    expect(v.issues.some((i) => i.code === "UNSOURCED_PERCENTAGE")).toBe(false)
  })

  it("cifra de una fuente NO respalda otra afirmación (asociación estricta)", () => {
    const other: BriefSource = { ...SRC, url: "https://pubmed.ncbi.nlm.nih.gov/55555555/", excerpt: "Otro estudio sin esas cifras." }
    const v = validateContent({
      brief: makeBrief([SRC, other]),
      draft: pay({ claimLinks: [{ claim: "El68.4% según el estudio B", sourceUrl: other.url }], text: "El68.4% según el estudio B, con SPF50+ aplicado." }),
      sources: [SRC, other],
    })
    const pct = v.issues.find((i) => i.code === "UNSOURCED_PERCENTAGE")
    expect(pct?.severity).toBe("BLOCKED")
    expect(pct?.detail).toContain(other.url)
  })
})

// ── Prompt del writer ─────────────────────────────────────────────────────

describe("Reglas preventivas en el prompt del writer", () => {
  it("contiene REGLAS DE ABSOLUTOS y la prohibición de convertir cualitativa en cifra", () => {
    expect(WRITER_SYSTEM_PROMPT).toContain("REGLAS DE ABSOLUTOS")
    expect(WRITER_SYSTEM_PROMPT).toContain("NUNCA autoriza a escribir")
    expect(WRITER_SYSTEM_PROMPT).toContain("lenguaje matizado")
  })
})
