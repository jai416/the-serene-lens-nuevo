import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * Tests del cron `cleanup-trials` en su parte de EXPIRACIÓN de suscripciones.
 *
 * Caso crítico de la cancelación: una suscripción con `status: "cancelled"`
 * conserva el acceso hasta `currentPeriodEnd`; al llegar esa fecha debe
 * expirar igual que una `active` y degradar el plan del usuario a FREE.
 * Si el cron solo mirara `active`, el usuario conservaría el plan de pago
 * indefinidamente.
 */
const {
  mockUserUpdateMany,
  mockSubUpdateMany,
  mockSubFindMany,
  mockUserFindMany,
  mockRateLimitDeleteMany,
  mockVerifyCronSecret
} = vi.hoisted(() => ({
  mockUserUpdateMany: vi.fn(),
  mockSubUpdateMany: vi.fn(),
  mockSubFindMany: vi.fn(),
  mockUserFindMany: vi.fn(),
  mockRateLimitDeleteMany: vi.fn(),
  mockVerifyCronSecret: vi.fn()
}))

vi.mock("@/lib/cron-auth", () => ({ verifyCronSecret: mockVerifyCronSecret }))
vi.mock("@/lib/db", () => ({
  db: {
    user: { updateMany: mockUserUpdateMany, findMany: mockUserFindMany },
    subscription: { updateMany: mockSubUpdateMany, findMany: mockSubFindMany },
    rateLimit: { deleteMany: mockRateLimitDeleteMany }
  }
}))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() }
}))
vi.mock("@/lib/notifications", () => ({
  createTrialEndedNotification: vi.fn().mockResolvedValue(undefined)
}))

import { POST } from "@/app/api/cron/cleanup-trials/route"

function createRequest() {
  return new Request("http://localhost/api/cron/cleanup-trials", { method: "POST" }) as any
}

describe("cleanup-trials · expiración de suscripciones", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockVerifyCronSecret.mockReturnValue(true)
    mockUserUpdateMany.mockResolvedValue({ count: 0 })
    mockUserFindMany.mockResolvedValue([])
    mockSubUpdateMany.mockResolvedValue({ count: 0 })
    mockSubFindMany.mockResolvedValue([])
    mockRateLimitDeleteMany.mockResolvedValue({ count: 0 })
  })

  it("expira tanto las suscripciones active como las cancelled", async () => {
    await POST(createRequest())

    expect(mockSubUpdateMany).toHaveBeenCalledWith({
      where: {
        status: { in: ["active", "cancelled"] },
        currentPeriodEnd: { lt: expect.any(Date) }
      },
      data: { status: "expired" }
    })
  })

  it("degrada a FREE al usuario cuya suscripción cancelada llega a su fin", async () => {
    mockSubUpdateMany.mockResolvedValue({ count: 1 })
    mockSubFindMany.mockResolvedValue([{ id: "sub_1", userId: "user_1", plan: "PREMIUM" }])
    mockSubFindMany
      .mockResolvedValueOnce([{ id: "sub_1", userId: "user_1", plan: "PREMIUM" }])
      .mockResolvedValueOnce([]) // sin otra suscripción activa

    await POST(createRequest())

    expect(mockUserUpdateMany).toHaveBeenCalledWith({
      where: { id: { in: ["user_1"] } },
      data: { plan: "FREE", analysisLimit: 1 }
    })
  })

  it("no degrada al usuario que tiene otra suscripción activa", async () => {
    mockSubUpdateMany.mockResolvedValue({ count: 1 })
    mockSubFindMany
      .mockResolvedValueOnce([{ id: "sub_1", userId: "user_1", plan: "PREMIUM" }])
      .mockResolvedValueOnce([{ userId: "user_1" }]) // sí tiene otra activa

    await POST(createRequest())

    // La degradación por suscripción usa `where: { id: { in: [...] } }`
    // (la degradación por prueba usa `where: { trialEndsAt: ... }`).
    expect(mockUserUpdateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ id: { in: ["user_1"] } }) })
    )
  })

  it("rechaza sin secreto de cron", async () => {
    mockVerifyCronSecret.mockReturnValue(false)
    const res = await POST(createRequest())
    expect(res.status).toBe(401)
    expect(mockSubUpdateMany).not.toHaveBeenCalled()
  })
})
