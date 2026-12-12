import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * FASE B — Verificación del pago QvaPay desde la página de éxito:
 * ownership, consulta directa, importe y activación con reclamo atómico.
 */
const m = vi.hoisted(() => ({
  mockSession: vi.fn(),
  mockValidateCsrf: vi.fn(),
  mockFindUnique: vi.fn(),
  mockTransaction: vi.fn(),
  mockPaymentClaim: vi.fn(),
  mockUserUpdate: vi.fn(),
  mockSubCreate: vi.fn(),
  mockPackCreate: vi.fn(),
  mockGetQvaPayTransaction: vi.fn(),
  mockRateLimit: vi.fn(),
}))

vi.mock("next-auth", () => ({ getServerSession: vi.fn(() => m.mockSession()) }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/csrf-middleware", () => ({ validateCsrf: m.mockValidateCsrf }))
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: m.mockRateLimit }))
vi.mock("@/lib/db", () => ({
  db: {
    payment: { findUnique: m.mockFindUnique },
    $transaction: m.mockTransaction,
  },
}))
vi.mock("@/lib/qvapay", () => ({ getQvaPayTransaction: m.mockGetQvaPayTransaction }))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import { POST } from "@/app/api/payments/verify-qvapay/route"

function createRequest(body: unknown) {
  return new Request("http://localhost/api/payments/verify-qvapay", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }) as any
}

const pendingPayment = {
  id: "pay-1",
  userId: "u1",
  qvapayId: "uuid-1",
  plan: "PREMIUM",
  amount: 7.99,
  currency: "USD",
  status: "pending",
  user: {},
}

describe("POST /api/payments/verify-qvapay (FASE B)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.mockValidateCsrf.mockReturnValue(true)
    m.mockSession.mockResolvedValue({ user: { id: "u1", role: "USER" } })
    m.mockRateLimit.mockResolvedValue({ allowed: true, remaining: 9 })
    m.mockPaymentClaim.mockResolvedValue({ count: 1 })
    m.mockUserUpdate.mockResolvedValue({})
    m.mockSubCreate.mockResolvedValue({})
    m.mockPackCreate.mockResolvedValue({})
    m.mockTransaction.mockImplementation(async (cb: any) =>
      cb({
        payment: { updateMany: m.mockPaymentClaim },
        user: { update: m.mockUserUpdate },
        subscription: { create: m.mockSubCreate },
        purchasePack: { create: m.mockPackCreate },
      })
    )
  })

  it("pago paid + importe correcto → completed y activa (provider qvapay)", async () => {
    m.mockFindUnique.mockResolvedValue(pendingPayment)
    m.mockGetQvaPayTransaction.mockResolvedValue({ uuid: "uuid-1", status: "paid", amount: 7.99 })

    const res = await POST(createRequest({ qvapayTransactionId: "uuid-1" }))
    const data = await res.json()

    expect(data.data?.completed).toBe(true)
    expect(m.mockGetQvaPayTransaction).toHaveBeenCalledWith("uuid-1")
    expect(m.mockPaymentClaim).toHaveBeenCalledTimes(1)
    expect(m.mockUserUpdate).toHaveBeenCalledWith({ where: { id: "u1" }, data: { plan: "PREMIUM" } })
    expect(m.mockSubCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ provider: "qvapay", plan: "PREMIUM" }) })
    )
  })

  it("usuario ajeno →403 y NO se consulta QvaPay", async () => {
    m.mockSession.mockResolvedValue({ user: { id: "intruder", role: "USER" } })
    m.mockFindUnique.mockResolvedValue(pendingPayment)

    const res = await POST(createRequest({ qvapayTransactionId: "uuid-1" }))
    const data = await res.json()

    expect(res.status).toBe(403)
    expect(data.error?.message).toBe("No autorizado")
    expect(m.mockGetQvaPayTransaction).not.toHaveBeenCalled()
    expect(m.mockPaymentClaim).not.toHaveBeenCalled()
  })

  it("pago ya completado → alreadyCompleted sin consultar QvaPay", async () => {
    m.mockFindUnique.mockResolvedValue({ ...pendingPayment, status: "completed" })

    const res = await POST(createRequest({ qvapayTransactionId: "uuid-1" }))
    const data = await res.json()

    expect(data.data?.alreadyCompleted).toBe(true)
    expect(m.mockGetQvaPayTransaction).not.toHaveBeenCalled()
    expect(m.mockPaymentClaim).not.toHaveBeenCalled()
  })

  it("pago inexistente →404", async () => {
    m.mockFindUnique.mockResolvedValue(null)

    const res = await POST(createRequest({ qvapayTransactionId: "uuid-1" }))
    const data = await res.json()

    expect(res.status).toBe(404)
    expect(data.error?.message).toBe("Pago no encontrado")
    expect(m.mockGetQvaPayTransaction).not.toHaveBeenCalled()
  })

  it("transacción aún no pagada → completed:false con status", async () => {
    m.mockFindUnique.mockResolvedValue(pendingPayment)
    m.mockGetQvaPayTransaction.mockResolvedValue({ uuid: "uuid-1", status: "pending", amount: 7.99 })

    const res = await POST(createRequest({ qvapayTransactionId: "uuid-1" }))
    const data = await res.json()

    expect(data.data?.completed).toBe(false)
    expect(data.data?.status).toBe("pending")
    expect(m.mockPaymentClaim).not.toHaveBeenCalled()
  })

  it("importe discordante →400 sin activar", async () => {
    m.mockFindUnique.mockResolvedValue(pendingPayment)
    m.mockGetQvaPayTransaction.mockResolvedValue({ uuid: "uuid-1", status: "paid", amount: 4.99 })

    const res = await POST(createRequest({ qvapayTransactionId: "uuid-1" }))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error?.message).toContain("no coincide")
    expect(m.mockPaymentClaim).not.toHaveBeenCalled()
    expect(m.mockSubCreate).not.toHaveBeenCalled()
  })

  it("error de la API de QvaPay → error del servidor (sin falso éxito)", async () => {
    m.mockFindUnique.mockResolvedValue(pendingPayment)
    m.mockGetQvaPayTransaction.mockRejectedValue(new Error("network"))

    const res = await POST(createRequest({ qvapayTransactionId: "uuid-1" }))
    const data = await res.json()

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(data.error?.message).toBe("No se pudo verificar el estado del pago")
    expect(data.data).toBeUndefined()
    expect(m.mockPaymentClaim).not.toHaveBeenCalled()
  })

  it("el webhook ya activó este pago → alreadyCompleted (reclamo perdido)", async () => {
    m.mockFindUnique.mockResolvedValue(pendingPayment)
    m.mockGetQvaPayTransaction.mockResolvedValue({ uuid: "uuid-1", status: "paid", amount: 7.99 })
    m.mockPaymentClaim.mockResolvedValue({ count: 0 })

    const res = await POST(createRequest({ qvapayTransactionId: "uuid-1" }))
    const data = await res.json()

    expect(data.data?.alreadyCompleted).toBe(true)
    expect(m.mockSubCreate).not.toHaveBeenCalled()
    expect(m.mockUserUpdate).not.toHaveBeenCalled()
  })

  it("qid ausente →400", async () => {
    const res = await POST(createRequest({}))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error?.message).toContain("qvapayTransactionId")
  })

  // ── FASE C (auditoría) ──────────────────────────────────────────────

  it("rate-limit por usuario+IP agotado →429 sin consultar a QvaPay", async () => {
    m.mockRateLimit.mockResolvedValue({ allowed: false, remaining: 0 })
    m.mockFindUnique.mockResolvedValue(pendingPayment)

    const res = await POST(createRequest({ qvapayTransactionId: "uuid-1" }))
    const data = await res.json()

    expect(res.status).toBe(429)
    expect(data.error?.message).toContain("Demasiadas solicitudes")
    expect(m.mockGetQvaPayTransaction).not.toHaveBeenCalled()
    expect(m.mockPaymentClaim).not.toHaveBeenCalled()
  })
})
