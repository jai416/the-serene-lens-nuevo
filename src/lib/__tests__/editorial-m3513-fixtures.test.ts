import { describe, it, expect } from "vitest"
import { validateContent } from "@/lib/editorial/content-validator"
import { auditClaims, splitClaimPropositions } from "@/lib/editorial/claim-audit"
import { buildEvidenceRegistry, type BriefSource } from "@/lib/editorial/evidence-registry"
import { buildContentBrief, type BriefInput } from "@/lib/editorial/brief"
import { scoreEditorialOpportunity, type EditorialContext, type TrendSignals } from "@/lib/editorial/scoring"
import { evaluateGap, type GapEvaluation } from "@/lib/editorial/gap"
import type { DraftPayload, CarouselSlide } from "@/lib/editorial/content-writer"

/**
 * M3.5.13 Fase E — fixtures de los defectos reales detectados en M3.5.12
 * (10 casos). Local, determinista, SIN llamadas a proveedores. Ningún caso
 * declara contenido científicamente validado: solo verifica que los
 * CONTROLES existentes (y los nuevos) se disparan con la severidad correcta.
 */

// ── Fixtures ──────────────────────────────────────────────────────────────
const SRC: BriefSource = {
  url: "https://pubmed.ncbi.nlm.nih.gov/70000001/",
  title: "Trial of X in dermatitis",
  publisher: "PubMed",
  kind: "paper",
  excerpt: "In the trial,68% of patients improved and,56% reported less itch after4 weeks.",
  publishedAt: new Date("2026-06-01"),
}
const SRC_PRE: BriefSource = {
  url: "https://pubmed.ncbi.nlm.nih.gov/70000002/",
  title: "Effect of X in an in vitro skin model",
  publisher: "PubMed",
  kind: "paper",
  excerpt: "In vitro experiments across a cell line showed barrier changes. No human data were collected.",
  publishedAt: new Date("2026-06-01"),
}
const SOURCES = [SRC, SRC_PRE]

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
const brief = () => buildContentBrief(makeBriefInput(SOURCES))
const registry = () => buildEvidenceRegistry({ briefId: brief().id, topic: brief().identification.topic, sources: SOURCES })
const evTrial = () => registry().evidences.find((e) => e.sourceUrl === SRC.url)!
const evPre = () => registry().evidences.find((e) => e.sourceUrl === SRC_PRE.url)!

const auditClaim = (claim: string, opts: { ids?: string[]; scope?: string } = {}) =>
  auditClaims({
    brief: brief(),
    draft: {
      format: "CAROUSEL",
      slides: [],
      claimLinks: [{
        claim,
        evidenceIds: opts.ids ?? [evTrial().evidenceId],
        claimType: "SCIENTIFIC",
        sourceUrl: SRC.url,
        slideNumber: 1,
        ...(opts.scope !== undefined ? { scope: opts.scope } : {}),
      }],
    } as unknown as DraftPayload,
    registry: registry(),
  })

const slide = (n: number, title: string, text: string): CarouselSlide =>
  ({ number: n, title, text, objective: "x", visualIdea: "y" })

const carousel = (slides: CarouselSlide[], over: Partial<DraftPayload> = {}): DraftPayload =>
  ({ format: "CAROUSEL", slides, cta: null, claimLinks: [], ...over }) as DraftPayload

const validate = (draft: DraftPayload) => validateContent({ brief: brief(), draft, sources: SOURCES })

// ── Casos1-3: claims compuestos y mezcla de modelos (Fase A) ─────────────

describe("Fixture1-3 — claims compuestos y modelos", () => {
  it("1) compuesto con DOS proposiciones respaldadas → COMPOUND_CLAIM NEEDS_REVIEW (baja de VERIFIED)", () => {
    const props = splitClaimPropositions("El68% de los pacientes mejoró y el56% redujo el prurito.")
    expect(props).toHaveLength(2) // separación léxica
    const r = auditClaim("El68% de los pacientes mejoró y el56% redujo el prurito.")
    const issue = r.issues.find((i) => i.code === "COMPOUND_CLAIM")
    expect(issue?.severity).toBe("NEEDS_REVIEW")
    expect(issue?.claimLinkIndex).toBe(0)
    expect(issue?.field).toBe("claim")
    expect(r.claimStatuses[0].status).toBe("NEEDS_REVIEW") // NUNCA VERIFIED para compuesto
    expect(r.claimStatuses[0].reasons.join(" ")).toContain("claim compuesto")
    expect(r.limitations.join(" ")).toContain("revisión humana")
  })

  it("2) compuesto con UNA proposición respaldada y otra sin respaldo → sigue BLOCKED (no se debilita)", () => {
    const r = auditClaim("El68% de los pacientes mejoró y el99% lo logró todo.")
    expect(r.issues.some((i) => i.code === "COMPOUND_CLAIM")).toBe(true)
    expect(r.issues.some((i) => (i.code === "ALTERED_NUMBER" || i.code === "FABRICATED_NUMBER") && i.severity === "BLOCKED")).toBe(true)
    expect(r.claimStatuses[0].status).toBe("BLOCKED") // el compuesto no suaviza el bloqueo
  })

  it("3) claim clínico con evidencia PRECLINICAL → PRECLINICAL_AS_CLINICAL (control existente intacto)", () => {
    const r = auditClaim("La eficacia demostrada en humanos confirma el resultado del estudio.", { ids: [evPre().evidenceId] })
    expect(r.issues.some((i) => i.code === "PRECLINICAL_AS_CLINICAL")).toBe(true)
    expect(r.claimStatuses[0].status).not.toBe("VERIFIED")
  })
})

// ── Casos4-6: porcentajes y absolutos (Fase B — reproducen M3.5.12) ──────

describe("Fixture4-6 — numeric & absolute integrity (slide6 de M3.5.12)", () => {
  it("4) porcentaje sin fuente asociada → UNSOURCED_PERCENTAGE NEEDS_REVIEW (severidad intacta)", () => {
    const v = validate(carousel([
      slide(1, "Resultado clave", "El100% de los usuarios notó cambios desde el primer uso."),
      slide(2, "A", "Explicación educativa para cuidar tu piel con evidencia verificable de fuentes reales."),
      slide(3, "B", "Otra explicación con información clara y útil para la lectora."),
    ]))
    const issue = v.issues.find((i) => i.code === "UNSOURCED_PERCENTAGE")
    expect(issue?.severity).toBe("NEEDS_REVIEW")
    expect(v.status).not.toBe("READY_FOR_REVIEW")
  })

  it("5) absoluto no respaldado (\"Todos…\") → ABSOLUTE_UNVERIFIED NEEDS_REVIEW", () => {
    const v = validate(carousel([
      slide(1, "Para todos", "Todos los usuarios deben aplicarlo a diario sin excepción."),
      slide(2, "A", "Explicación educativa para cuidar tu piel con evidencia verificable de fuentes reales."),
      slide(3, "B", "Otra explicación con información clara y útil para la lectora."),
    ]))
    const issue = v.issues.find((i) => i.code === "ABSOLUTE_UNVERIFIED")
    expect(issue?.severity).toBe("NEEDS_REVIEW")
    expect(v.status).not.toBe("READY_FOR_REVIEW")
  })

  it("6) NEGACIÓN que contiene una cifra → el control SIGUE disparado (contexto NEGATIVA, nunca bypass)", () => {
    const v = validate(carousel([
      slide(1, "Resumen rápido", "Ningún protector bloquea el100% de los rayos UV en esta categoría."),
      slide(2, "A", "Explicación educativa para cuidar tu piel con evidencia verificable de fuentes reales."),
      slide(3, "B", "Otra explicación con información clara y útil para la lectora."),
    ]))
    const issue = v.issues.find((i) => i.code === "UNSOURCED_PERCENTAGE")
    expect(issue, "la negación NO convierte la cifra en válida").toBeDefined()
    expect(issue?.severity).toBe("NEEDS_REVIEW")
    expect(issue?.context).toBe("NEGATIVA")
    expect(v.status).not.toBe("READY_FOR_REVIEW")
  })
})

// ── Casos7-9: alineación editorial y hooks (Fase C) ───────────────────────

describe("Fixture7-9 — título↔contenido y hooks", () => {
  it("7a) título «Mito vs realidad» SIN mitos en el contenido → TITLE_CONTENT_MISMATCH NEEDS_REVIEW", () => {
    const v = validate(carousel([
      slide(1, "Mito vs realidad", "Una encuesta a400 atletas mostró alta exposición solar durante la temporada."),
      slide(2, "A", "Explicación educativa para cuidar tu piel con evidencia verificable de fuentes reales."),
      slide(3, "B", "Otra explicación con información clara y útil para la lectora."),
    ]))
    const issue = v.issues.find((i) => i.code === "TITLE_CONTENT_MISMATCH")
    expect(issue?.severity).toBe("NEEDS_REVIEW")
    expect(issue?.detail).toContain("Mito vs realidad")
  })

  it("7b) título de mitos CON mitos y refutación en el contenido → sin TITLE_CONTENT_MISMATCH (legítimo pasa)", () => {
    const v = validate(carousel([
      slide(1, "Mito vs realidad", "Mito: “el protector bloquea todo”. Realidad: ningún filtro bloquea el100% de los rayos UV."),
      slide(2, "A", "Explicación educativa para cuidar tu piel con evidencia verificable de fuentes reales."),
      slide(3, "B", "Otra explicación con información clara y útil para la lectora."),
    ]))
    expect(v.issues.some((i) => i.code === "TITLE_CONTENT_MISMATCH")).toBe(false)
    // el control numérico del100% sigue aplicando aunque el título sea legítimo
    expect(v.issues.some((i) => i.code === "UNSOURCED_PERCENTAGE")).toBe(true)
  })

  it("8) hook genérico (fórmula de manual) → GENERIC_HOOK INFO (y ampliación M3.5.13 detecta «¿te preguntas por qué?»)", () => {
    const v = validate(carousel([
      slide(1, "A", "Explicación educativa para cuidar tu piel con evidencia verificable de fuentes reales."),
      slide(2, "B", "Otra explicación con información clara y útil para la lectora."),
      slide(3, "C", "Tercera explicación con información clara para la lectora."),
    ], { hook: "¿Te preguntas por qué tu piel necesita protección?" }))
    expect(v.issues.some((i) => i.code === "GENERIC_HOOK" && i.severity === "INFO")).toBe(true)
  })

  it("9a) hook que introduce una promesa científica nueva → EXAGGERATION NEEDS_REVIEW", () => {
    const v = validate(carousel([
      slide(1, "A", "Explicación educativa para cuidar tu piel con evidencia verificable de fuentes reales."),
      slide(2, "B", "Otra explicación con información clara y útil para la lectora."),
      slide(3, "C", "Tercera explicación con información clara para la lectora."),
    ], { hook: "Elimina tus manchas en7 días sin esfuerzo." }))
    const issue = v.issues.find((i) => i.code === "EXAGGERATION")
    expect(issue, "promesa de resultado en el hook debe detectarse").toBeDefined()
    expect(issue?.severity).toBe("NEEDS_REVIEW")
    expect(v.status).not.toBe("READY_FOR_REVIEW")
  })

  it("9b) hook con cifra sin respaldo → UNSOURCED_PERCENTAGE (el hook también se audita)", () => {
    const v = validate(carousel([
      slide(1, "A", "Explicación educativa para cuidar tu piel con evidencia verificable de fuentes reales."),
      slide(2, "B", "Otra explicación con información clara y útil para la lectora."),
      slide(3, "C", "Tercera explicación con información clara para la lectora."),
    ], { hook: "El98% de las pieles mejoró desde el primer uso." }))
    expect(v.issues.some((i) => i.code === "UNSOURCED_PERCENTAGE")).toBe(true)
    expect(v.status).not.toBe("READY_FOR_REVIEW")
  })
})

// ── Caso10: scope excede la población (Fase A/C) ─────────────────────────

describe("Fixture10 — scope excede la población de la evidencia", () => {
  it("claim con población fuera del scope declarado → SCOPE_MISMATCH BLOCKED", () => {
    const r = auditClaim("En400 pacientes se observó mejoría con el tratamiento.", { scope: "60 pacientes en el subestudio" })
    const issue = r.issues.find((i) => i.code === "SCOPE_MISMATCH")
    expect(issue?.severity).toBe("BLOCKED")
    expect(r.claimStatuses[0].status).toBe("BLOCKED")
  })

  it("claim simple con números respaldados y sin compuestos → sigue VERIFIED (no se degradó lo correcto)", () => {
    const r = auditClaim("El68% de los pacientes mejoró con el tratamiento.")
    expect(r.issues.filter((i) => i.severity !== "INFO")).toHaveLength(0)
    expect(r.claimStatuses[0].status).toBe("VERIFIED")
    expect(splitClaimPropositions("El68% de los pacientes mejoró con el tratamiento.")).toHaveLength(0)
  })
})
