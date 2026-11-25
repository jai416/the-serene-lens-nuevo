import { describe, it, expect } from "vitest"
import {
  estimateTokens,
  estimateTokensDetailed,
  preflight,
  KNOWN_LIMITS,
  OUTPUT_RESERVE_DEFAULT,
} from "@/lib/editorial/token-budget"
import { buildWriterMessages } from "@/lib/editorial/content-writer"
import { buildContentBrief, type BriefSource } from "@/lib/editorial/brief"
import { scoreEditorialOpportunity, type EditorialContext, type TrendSignals } from "@/lib/editorial/scoring"
import { evaluateGap } from "@/lib/editorial/gap"
import { buildCorpusIndex } from "@/lib/editorial/corpus-index"
import { REAL_CORPUS } from "./fixtures/editorial-corpus"
import { E6_REAL_SOURCES } from "./fixtures/editorial-e6-cases"

/**
 * Fase E — Calibración del estimador con el ÚNICO ground truth disponible:
 * la llamada real M3.5.10 reportó `usage.prompt_tokens = 3027` para el
 * system+packet E6 que estimamos en 4850 (+60,2% = +1823 tokens).
 *
 * Reglas de la fase:
 *  - NO se recalibra con una sola observación (las tasas NO cambian).
 *  - Se documenta error absoluto/porcentual y se mantiene el sistema
 *    conservador y monótono (M3.5.8 ≥ M3.5.7 para cualquier texto).
 *  - Ningún packet se eleva a READY por una mejora del estimador.
 *  - Ground truth solo donde existe; el resto documenta estimación.
 */

const REAL_PROMPT_TOKENS_M3510 = 3027 // usage.prompt_tokens real (M3.5.10)
const ESTIMATED_PROMPT_M3510 = 4850 // preflight registrado en M3.5.10

// ── Escenario con ground truth (E6 real) ──────────────────────────────────
const index = buildCorpusIndex(REAL_CORPUS)
const gap = evaluateGap(index, { topic: "protector solar" })
const ctx: EditorialContext = {
  platform: "INSTAGRAM", format: "CAROUSEL", audience: "BEGINNER",
  saasAngle: "ANALYZER", freshness: { kind: "RECENT_RESEARCH", date: new Date("2026-11-16") }, now: new Date(),
}
const trend: TrendSignals = { evidence: 51, confidence: "HIGH", conflict: false, action: "MONITOR", evidenceClass: "OBSERVATIONAL" }
const brief = buildContentBrief({
  gap, context: ctx, score: scoreEditorialOpportunity(gap, ctx, trend), trend, sources: E6_REAL_SOURCES, now: new Date(),
})
const messages = buildWriterMessages(brief, E6_REAL_SOURCES)

describe("Calibración — ground truth M3.5.10 (prompt real = 3027 tokens)", () => {
  it("el REGISTRO M3.5.10 (est4850 vs real3027) es conservador: nunca subestimó", () => {
    // Aritmética sobre los valores REGISTRADOS en M3.5.10 (uso real del proveedor)
    expect(ESTIMATED_PROMPT_M3510).toBeGreaterThanOrEqual(REAL_PROMPT_TOKENS_M3510)
    const absError = ESTIMATED_PROMPT_M3510 - REAL_PROMPT_TOKENS_M3510
    const pctError = (absError / REAL_PROMPT_TOKENS_M3510) * 100
    expect(absError).toBe(1823)
    expect(Math.round(pctError * 10) / 10).toBe(60.2) // +60,2% (spec)
    // tope de sanidad: sobreestimar > ×2 sería inútil, no conservador
    expect(ESTIMATED_PROMPT_M3510).toBeLessThan(REAL_PROMPT_TOKENS_M3510 * 2)
  })

  it("la estimación ACTUAL del system+packet sigue conservadora (y explica el crecimiento)", () => {
    const est = estimateTokens(messages.system) + estimateTokens(messages.packet)
    expect(est).toBeGreaterThanOrEqual(REAL_PROMPT_TOKENS_M3510) // ≥ real3027
    expect(est).toBeLessThan(REAL_PROMPT_TOKENS_M3510 * 2)
    // M3.5.11 alargó el schema CAROUSEL (claimLinks explícito) → el system
    // creció y la estimación también: est_actual ≥ est_M3.5.10 registrado
    expect(est).toBeGreaterThanOrEqual(ESTIMATED_PROMPT_M3510)
  })

  it("NUNCA se eleva a READY por el estimador: el packet E6 sigue en NEEDS_REVIEW", () => {
    const pf = preflight({ system: messages.system, packet: messages.packet })
    expect(pf.state).toBe("NEEDS_REVIEW") // inputTotal > strict3700, < loose7200
    expect(pf.tokens.inputTotal).toBeGreaterThanOrEqual(ESTIMATED_PROMPT_M3510)
    expect(pf.tokens.inputBase).toBeGreaterThanOrEqual(estimateTokens(messages.system) + estimateTokens(messages.packet))
  })

  it("umbrales de presupuesto SIN cambios (no se tocan para hacer pasar nada)", () => {
    expect(KNOWN_LIMITS.GROQ_TPM).toBe(8000)
    expect(OUTPUT_RESERVE_DEFAULT).toBe(3500)
    expect(KNOWN_LIMITS.SAFETY_RATIO).toBe(0.1)
    expect(KNOWN_LIMITS.UNCERTAINTY_RATIO).toBe(0.1)
    const pf = preflight({ system: "s".repeat(3000), packet: "p".repeat(6000) })
    expect(pf.tokens.budgetStrict).toBe(3700)
    expect(pf.tokens.availableBudget).toBe(7200)
    expect(pf.tokens.safetyMargin).toBe(800)
  })

  it("documenta qué sigue siendo insuficiente (reasoning, salida, TPM)", () => {
    // El completion real (1965) incluyó850 reasoning tokens: la reserva de
    // salida (3500) es CONFIGURADA, no estimada — no se estima el output.
    // La TPM sigue sin saber si cuenta la salida (1 sola observación, sin413).
    const pf = preflight({ system: messages.system, packet: messages.packet })
    expect(pf.tokens.outputReserved).toBe(3500) // config, no estimación
    expect(pf.estimationNote).toContain("APROXIMADA")
    expect(pf.tokens.confidence).toBe("APPROXIMATE")
  })
})

// ── Fixtures SIN ground truth: solo propiedades verificables ──────────────

const FIXTURES: Array<{ name: string; text: string; realTokens: null }> = [
  { name: "prosa española larga", realTokens: null, text: "La protección solar diaria es esencial para prevenir el envejecimiento prematuro de la piel y reducir el riesgo de manchas. ".repeat(60) },
  { name: "URLs extensas", realTokens: null, text: "https://pubmed.ncbi.nlm.nih.gov/43047305/?tool=pmcentrez&report=abstract ".repeat(30) },
  { name: "PMIDs e identificadores", realTokens: null, text: "ev-8bd7937e-0 43048974 SPF50 PA++++ ".repeat(60) },
  { name: "JSON/metadata del packet", realTokens: null, text: JSON.stringify({ claimLinks: [{ claim: "x", evidenceIds: ["ev-1"], claimType: "SCIENTIFIC" }], slides: [1, 2, 3] }).repeat(40) },
  { name: "caráteres especiales", realTokens: null, text: "⚠ aviso → temperatura 37°C «importante» · ©regulado… ".repeat(50) },
]

describe("Fixtures de calibración sin ground truth (propiedades, no valores reales)", () => {
  it("cada fixture registra estimación, determinismo y monotonía (realTokens=null)", () => {
    for (const f of FIXTURES) {
      const d1 = estimateTokensDetailed(f.text)
      const d2 = estimateTokensDetailed(f.text)
      expect(f.realTokens, f.name).toBeNull() // sin inventar tokens reales
      expect(d1.tokens, f.name).toBe(d2.tokens) // determinismo
      expect(d1.tokens, f.name).toBeGreaterThanOrEqual(Math.ceil(f.text.length / 3)) // ≥ M3.5.7
      expect(d1.method, f.name).toContain("APROXIMADA")
      const comp = d1.components
      expect(comp.words + comp.identifiers + comp.urls + comp.symbols + comp.whitespace, f.name).toBe(d1.tokens) // partición exacta
    }
  })

  it("el desglose por componentes explica de dónde sale la estimación", () => {
    const urlOnly = estimateTokensDetailed("https://pubmed.ncbi.nlm.nih.gov/43047305/")
    expect(urlOnly.components.urls).toBeGreaterThan(0)
    expect(urlOnly.components.words).toBe(0)
    const prose = estimateTokensDetailed("La piel necesita protección solar diaria. ".repeat(10))
    expect(prose.components.words).toBeGreaterThan(0)
    expect(prose.components.urls).toBe(0)
  })
})
