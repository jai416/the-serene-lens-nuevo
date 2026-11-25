import { describe, it, expect } from "vitest"
import {
  classifyLinguisticContext,
  classifyAssertionContext,
  fragmentAround,
} from "@/lib/editorial/assertion-context"
import { validateContent } from "@/lib/editorial/content-validator"
import { buildContentBrief, type BriefInput, type BriefSource } from "@/lib/editorial/brief"
import { scoreEditorialOpportunity, type EditorialContext, type TrendSignals } from "@/lib/editorial/scoring"
import { evaluateGap, type GapEvaluation } from "@/lib/editorial/gap"
import type { DraftPayload } from "@/lib/editorial/content-writer"

// ── Clasificador léxico: ejemplos adversariales de la spec (Fase D) ───────

describe("classifyLinguisticContext — ejemplos adversariales", () => {
  it("clasifica los9 contextos de la spec de forma determinista", () => {
    const cases: Array<[string, string]> = [
      ["El protector solar bloquea el 100% de los rayos UV.", "POSITIVE"],
      ["Ningún protector bloquea el 100% de los rayos UV.", "NEGATIVE"],
      ["Mito: el protector solar bloquea el 100% de los rayos UV.", "QUOTE"],
      ["No es cierto que el protector solar bloquee el 100% de los rayos UV.", "MYTH_DENIAL"],
      ["Algunas personas afirman que bloquea el 100%.", "QUOTE"],
      ["¿Un protector solar bloquea el 100%?", "QUESTION"],
      ["La fuente nunca afirma que el producto bloquee el 100%.", "NEGATIVE"],
      ["El estudio no demostró una protección del 100%.", "NEGATIVE"],
      ["El producto garantiza protección total.", "POSITIVE"],
    ]
    for (const [text, expected] of cases) {
      expect(classifyLinguisticContext(text), text).toBe(expected)
    }
  })

  it("cita entre comillas NO se aprueba por ser cita (se clasifica y nada más)", () => {
    const cls = classifyAssertionContext('Los dicen: "bloquea el 100% del sol" según el folleto.', false)
    expect(cls.context).toBe("QUOTE")
    expect(cls.label).toBe("CITA")
    expect(cls.backed).toBe(false) // la cita sigue sin respaldo
  })

  it("negación NO convierte una cifra sin respaldo en respaldada", () => {
    const cls = classifyAssertionContext("Ningún protector bloquea el 100% de los rayos UV.", false)
    expect(cls.context).toBe("NEGATIVE")
    expect(cls.backed).toBe(false) // el caller debe seguir emitiendo el issue
  })

  it("mito + negación → NEGACIÓN_DE_MITO; mito solo → CITA (no aprobación)", () => {
    expect(classifyAssertionContext("Realidad: ningún filtro bloquea el 100% de los rayos UV.", false).label).toBe("NEGACIÓN_DE_MITO")
    expect(classifyAssertionContext("Mito: el protector bloquea el 100%.", false).label).toBe("CITA")
  })

  it("pregunta e hipotético → categorías propias, sin respaldo", () => {
    expect(classifyAssertionContext("¿Un protector solar bloquea el 100%?", false).label).toBe("PREGUNTA")
    expect(classifyAssertionContext("Si el protector se aplicara bien, bloquearía el 100% de los rayos.", false).label).toBe("HIPOTÉTICA")
  })

  it("señales contradictorias → AMBIGUA (queda en NEEDS_REVIEW)", () => {
    // cita + hipotético sin negación ni mito → ambiguo
    const cls = classifyAssertionContext("Según algunos, si el producto pudiera bloquear el 100%.", false)
    expect(["AMBIGUA", "CITA", "HIPOTÉTICA"]).toContain(cls.label) // nunca "RESPALDADA"
    expect(cls.backed).toBe(false)
  })

  it("positiva respaldada → CONCLUSIÓN_RESPALDADA; positiva sin respaldo → NO_RESPALDADA", () => {
    expect(classifyAssertionContext("El estudio demostró una mejora del 68%.", true).label).toBe("CONCLUSIÓN_RESPALDADA")
    expect(classifyAssertionContext("El estudio demostró una mejora del 100%.", false).label).toBe("CONCLUSIÓN_NO_RESPALDADA")
  })

  it("declara su limitación léxica en cada resultado", () => {
    const cls = classifyAssertionContext("cualquier texto", true)
    expect(cls.limitation).toContain("léxica")
    expect(cls.limitation).toContain("NO es comprensión semántica")
  })

  it("determinismo: misma frase → misma clasificación", () => {
    const frag = "Realidad: ningún filtro bloquea el 100% de los rayos UV."
    expect(classifyLinguisticContext(frag)).toBe(classifyLinguisticContext(frag))
    expect(fragmentAround("x".repeat(500) + " bloquea el 100% " + "y".repeat(500), 510)).toContain("100%")
  })
})

// ── Integración con el validador: contexto sin cambiar severidades ────────

const SRC: BriefSource = {
  url: "https://pubmed.ncbi.nlm.nih.gov/11111111/",
  title: "A Randomized Controlled Trial of SPF50+ photoprotection in adults",
  publisher: "PubMed",
  kind: "paper",
  excerpt: "A randomized controlled trial in adults applied SPF50+ daily. In the trial,68% of participants improved after4 weeks.",
  publishedAt: new Date("2026-06-01"),
}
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
const brief = () => buildContentBrief(makeBriefInput([SRC]))

const draftWithText = (text: string, over: Partial<DraftPayload> = {}): DraftPayload =>
  ({
    format: "CAROUSEL",
    slides: [
      { number: 1, title: "A", text, objective: "x", visualIdea: "y" },
      { number: 2, title: "B", text: "Explicación educativa para cuidar tu piel con fuentes verificables.", objective: "x", visualIdea: "y" },
      { number: 3, title: "C", text: "Otra explicación con información clara para la lectora.", objective: "x", visualIdea: "y" },
    ],
    cta: null,
    claimLinks: [],
    ...over,
  }) as DraftPayload

describe("Validador + contexto: fail-closed intacto con etiquetas", () => {
  it("cifra100% en contexto de mito → sigue emitiendo UNSOURCED_PERCENTAGE (sin whitelist)", () => {
    const v = validateContent({
      brief: brief(),
      draft: draftWithText("Realidad: ningún filtro bloquea el 100% de los rayos UV en esta categoría."),
      sources: [SRC],
    })
    const issue = v.issues.find((i) => i.code === "UNSOURCED_PERCENTAGE")
    expect(issue).toBeDefined()
    expect(issue?.severity).toBe("NEEDS_REVIEW")
    expect(issue?.context).toBe("NEGACIÓN_DE_MITO")
    expect(v.status).not.toBe("READY_FOR_REVIEW")
  })

  it("cifra100% en pregunta → issue con contexto PREGUNTA (no se aprueba por preguntar)", () => {
    const v = validateContent({
      brief: brief(),
      draft: draftWithText("¿Un protector solar puede bloquear el 100% de los rayos UV? Te lo contamos."),
      sources: [SRC],
    })
    const issue = v.issues.find((i) => i.code === "UNSOURCED_PERCENTAGE")
    expect(issue?.context).toBe("PREGUNTA")
    expect(v.status).not.toBe("READY_FOR_REVIEW")
  })

  it("cifra asociada a fuente que NO la contiene → BLOCKED con contexto (atribución falsa)", () => {
    const v = validateContent({
      brief: brief(),
      draft: draftWithText("El estudio demostró el 100% de bloqueo total.", {
        slides: [
          { number: 1, title: "A", text: "El estudio demostró el 100% de bloqueo total.", objective: "x", visualIdea: "y", scientificRef: SRC.url },
          { number: 2, title: "B", text: "Explicación educativa para cuidar tu piel con fuentes verificables.", objective: "x", visualIdea: "y" },
          { number: 3, title: "C", text: "Otra explicación con información clara para la lectora.", objective: "x", visualIdea: "y" },
        ],
      }),
      sources: [SRC],
    })
    const issue = v.issues.find((i) => i.code === "UNSOURCED_PERCENTAGE" && i.severity === "BLOCKED")
    expect(issue).toBeDefined()
    expect(issue?.context).toBeDefined() // contexto presente; severidad BLOCKED intacta
  })

  it("porcentaje respaldado literalmente en la fuente → sin issue UNSOURCED_PERCENTAGE", () => {
    const v = validateContent({
      brief: brief(),
      draft: draftWithText("El68% de los participantes mejoró según el ensayo clínico.", {
        claimLinks: [{ claim: "El68% de los participantes mejoró según el ensayo clínico.", sourceUrl: SRC.url, evidenceIds: [], claimType: "GENERAL_ADVICE" }],
      }),
      sources: [SRC],
    })
    expect(v.issues.some((i) => i.code === "UNSOURCED_PERCENTAGE")).toBe(false)
  })

  it("absoluto sin respaldo → ABSOLUTE_UNVERIFIED con contexto, severidad NEEDS_REVIEW intacta", () => {
    const v = validateContent({
      brief: brief(),
      draft: draftWithText("Los protectores solares siempre son pegajosos y calurosos en verano."),
      sources: [SRC],
    })
    const issue = v.issues.find((i) => i.code === "ABSOLUTE_UNVERIFIED")
    expect(issue).toBeDefined()
    expect(issue?.severity).toBe("NEEDS_REVIEW")
    expect(issue?.context).toBeDefined()
  })

  it("nunca convierte un issue en aprobación: ningún READY cuando hay cifras sin respaldo", () => {
    const v = validateContent({
      brief: brief(),
      draft: draftWithText("Mito: el protector bloquea el 100% de todo. Realidad: nada es perfecto."),
      sources: [SRC],
    })
    expect(v.issues.some((i) => i.code === "UNSOURCED_PERCENTAGE")).toBe(true)
    expect(v.status).toBe("NEEDS_REVIEW")
  })
})
