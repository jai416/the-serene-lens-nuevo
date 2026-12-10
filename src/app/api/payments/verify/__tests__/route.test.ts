import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * PHASE 2 — Tests de /api/payments/verify.
 * Cubren: APPROVED no activa · COMPLETED activa una sola vez · usuario
 * ajeno · importe/moneda incorrectos · dos simultáneas (un capturador, una
 * activación) · errores de PayPal sin falso éxito. Sin llamadas reales:
 * @/lib/paypal está mockeado por completo.
 */
const {
  mockFindUnique,
  mockGiftFindUnique,
  mockPayPalStatus,
  mockCapture,
  mockGetServerSession,
  mockValidateCsrf,
  mockTransaction,
  mockPaymentClaim,
  mockGiftUpdate,
  mockPackCreate,
  mockUserUpdate,
  mockSubCreate,
} = vi.hoisted(() => {
  const mockPaymentClaim = vi.fn()
  const mockGiftUpdate = vi.fn()
  const mockPackCreate = vi.fn()
  const mockUserUpdate = vi.fn()
  const mockSubCreate = vi.fn()
  return {
    mockFindUnique: vi.fn(),
    mockGiftFindUnique: vi.fn(),
    mockPayPalStatus: vi.fn(),
    mockCapture: vi.fn(),
    mockGetServerSession: vi.fn(),
    mockValidateCsrf: vi.fn(),
    mockTransaction: vi.fn(async (cb: any) =>
      cb({
        payment: { updateMany: mockPaymentClaim },
        giftPack: { update: mockGiftUpdate },
        purchasePack: { create: mockPackCreate },
        user: { update: mockUserUpdate },
        subscription: { create: mockSubCreate },
      })
    ),
    mockPaymentClaim,
    mockGiftUpdate,
    mockPackCreate,
    mockUserUpdate,
    mockSubCreate,
  }
})

vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/csrf-middleware", () => ({ validateCsrf: mockValidateCsrf }))
vi.mock("@/lib/db", () => ({
  db: {
    payment: { findUnique: mockFindUnique },
    giftPack: { findUnique: mockGiftFindUnique },
    $transaction: mockTransaction,
  },
}))
vi.mock("@/lib/paypal", () => ({
  verifyPayPalOrder: mockPayPalStatus,
  capturePayPalOrder: mockCapture,
  createPayPalOrder: vi.fn(),
  isPaypalConfigured: vi.fn().mockReturnValue(true),
}))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

import { POST } from "@/app/api/payments/verify/route"

function createRequest(body: unknown) {
  return new Request("http://localhost/api/payments/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }) as any
}

const pendingPayment = {
  id: "pay-1",
  userId: "u1",
  paypalOrderId: "ORDER-1",
  plan: "PREMIUM",
  amount: 7.99,
  currency: "USD",
  status: "pending",
  user: {},
}

describe("POST /api/payments/verify (PHASE 2)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockValidateCsrf.mockReturnValue(true)
    mockGetServerSession.mockResolvedValue({ user: { id: "u1", role: "USER" } })
    mockGiftFindUnique.mockResolvedValue(null)
    mockPaymentClaim.mockResolvedValue({ count: 1 })
    mockCapture.mockResolvedValue({ status: "COMPLETED", id: "CAP-1" })
  })

  it("APPROVED no activa el plan (exige COMPLETED confirmado)", async () => {
    mockFindUnique.mockResolvedValue(pendingPayment)
    mockPayPalStatus.mockResolvedValue({ status: "APPROVED", currency: "USD", amount: 7.99 })
    mockCapture.mockResolvedValue({ status: "APPROVED", id: "CAP-PENDING" })

    const res = await POST(createRequest({ paypalOrderId: "ORDER-1" }))
    const data = await res.json()

    expect(data.data?.completed).toBe(false)
    expect(data.data?.status).toBe("APPROVED")
    expect(mockCapture).toHaveBeenCalledTimes(1)
    expect(mockPaymentClaim).not.toHaveBeenCalled()
    expect(mockUserUpdate).not.toHaveBeenCalled()
    expect(mockSubCreate).not.toHaveBeenCalled()
    expect(mockPackCreate).not.toHaveBeenCalled()
  })

  it("fallo de captura con APPROVED no activa (falla cerrada)", async () => {
    mockFindUnique.mockResolvedValue(pendingPayment)
    mockPayPalStatus.mockResolvedValue({ status: "APPROVED", currency: "USD", amount: 7.99 })
    mockCapture.mockRejectedValue(new Error("capture failed"))

    const res = await POST(createRequest({ paypalOrderId: "ORDER-1" }))
    const data = await res.json()

    expect(data.data?.completed).toBe(false)
    expect(mockPaymentClaim).not.toHaveBeenCalled()
    expect(mockSubCreate).not.toHaveBeenCalled()
  })

  it("COMPLETED activa el plan exactamente una vez", async () => {
    mockFindUnique.mockResolvedValue(pendingPayment)
    mockPayPalStatus.mockResolvedValue({ status: "COMPLETED", currency: "USD", amount: 7.99 })

    const first = await (await POST(createRequest({ paypalOrderId: "ORDER-1" }))).json()
    expect(first.data?.completed).toBe(true)
    expect(mockUserUpdate).toHaveBeenCalledWith({ where: { id: "u1" }, data: { plan: "PREMIUM" } })
    expect(mockSubCreate).toHaveBeenCalledTimes(1)

    // Segunda llamada: el pago ya está completed → ni se consulta PayPal
    mockFindUnique.mockResolvedValue({ ...pendingPayment, status: "completed" })
    const second = await (await POST(createRequest({ paypalOrderId: "ORDER-1" }))).json()

    expect(second.data?.alreadyCompleted).toBe(true)
    expect(mockPayPalStatus).toHaveBeenCalledTimes(1)
    expect(mockPaymentClaim).toHaveBeenCalledTimes(1)
    expect(mockSubCreate).toHaveBeenCalledTimes(1)
  })

  it("un usuario ajeno no puede verificar la orden", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "intruder", role: "USER" } })
    mockFindUnique.mockResolvedValue(pendingPayment)

    const res = await POST(createRequest({ paypalOrderId: "ORDER-1" }))
    const data = await res.json()

    expect(res.status).toBe(403)
    expect(data.error?.message).toBe("No autorizado")
    expect(mockPayPalStatus).not.toHaveBeenCalled()
    expect(mockPaymentClaim).not.toHaveBeenCalled()
  })

  it("importe confirmado distinto del registro no activa", async () => {
    mockFindUnique.mockResolvedValue(pendingPayment)
    mockPayPalStatus.mockResolvedValue({ status: "COMPLETED", currency: "USD", amount: 4.99 })

    const res = await POST(createRequest({ paypalOrderId: "ORDER-1" }))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error?.message).toContain("no coincide")
    expect(mockPaymentClaim).not.toHaveBeenCalled()
    expect(mockSubCreate).not.toHaveBeenCalled()
  })

  it("moneda distinta de la del registro no activa", async () => {
    mockFindUnique.mockResolvedValue(pendingPayment)
    mockPayPalStatus.mockResolvedValue({ status: "COMPLETED", currency: "EUR", amount: 7.99 })

    const res = await POST(createRequest({ paypalOrderId: "ORDER-1" }))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error?.message).toContain("no coincide")
    expect(mockPaymentClaim).not.toHaveBeenCalled()
    expect(mockSubCreate).not.toHaveBeenCalled()
  })

  it("dos solicitudes simultáneas capturan y activan una sola vez", async () => {
    mockFindUnique.mockResolvedValue(pendingPayment)
    mockPayPalStatus
      .mockResolvedValueOnce({ status: "APPROVED", currency: "USD", amount: 7.99 })
      .mockResolvedValueOnce({ status: "COMPLETED", currency: "USD", amount: 7.99 })
    mockCapture.mockResolvedValue({ status: "COMPLETED", id: "CAP-1" })
    // Solo la primera solicitud gana el reclamo atómico en BD
    mockPaymentClaim.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })

    const [r1, r2] = await Promise.all([
      POST(createRequest({ paypalOrderId: "ORDER-1" })),
      POST(createRequest({ paypalOrderId: "ORDER-1" })),
    ])
    const d1 = await r1.json()
    const d2 = await r2.json()

    const completed = [d1, d2].filter((d) => d?.data?.completed === true)
    const already = [d1, d2].filter((d) => d?.data?.alreadyCompleted === true)
    expect(completed).toHaveLength(1)
    expect(already).toHaveLength(1)

    // Un solo capturador (confirmación compartida) y una sola activación
    expect(mockCapture).toHaveBeenCalledTimes(1)
    expect(mockPayPalStatus).toHaveBeenCalledTimes(2) // verificación + re-verificación
    expect(mockSubCreate).toHaveBeenCalledTimes(1)
    expect(mockUserUpdate).toHaveBeenCalledTimes(1)
    expect(mockPaymentClaim).toHaveBeenCalledTimes(2) // ambas reclamaron; una perdió
  })

  it("error de PayPal no produce falso éxito", async () => {
    mockFindUnique.mockResolvedValue(pendingPayment)
    mockPayPalStatus.mockRejectedValue(new Error("boom"))

    const res = await POST(createRequest({ paypalOrderId: "ORDER-1" }))
    const data = await res.json()

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(data.success).toBe(false)
    expect(data.data?.completed).toBeUndefined()
    expect(data.error?.message).toBe("No se pudo verificar el estado del pago")
    expect(mockPaymentClaim).not.toHaveBeenCalled()
    expect(mockSubCreate).not.toHaveBeenCalled()
  })
})
