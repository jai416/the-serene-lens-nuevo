import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * B1/B2 — Cuotas reales del plan:
 *  · FREE incluye N análisis AL MES (reinicio el día 1), no 3 por día.
 *  · Los planes ilimitados (Premium/Pro/Pro+/Esteticista) NO tienen tope.
 */

const {
  mockUserFindUnique,
  mockUserUpdate,
  mockUsageCreate,
  mockUsageCount,
  mockPackAggregate,
} = vi.hoisted(() => ({
  mockUserFindUnique: vi.fn(),
  mockUserUpdate: vi.fn(),
  mockUsageCreate: vi.fn(),
  mockUsageCount: vi.fn(),
  mockPackAggregate: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  db: {
    user: { findUnique: mockUserFindUnique, update: mockUserUpdate },
    usageTracking: { create: mockUsageCreate, count: mockUsageCount },
    purchasePack: { aggregate: mockPackAggregate },
  },
}))

import { checkAndDeductUsage } from "@/lib/usage"

function client() {
  return {
    user: { findUnique: mockUserFindUnique, update: mockUserUpdate },
    usageTracking: { create: mockUsageCreate, count: mockUsageCount },
    purchasePack: { aggregate: mockPackAggregate },
  } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  mockUserUpdate.mockResolvedValue({})
  mockUsageCreate.mockResolvedValue({})
  mockUsageCount.mockResolvedValue(0)
  mockPackAggregate.mockResolvedValue({ _sum: { analyses: null } })
})

describe("checkAndDeductUsage — cuotas del plan", () => {
  it("permite el análisis a un plan FREE con cuota disponible", async () => {
    mockUserFindUnique.mockResolvedValue({
      plan: "FREE",
      analysisLimit: 3,
      analysisUsed: 0,
      analysisResetAt: null,
    })

    const res = await checkAndDeductUsage("user-1", { jobId: "job-1" }, client())

    expect(res.allowed).toBe(true)
    expect(res.error).toBeUndefined()
  })

  it("sella analysisResetAt al día 1 del mes siguiente al consumir cuota", async () => {
    mockUserFindUnique.mockResolvedValue({
      plan: "FREE",
      analysisLimit: 3,
      analysisUsed: 0,
      analysisResetAt: null,
    })

    await checkAndDeductUsage("user-1", { jobId: "job-1" }, client())

    expect(mockUserUpdate).toHaveBeenCalledTimes(1)
    const data = mockUserUpdate.mock.calls[0][0].data
    expect(data.analysisUsed).toEqual({ increment: 1 })
    expect(data.analysisResetAt).toBeInstanceOf(Date)

    const reset = data.analysisResetAt as Date
    const now = new Date()
    expect(reset.getDate()).toBe(1)
    expect(reset.getHours()).toBe(0)
    expect(reset.getMonth()).toBe((now.getMonth() + 1) % 12)
    expect(reset.getFullYear()).toBe(
      now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear()
    )
  })

  it("bloquea a un plan FREE que ya consumió su cuota mensual", async () => {
    mockUserFindUnique.mockResolvedValue({
      plan: "FREE",
      analysisLimit: 3,
      analysisUsed: 3,
      analysisResetAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
    })

    const res = await checkAndDeductUsage("user-1", { jobId: "job-1" }, client())

    expect(res.allowed).toBe(false)
    expect(res.error).toMatch(/plan gratuito/i)
    expect(res.error).toMatch(/día 1 del próximo mes/i)
    expect(mockUsageCreate).not.toHaveBeenCalled()
  })

  it("reinicia la cuota mensual cuando analysisResetAt ya pasó", async () => {
    mockUserFindUnique.mockResolvedValue({
      plan: "FREE",
      analysisLimit: 3,
      analysisUsed: 3,
      analysisResetAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    })

    const res = await checkAndDeductUsage("user-1", { jobId: "job-1" }, client())

    expect(res.allowed).toBe(true)
    expect(mockUserUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ analysisUsed: 0, analysisResetAt: null }),
      })
    )
  })

  it("NO limita a los planes ilimitados (Premium) aunque haya muchos análisis", async () => {
    mockUserFindUnique.mockResolvedValue({
      plan: "PREMIUM",
      analysisLimit: 0,
      analysisUsed: 10,
      analysisResetAt: null,
    })

    const res = await checkAndDeductUsage("user-1", { jobId: "job-1" }, client())

    expect(res.allowed).toBe(true)
    // El límite diario se retiro: no se consulta usageTracking.count
    expect(mockUsageCount).not.toHaveBeenCalled()
    expect(mockUserUpdate).not.toHaveBeenCalled()
    expect(mockUsageCreate).toHaveBeenCalledWith({
      data: { userId: "user-1", type: "analysis", jobId: "job-1" },
    })
  })

  it("rechaza a un usuario inexistente", async () => {
    mockUserFindUnique.mockResolvedValue(null)

    const res = await checkAndDeductUsage("user-1", { jobId: "job-1" }, client())

    expect(res.allowed).toBe(false)
    expect(res.error).toBeTruthy()
  })
})
