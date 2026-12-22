import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * Capa de DATOS de la "guía de usuario": `getStuckUserGuides()`.
 *
 * Es la función que alimenta el recordatorio por Telegram del cron de
 * onboarding. Aquí se comprueba lo que evita QUE SE DIGA UNA BOBERÍA:
 *   - solo entran usuarios CON Telegram vinculado (los demás no son
 *     alcanzables por ese canal);
 *   - solo entran los que llevan N días SIN analizar (o nunca han analizado);
 *   - un usuario que todavía tiene PACK comprado NO recibe el consejo
 *     "te has quedado sin análisis" (fue un bug: el contador de packs no
 *     se tenía en cuenta en el camino por lotes).
 */

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    user: { findMany: vi.fn() },
    skinAnalysis: { groupBy: vi.fn() },
    analysisJob: { findMany: vi.fn() },
    usageTracking: { groupBy: vi.fn() },
    purchasePack: { groupBy: vi.fn() },
    skinDiary: { groupBy: vi.fn() },
    dailyCheckIn: { groupBy: vi.fn() },
    communityPost: { groupBy: vi.fn() },
    userChallenge: { groupBy: vi.fn() },
    payment: { groupBy: vi.fn() }
  }
}))

vi.mock("@/lib/db", () => ({ db: mockDb }))
vi.mock("@/lib/usage", () => ({ getUsageInfo: vi.fn() }))

import { getStuckUserGuides, GUIDE_STUCK_DAYS } from "@/lib/user-guide"

const NOW = new Date("2026-12-18T10:00:00.000Z")
const DAY = 24 * 60 * 60 * 1000

function daysAgo(n: number): Date {
  return new Date(NOW.getTime() - n * DAY)
}

function dbUser(overrides: Record<string, unknown> = {}) {
  return {
    id: "user_1",
    telegramId: "555",
    plan: "FREE",
    trialEndsAt: null,
    createdAt: daysAgo(30),
    updatedAt: daysAgo(2),
    analysisUsed: 0,
    ...overrides
  }
}

describe("user-guide · getStuckUserGuides (destinatarios del aviso por Telegram)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDb.user.findMany.mockResolvedValue([dbUser()])
    mockDb.skinAnalysis.groupBy.mockResolvedValue([])
    mockDb.analysisJob.findMany.mockResolvedValue([])
    mockDb.usageTracking.groupBy.mockResolvedValue([])
    mockDb.purchasePack.groupBy.mockResolvedValue([])
    mockDb.skinDiary.groupBy.mockResolvedValue([])
    mockDb.dailyCheckIn.groupBy.mockResolvedValue([])
    mockDb.communityPost.groupBy.mockResolvedValue([])
    mockDb.userChallenge.groupBy.mockResolvedValue([])
    mockDb.payment.groupBy.mockResolvedValue([])
  })

  it("solo busca usuarios CON Telegram vinculado", async () => {
    await getStuckUserGuides({ now: NOW })

    expect(mockDb.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { telegramId: { not: null } } })
    )
  })

  it("un usuario que nunca ha analizado entra con el paso 'primer análisis'", async () => {
    const result = await getStuckUserGuides({ now: NOW })

    expect(result).toHaveLength(1)
    expect(result[0].userId).toBe("user_1")
    expect(result[0].chatId).toBe("555")
    expect(result[0].steps[0].id).toBe("first_analysis")
    expect(result[0].steps[0].href).toBe("/analysis")
  })

  it("un usuario que analiza hace poco NO entra (no está atascado)", async () => {
    mockDb.skinAnalysis.groupBy.mockResolvedValue([
      { userId: "user_1", _count: { _all: 2 }, _max: { createdAt: daysAgo(1) } }
    ])

    const result = await getStuckUserGuides({ now: NOW })

    expect(result).toHaveLength(0)
  })

  it("un usuario cuyo último análisis es anterior al corte SÍ entra", async () => {
    mockDb.skinAnalysis.groupBy.mockResolvedValue([
      { userId: "user_1", _count: { _all: 4 }, _max: { createdAt: daysAgo(GUIDE_STUCK_DAYS + 2) } }
    ])

    const result = await getStuckUserGuides({ now: NOW })

    expect(result).toHaveLength(1)
  })

  it("un usuario con PACK vigente NO recibe el consejo 'comprar pack'", async () => {
    // 10 análisis de pack sin usar + cuota mensual sin tocar.
    mockDb.purchasePack.groupBy.mockResolvedValue([
      { userId: "user_1", _sum: { analyses: 10 } }
    ])
    mockDb.usageTracking.groupBy.mockResolvedValue([])

    const result = await getStuckUserGuides({ now: NOW })

    expect(result).toHaveLength(1)
    expect(result[0].steps.map((s) => s.id)).not.toContain("buy_pack")
    expect(result[0].steps[0].id).toBe("first_analysis")
  })

  it("un usuario SIN cuota (ni pack ni mensual) SÍ recibe 'comprar pack'", async () => {
    mockDb.user.findMany.mockResolvedValue([dbUser({ analysisUsed: 3 })])
    mockDb.purchasePack.groupBy.mockResolvedValue([])
    mockDb.usageTracking.groupBy.mockResolvedValue([])

    const result = await getStuckUserGuides({ now: NOW })

    expect(result).toHaveLength(1)
    expect(result[0].steps[0].id).toBe("buy_pack")
  })

  it("un job fallido reciente convierte el paso principal en 'reintentar'", async () => {
    mockDb.analysisJob.findMany.mockResolvedValue([
      {
        userId: "user_1",
        error: "ETIMEDOUT analyzing photo",
        createdAt: daysAgo(1),
        analysisId: null
      }
    ])

    const result = await getStuckUserGuides({ now: NOW })

    expect(result[0].steps[0].id).toBe("retry_failed_analysis")
    expect(result[0].steps[0].meta?.cause).toBe("timeout")
  })

  it("el estado devuelto es serializable y trae los pasos", async () => {
    const result = await getStuckUserGuides({ now: NOW })

    expect(result[0].state.plan).toBe("FREE")
    expect(result[0].state.analysisCount).toBe(0)
    expect(Array.isArray(result[0].steps)).toBe(true)
  })
})
