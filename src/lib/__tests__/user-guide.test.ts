import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * Capa de decisión de la "guía de usuario" (`@/lib/user-guide`).
 *
 * Es una función PURA: recibe el estado real del usuario y devuelve los pasos.
 * Aquí se comprueba una regla por estado, que es justo lo que se quiere
 * garantizar: el paso principal es SIEMPRE el más pequeño que desbloquea al
 * usuario y un usuario al día NO recibe pasos.
 */

const { mockDb, mockGetUsageInfo } = vi.hoisted(() => ({
  mockDb: {},
  mockGetUsageInfo: vi.fn()
}))

vi.mock("@/lib/db", () => ({ db: mockDb }))
vi.mock("@/lib/usage", () => ({ getUsageInfo: mockGetUsageInfo }))

import {
  buildGuideSteps,
  classifyFailureCause,
  daysSince,
  summarizeGuideState,
  GUIDE_MAX_STEPS,
  GUIDE_REPEAT_ANALYSIS_DAYS,
  type GuideState
} from "@/lib/user-guide"

const NOW = new Date("2026-12-18T10:00:00.000Z")
const DAY = 24 * 60 * 60 * 1000

function daysAgo(n: number): Date {
  return new Date(NOW.getTime() - n * DAY)
}

function state(overrides: Partial<GuideState> = {}): GuideState {
  return {
    userId: "user_1",
    plan: "FREE",
    isUnlimited: false,
    monthlyLimit: 3,
    trialEndsAt: null,
    createdAt: daysAgo(10),
    lastActivityAt: daysAgo(1),
    analysisCount: 0,
    lastAnalysisAt: null,
    lastAnalysisId: null,
    lastFailure: null,
    remainingAnalyses: 3,
    hasUsedProFeature: false,
    hasPaid: false,
    ...overrides
  }
}

describe("user-guide · capa de decisión", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("usuario nuevo sin ningún análisis → primer análisis (urgencia alta)", () => {
    const steps = buildGuideSteps(state(), NOW)

    expect(steps.length).toBeGreaterThan(0)
    expect(steps[0].id).toBe("first_analysis")
    expect(steps[0].urgency).toBe("high")
    expect(steps[0].href).toBe("/analysis")
    // Dato real del usuario en la descripción: días desde el registro.
    expect(steps[0].params?.days).toBe(10)
  })

  it("usuario nuevo sin análisis NO recibe pasos secundarios (no hay nada que compartir)", () => {
    const steps = buildGuideSteps(state(), NOW)

    expect(steps.map((s) => s.id)).toEqual(["first_analysis"])
  })

  it("último análisis falló y no hay análisis previo → reintentar con la causa", () => {
    const steps = buildGuideSteps(
      state({
        lastFailure: { at: daysAgo(1), cause: "timeout", delivered: false }
      }),
      NOW
    )

    expect(steps[0].id).toBe("retry_failed_analysis")
    expect(steps[0].urgency).toBe("high")
    expect(steps[0].href).toBe("/analysis")
    expect(steps[0].meta?.cause).toBe("timeout")
  })

  it("el fallo manda sobre el resto de reglas aunque el usuario ya tenga análisis", () => {
    const steps = buildGuideSteps(
      state({
        analysisCount: 3,
        lastAnalysisAt: daysAgo(5),
        lastAnalysisId: "a1",
        lastFailure: { at: daysAgo(1), cause: "rateLimit", delivered: false }
      }),
      NOW
    )

    expect(steps[0].id).toBe("retry_failed_analysis")
  })

  it("un fallo ya entregado (el análisis se materializó) NO se propone reintentar", () => {
    const steps = buildGuideSteps(
      state({
        analysisCount: 1,
        lastAnalysisAt: daysAgo(2),
        lastAnalysisId: "a1",
        lastFailure: { at: daysAgo(3), cause: "unknown", delivered: true }
      }),
      NOW
    )

    expect(steps.map((s) => s.id)).not.toContain("retry_failed_analysis")
  })

  it("un fallo viejo (fuera de la ventana) NO se propone reintentar", () => {
    const steps = buildGuideSteps(
      state({
        lastFailure: { at: daysAgo(30), cause: "timeout", delivered: false }
      }),
      NOW
    )

    expect(steps.map((s) => s.id)).not.toContain("retry_failed_analysis")
    expect(steps[0].id).toBe("first_analysis")
  })

  it("tiene análisis pero nunca ha usado nada premium → probar Premium", () => {
    const steps = buildGuideSteps(
      state({
        analysisCount: 2,
        lastAnalysisAt: daysAgo(4),
        lastAnalysisId: "a2",
        remainingAnalyses: 1
      }),
      NOW
    )

    expect(steps[0].id).toBe("try_premium")
    expect(steps[0].href).toBe("/pricing")
    // Dato real: el límite mensual del plan del usuario.
    expect(steps[0].params?.limit).toBe(3)
  })

  it("con prueba Premium activa → aprovechar la prueba (días reales restantes)", () => {
    const steps = buildGuideSteps(
      state({
        analysisCount: 1,
        lastAnalysisAt: daysAgo(2),
        lastAnalysisId: "a1",
        trialEndsAt: new Date(NOW.getTime() + 3 * DAY)
      }),
      NOW
    )

    expect(steps[0].id).toBe("use_trial")
    expect(steps[0].href).toBe("/analysis")
    expect(steps[0].params?.days).toBe(3)
  })

  it("plan pagado (ilimitado) sin usar → aprovechar lo pagado", () => {
    const steps = buildGuideSteps(
      state({
        plan: "PREMIUM",
        isUnlimited: true,
        monthlyLimit: -1,
        analysisCount: 1,
        lastAnalysisAt: daysAgo(3),
        lastAnalysisId: "a1",
        remainingAnalyses: 0
      }),
      NOW
    )

    expect(steps[0].id).toBe("use_unlimited")
    expect(steps[0].href).toBe("/analysis")
    expect(steps[0].params?.n).toBe(1)
  })

  it("sin cuota disponible → comprar un pack (manda sobre el primer análisis)", () => {
    const steps = buildGuideSteps(state({ remainingAnalyses: 0 }), NOW)

    expect(steps[0].id).toBe("buy_pack")
    expect(steps[0].href).toBe("/pricing")
  })

  it("análisis muy viejo → repetir (la piel cambia)", () => {
    const steps = buildGuideSteps(
      state({
        analysisCount: 3,
        lastAnalysisAt: daysAgo(GUIDE_REPEAT_ANALYSIS_DAYS + 5),
        lastAnalysisId: "a3",
        hasUsedProFeature: true
      }),
      NOW
    )

    expect(steps[0].id).toBe("repeat_analysis")
    expect(steps[0].params?.days).toBe(GUIDE_REPEAT_ANALYSIS_DAYS + 5)
  })

  it("usuario ACTIVO (análisis recientes + funciones premium usadas) → sin pasos", () => {
    const steps = buildGuideSteps(
      state({
        analysisCount: 4,
        lastAnalysisAt: daysAgo(2),
        lastAnalysisId: "a4",
        hasUsedProFeature: true,
        hasPaid: true,
        remainingAnalyses: 2
      }),
      NOW
    )

    expect(steps).toEqual([])
  })

  it("nunca devuelve más de 3 pasos (principal + 2 secundarios)", () => {
    const steps = buildGuideSteps(
      state({
        analysisCount: 5,
        lastAnalysisAt: daysAgo(40),
        lastAnalysisId: "a5",
        hasUsedProFeature: false
      }),
      NOW
    )

    expect(steps.length).toBeLessThanOrEqual(GUIDE_MAX_STEPS)
    expect(steps.length).toBe(GUIDE_MAX_STEPS)
    expect(steps[0].id).toBe("repeat_analysis")
  })

  it("los pasos secundarios enlazan a rutas que existen en la app", () => {
    const steps = buildGuideSteps(
      state({
        analysisCount: 2,
        lastAnalysisAt: daysAgo(40),
        lastAnalysisId: "abc123"
      }),
      NOW
    )

    const hrefs = steps.map((s) => s.href)
    expect(hrefs).toContain("/analysis")
    expect(hrefs).toContain("/dashboard/history")
    expect(hrefs).toContain("/analysis/results/abc123")
  })

  it("todos los pasos tienen claves de traducción del diccionario `guide.*`", () => {
    const steps = buildGuideSteps(
      state({ analysisCount: 1, lastAnalysisAt: daysAgo(30), lastAnalysisId: "a1" }),
      NOW
    )

    for (const step of steps) {
      expect(step.titleKey.startsWith("guide.")).toBe(true)
      expect(step.descriptionKey.startsWith("guide.")).toBe(true)
      expect(step.actionLabelKey.startsWith("guide.")).toBe(true)
    }
  })
})

describe("user-guide · helpers", () => {
  it("classifyFailureCause deduce la causa probable del error del job", () => {
    expect(classifyFailureCause("ETIMEDOUT analyzing image")).toBe("timeout")
    expect(classifyFailureCause("HTTP 429 rate limit reached")).toBe("rateLimit")
    expect(classifyFailureCause("image quality too dark")).toBe("badPhoto")
    expect(classifyFailureCause("401 unauthorized invalid api key")).toBe("provider")
    expect(classifyFailureCause("algo raro")).toBe("unknown")
    expect(classifyFailureCause(null)).toBe("unknown")
  })

  it("daysSince devuelve null sin fecha y días transcurridos con fecha", () => {
    expect(daysSince(null, NOW)).toBeNull()
    expect(daysSince(daysAgo(5), NOW)).toBe(5)
  })

  it("summarizeGuideState serializa las fechas y expone los días de prueba", () => {
    const summary = summarizeGuideState(
      state({
        trialEndsAt: new Date(NOW.getTime() + 2 * DAY),
        analysisCount: 1,
        lastAnalysisAt: daysAgo(1)
      }),
      NOW
    )

    expect(summary.trialDaysLeft).toBe(2)
    expect(summary.daysSinceLastAnalysis).toBe(1)
    expect(typeof summary.lastAnalysisAt).toBe("string")
    expect(summary.analysisCount).toBe(1)
  })
})
