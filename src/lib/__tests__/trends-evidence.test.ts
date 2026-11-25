import { describe, it, expect } from "vitest"
import {
  classifyEvidence,
  detectEvidenceConflict,
  EVIDENCE_SCORES,
  OUTDATED_YEARS,
  type EvidenceSource,
} from "@/lib/trends/evidence"

const NOW = new Date("2026-06-01T00:00:00Z")
const yearsAgo = (n: number) => new Date(NOW.getTime() - n * 365.25 * 24 * 60 * 60 * 1000)

describe("classifyEvidence — cada categoría", () => {
  it("META_ANALYSIS", () => {
    const r = classifyEvidence({ title: "Meta-analysis of topical retinol trials in photoaging" }, NOW)
    expect(r.classification).toBe("META_ANALYSIS")
    expect(r.score).toBe(EVIDENCE_SCORES.META_ANALYSIS)
    expect(r.classifiable).toBe(true)
    expect(r.reason).toContain("meta-analysis")
  })

  it("SYSTEMATIC_REVIEW", () => {
    const r = classifyEvidence({ title: "Systematic review of niacinamide for skin barrier" }, NOW)
    expect(r.classification).toBe("SYSTEMATIC_REVIEW")
    expect(r.score).toBe(90)
  })

  it("RCT por título (randomized + companion)", () => {
    const r = classifyEvidence({ title: "A randomized double-blind placebo-controlled trial of ceramide cream" }, NOW)
    expect(r.classification).toBe("RCT")
    expect(r.score).toBe(80)
  })

  it("RCT detectado por abstract cuando el título no nombra el diseño", () => {
    const r = classifyEvidence(
      {
        title: "Niacinamide improves barrier function in photoaged skin",
        excerpt: "We conducted a randomized placebo-controlled trial with40 participants.",
      },
      NOW
    )
    expect(r.classification).toBe("RCT")
    expect(r.reason).toContain("abstract")
  })

  it("OBSERVATIONAL", () => {
    expect(classifyEvidence({ title: "A cohort study of sunscreen use and photoaging" }, NOW).classification).toBe("OBSERVATIONAL")
    expect(classifyEvidence({ title: "Cross-sectional analysis of acne prevalence in teens" }, NOW).classification).toBe("OBSERVATIONAL")
    // case-control pertenece a observacional, NO a caso clínico
    expect(classifyEvidence({ title: "A case-control study of psoriasis triggers" }, NOW).classification).toBe("OBSERVATIONAL")
  })

  it("CASE_REPORT", () => {
    const r = classifyEvidence({ title: "Case report: allergic contact dermatitis from a new preservative" }, NOW)
    expect(r.classification).toBe("CASE_REPORT")
    expect(r.score).toBe(40)
  })

  it("PRECLINICAL", () => {
    expect(classifyEvidence({ title: "Effect of X in a murine model of dermatitis" }, NOW).classification).toBe("PRECLINICAL")
    expect(classifyEvidence({ title: "Ascorbic acid penetration: an in vitro study" }, NOW).classification).toBe("PRECLINICAL")
  })

  it("NARRATIVE_REVIEW", () => {
    expect(classifyEvidence({ title: "A review of botanical extracts for skincare" }, NOW).classification).toBe("NARRATIVE_REVIEW")
    expect(classifyEvidence({ title: "Advances in skin whitening: mechanisms and future perspectives" }, NOW).classification).toBe("NARRATIVE_REVIEW")
    expect(classifyEvidence({ title: "Chemical peels: an overview" }, NOW).classification).toBe("NARRATIVE_REVIEW")
  })

  it("UNCLASSIFIED cuando no hay marcadores", () => {
    const r = classifyEvidence({ title: "Daily moisturizer usage patterns among women" }, NOW)
    expect(r.classification).toBe("UNCLASSIFIED")
    expect(r.score).toBe(0)
    expect(r.classifiable).toBe(false)
    expect(r.reason).toContain("no aporta validez")
  })
})

describe("classifyEvidence — casos de keywords en conflicto", () => {
  it("'Systematic review and meta-analysis' → gana META_ANALYSIS (orden de especificidad)", () => {
    expect(classifyEvidence({ title: "Systematic review and meta-analysis of retinol studies" }, NOW).classification).toBe("META_ANALYSIS")
  })

  it("Preclínico tiene prioridad sobre RCT (animal no es ensayo clínico)", () => {
    expect(classifyEvidence({ title: "Randomized trial of X in a murine model" }, NOW).classification).toBe("PRECLINICAL")
  })

  it("'randomized' sin companion de ensayo NO es RCT (falso positivo)", () => {
    expect(classifyEvidence({ title: "Blood flow measured in randomized order across sessions" }, NOW).classification).toBe("UNCLASSIFIED")
  })

  it("El título manda: menciones de otros estudios en el abstract no contaminan", () => {
    const r = classifyEvidence(
      {
        title: "Systematic review of topical treatments",
        excerpt: "Included randomized trials and one case report from previous work.",
      },
      NOW
    )
    expect(r.classification).toBe("SYSTEMATIC_REVIEW")
    expect(r.reason).toContain("título")
  })

  it("'review' en contexto secundario de un RCT no lo convierte en revisión (título primero)", () => {
    const r = classifyEvidence(
      { title: "Randomized controlled trial of niacinamide4%", excerpt: "Prior reviews are discussed." },
      NOW
    )
    expect(r.classification).toBe("RCT")
  })
})

describe("classifyEvidence — campos ausentes", () => {
  it("sin título ni excerpt → UNCLASSIFIED seguro", () => {
    const r = classifyEvidence({}, NOW)
    expect(r.classification).toBe("UNCLASSIFIED")
    expect(r.score).toBe(0)
    expect(r.reason).toContain("Sin título ni excerpt")
  })

  it("con excerpt vacío y título sin marcadores → UNCLASSIFIED", () => {
    expect(classifyEvidence({ title: "Some observation", excerpt: "" }, NOW).classification).toBe("UNCLASSIFIED")
  })

  it("fechas ausentes o inválidas no rompen (sin obsolescencia)", () => {
    const r = classifyEvidence({ title: "A randomized controlled trial of X", publishedAt: null }, NOW)
    expect(r.outdated).toBe(false)
    const bad = classifyEvidence({ title: "A randomized controlled trial of X", publishedAt: new Date("invalid") }, NOW)
    expect(bad.outdated).toBe(false)
    expect(bad.classification).toBe("RCT")
  })

  it("kind no-científico (encyclopedia) jamás es evidencia primaria", () => {
    const r = classifyEvidence({ title: "Retinol", kind: "encyclopedia", excerpt: "Retinol is vitamin A, used in randomized trials." }, NOW)
    expect(r.classification).toBe("UNCLASSIFIED")
    expect(r.reason).toContain("no es una publicación científica")
  })

  it("kind explícito extendido paper:rct tiene prioridad", () => {
    const r = classifyEvidence({ title: "Something opaque", kind: "paper:rct" }, NOW)
    expect(r.classification).toBe("RCT")
    expect(r.reason).toContain("kind")
  })

  it("kind='paper' genérico sigue el camino de keywords", () => {
    expect(classifyEvidence({ title: "A cohort study of X", kind: "paper" }, NOW).classification).toBe("OBSERVATIONAL")
    expect(classifyEvidence({ title: "Plain title", kind: "paper" }, NOW).classification).toBe("UNCLASSIFIED")
  })
})

describe("classifyEvidence — evidencia antigua/desconocida", () => {
  it("RCT con >5 años → outdated y score ×0.8", () => {
    const r = classifyEvidence({ title: "A randomized controlled trial of X", publishedAt: yearsAgo(8) }, NOW)
    expect(r.outdated).toBe(true)
    expect(r.score).toBeCloseTo(64, 5)
    expect(r.reason).toContain("Obsoleta")
    expect(r.reason).toContain(String(OUTDATED_YEARS))
  })

  it("RCT reciente → sin castigo", () => {
    const r = classifyEvidence({ title: "A randomized controlled trial of X", publishedAt: yearsAgo(1) }, NOW)
    expect(r.outdated).toBe(false)
    expect(r.score).toBe(80)
  })

  it("revisión narrativa antigua NO se penaliza (no es evidencia primaria)", () => {
    const r = classifyEvidence({ title: "A review of old remedies", publishedAt: yearsAgo(20) }, NOW)
    expect(r.outdated).toBe(false)
    expect(r.score).toBe(35)
  })

  it("UNCLASSIFIED nunca se vuelve obsoleto", () => {
    const r = classifyEvidence({ title: "Plain title", publishedAt: yearsAgo(15) }, NOW)
    expect(r.outdated).toBe(false)
    expect(r.classifiable).toBe(false)
  })
})

describe("detectEvidenceConflict", () => {
  const rctPos: EvidenceSource = {
    title: "Randomized trial of X",
    excerpt: "Skin hydration significantly improved versus control.",
  }
  const rctNeg: EvidenceSource = {
    title: "Randomized trial of Y",
    excerpt: "There was no significant difference between groups.",
  }

  it("detecta señales opuestas entre las dos mejores fuentes", () => {
    const r = detectEvidenceConflict([rctPos, rctNeg], NOW)
    expect(r.detected).toBe(true)
    expect(r.positives).toHaveLength(1)
    expect(r.negatives).toHaveLength(1)
    expect(r.reason).toContain("opuestas")
  })

  it("sin señales opuestas → no conflicto", () => {
    const r = detectEvidenceConflict([rctPos, { title: "Randomized trial of Z", excerpt: "Hydration significantly improved in both groups." }], NOW)
    expect(r.detected).toBe(false)
  })

  it("una sola fuente no puede crear conflicto", () => {
    expect(detectEvidenceConflict([rctPos], NOW).detected).toBe(false)
  })

  it("fuentes no clasificables no participan en conflicto", () => {
    const r = detectEvidenceConflict(
      [{ title: "Plain observational note", excerpt: "no significant difference was found" }, rctPos],
      NOW
    )
    expect(r.detected).toBe(false) // la primera es UNCLASSIFIED (no entra)
  })

  it("detección es conservadora: revisiones no generan conflicto", () => {
    const r = detectEvidenceConflict(
      [
        { title: "Systematic review of X", excerpt: "no significant difference was found across trials" },
        { title: "A review of Y", excerpt: "significantly improved outcomes were reported" },
      ],
      NOW
    )
    expect(r.detected).toBe(false)
  })
})
