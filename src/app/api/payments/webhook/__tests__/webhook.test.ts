import { describe, it, expect, vi, beforeEach } from "vitest"

const {
  mockFindUnique,
  mockFindFirst,
  mockUpdate,
  mockCreate,
  mockPayPalStatus,
  mockCapture,
  mockVerifySignature,
  mockGetCUPRate,
  mockCheckRateLimit,
  mockTransaction,
  mockWebhookFindFirst,
  mockWebhookCreate,
  mockPaymentClaim,
  mockGuideClaim
} = vi.hoisted(() => ({
  mockFindUnique: vi.fn(),
  mockFindFirst: vi.fn().mockResolvedValue(null),
  mockUpdate: vi.fn(),
  mockCreate: vi.fn(),
  mockPayPalStatus: vi.fn(),
  mockCapture: vi.fn(),
  mockVerifySignature: vi.fn(),
  mockGetCUPRate: vi.fn(),
  mockCheckRateLimit: vi.fn().mockResolvedValue({ allowed: true, remaining: 29 }),
  mockTransaction: vi.fn(async (cb: any) =>
    cb({
      payment: { update: mockUpdate, updateMany: mockPaymentClaim },
      purchasePack: { create: mockCreate },
      user: { update: mockUpdate },
      subscription: { create: mockCreate },
      webhookEvent: { create: mockWebhookCreate },
      giftPack: { update: mockUpdate },
      digitalProductPurchase: { updateMany: mockGuideClaim }
    })
  ),
  mockWebhookFindFirst: vi.fn().mockResolvedValue(null),
  mockWebhookCreate: vi.fn(),
  mockPaymentClaim: vi.fn().mockResolvedValue({ count: 1 }),
  mockGuideClaim: vi.fn().mockResolvedValue({ count: 1 })
}))

vi.mock("@/lib/db", () => ({
  db: {
    payment: {
      findUnique: mockFindUnique,
      update: mockUpdate
    },
    digitalProductPurchase: {
      findFirst: mockFindFirst,
      update: mockUpdate
    },
    purchasePack: {
      create: mockCreate
    },
    user: {
      update: mockUpdate
    },
    subscription: {
      create: mockCreate
    },
    webhookEvent: {
      findFirst: mockWebhookFindFirst,
      create: mockWebhookCreate
    },
    giftPack: {
      findUnique: vi.fn().mockResolvedValue(null)
    },
    $transaction: mockTransaction
  }
}))

vi.mock("@/lib/paypal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/paypal")>()
  return {
    ...actual, // extractWebhookSignatureHeaders se usa REAL en la ruta
    verifyPayPalOrder: mockPayPalStatus,
    capturePayPalOrder: mockCapture,
    verifyPayPalWebhookSignature: mockVerifySignature,
    createPayPalOrder: vi.fn(),
    isPaypalConfigured: vi.fn().mockReturnValue(true)
  }
})

vi.mock("@/lib/cup-rate", () => ({
  getCUPRate: mockGetCUPRate
}))

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() }
}))

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: mockCheckRateLimit
}))

import { POST } from "@/app/api/payments/webhook/route"
import { Prisma } from "@/generated/prisma/client"

function createRequest(body: any, headers?: Record<string, string>) {
  return new Request("http://localhost/api/payments/webhook", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body)
  }) as any
}

describe("Webhook Processor", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetCUPRate.mockResolvedValue(500)
    mockFindFirst.mockResolvedValue(null)
    mockWebhookFindFirst.mockResolvedValue(null)
    mockPaymentClaim.mockResolvedValue({ count: 1 })
    mockGuideClaim.mockResolvedValue({ count: 1 })
    mockCapture.mockResolvedValue({ status: "COMPLETED", id: "CAP-TEST" })
    // PHASE 2.1: por defecto la firma es válida; los tests de rechazo la
    // configuran explícitamente.
    mockVerifySignature.mockResolvedValue({ ok: true })
  })

  it("returns error when no orderId", async () => {
    const req = createRequest({})
    const res = await POST(req)
    const data = await res.json()
    expect(data.error?.code).toBe("VALIDATION_ERROR")
  })

  it("returns error when orderId is not a string", async () => {
    const req = createRequest({ id: 12345 })
    const res = await POST(req)
    const data = await res.json()
    expect(data.error?.code).toBe("VALIDATION_ERROR")
  })

  it("reads orderId from body.eventType", async () => {
    mockFindUnique.mockResolvedValue(null)
    mockFindFirst.mockResolvedValue(null)
    const req = createRequest({ eventType: "abc-123" })
    const res = await POST(req)
    const data = await res.json()
    expect(data.error?.message).toBe("Pago no encontrado")
    expect(mockFindUnique).toHaveBeenCalledWith({
      where: { paypalOrderId: "abc-123" },
      include: { user: true }
    })
  })

  it("reads orderId from body.id", async () => {
    mockFindUnique.mockResolvedValue(null)
    mockFindFirst.mockResolvedValue(null)
    const req = createRequest({ id: "xyz-789" })
    const res = await POST(req)
    const data = await res.json()
    expect(data.error?.message).toBe("Pago no encontrado")
    expect(mockFindUnique).toHaveBeenCalledWith({
      where: { paypalOrderId: "xyz-789" },
      include: { user: true }
    })
  })

  it("returns duplicate when already processed", async () => {
    mockWebhookFindFirst.mockResolvedValueOnce({ id: "e1" })
    const req = createRequest({ id: "abc-123" })
    const res = await POST(req)
    const data = await res.json()
    expect(data.data?.duplicate).toBe(true)
  })

  it("returns error when payment not found", async () => {
    mockFindUnique.mockResolvedValue(null)
    mockFindFirst.mockResolvedValue(null)
    const req = createRequest({ id: "abc-123" })
    const res = await POST(req)
    const data = await res.json()
    expect(data.error?.message).toBe("Pago no encontrado")
  })

  it("returns already completed if payment already processed", async () => {
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({ id: "p1", status: "completed", user: {} })
    const req = createRequest({ id: "abc-123" })
    const res = await POST(req)
    const data = await res.json()
    expect(data.data?.received).toBe(true)
    expect(data.data?.type).toBe("plan")
  })

  it("processes guide purchase", async () => {
    mockFindFirst.mockResolvedValue({
      id: "g1",
      status: "pending",
      userId: "u1",
      amount: 2.99,
      currency: "USD",
      digitalProduct: { fileUrl: "/guides/test.pdf" }
    })
    mockPayPalStatus.mockResolvedValue({ status: "COMPLETED", currency: "USD", amount: 2.99 })
    mockUpdate.mockResolvedValue({})

    const req = createRequest({ eventType: "guide-123" })
    const res = await POST(req)
    const data = await res.json()
    expect(data.data?.type).toBe("guide")
    expect(mockGuideClaim).toHaveBeenCalledWith({
      where: { id: "g1", status: { not: "completed" } },
      data: { status: "completed", downloadUrl: "/guides/test.pdf" }
    })
  })

  it("returns already completed guide purchase", async () => {
    mockFindFirst.mockResolvedValue({
      id: "g1",
      status: "completed",
      userId: "u1",
      digitalProduct: null
    })
    const req = createRequest({ id: "guide-123" })
    const res = await POST(req)
    const data = await res.json()
    expect(data.data?.type).toBe("guide")
  })

  it("returns error when PayPal verification fails for guide", async () => {
    mockFindFirst.mockResolvedValue({
      id: "g1",
      status: "pending",
      userId: "u1",
      digitalProduct: null
    })
    mockPayPalStatus.mockRejectedValue(new Error("Network error"))
    const req = createRequest({ id: "guide-123" })
    const res = await POST(req)
    const data = await res.json()
    expect(data.error?.message).toBe("No se pudo verificar el pago con PayPal")
  })

  it("returns unverified if PayPal status is not completed for guide", async () => {
    mockFindFirst.mockResolvedValue({
      id: "g1",
      status: "pending",
      userId: "u1",
      digitalProduct: null
    })
    mockPayPalStatus.mockResolvedValue({ status: "PENDING", amount: 2.99 })
    const req = createRequest({ id: "guide-123" })
    const res = await POST(req)
    const data = await res.json()
    expect(data.data?.verified).toBe(false)
  })

  it("returns unverified if PayPal status is not COMPLETED for plan", async () => {
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM",
      amount: 7.99,
      userId: "u1",
      user: {}
    })
    mockPayPalStatus.mockResolvedValue({ status: "PENDING", amount: 7.99 })
    const req = createRequest({ id: "abc-123" })
    const res = await POST(req)
    const data = await res.json()
    expect(data.data?.verified).toBe(false)
  })

  it("processes successful BASIC pack payment (3 analyses)", async () => {
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "BASIC",
      amount: 1.99,
      userId: "user-1",
      user: {}
    })
    mockPayPalStatus.mockResolvedValue({ status: "COMPLETED", currency: "USD", amount: 1.99 })
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    const req = createRequest({ id: "abc-123" })
    const res = await POST(req)
    const data = await res.json()
    expect(data.data?.received).toBe(true)
    expect(mockCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        packType: "BASIC",
        analyses: 3,
        status: "completed"
      })
    })
  })

  it("processes successful POPULAR pack payment (5 analyses)", async () => {
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "POPULAR",
      amount: 2.99,
      userId: "user-1",
      user: {}
    })
    mockPayPalStatus.mockResolvedValue({ status: "COMPLETED", currency: "USD", amount: 2.99 })
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    const req = createRequest({ id: "abc-123" })
    const res = await POST(req)
    const data = await res.json()
    expect(data.data?.received).toBe(true)
    expect(mockCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        packType: "POPULAR",
        analyses: 5
      })
    })
  })

  it("processes successful ADVANCED pack payment (15 analyses)", async () => {
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "ADVANCED",
      amount: 7.99,
      userId: "user-1",
      user: {}
    })
    mockPayPalStatus.mockResolvedValue({ status: "COMPLETED", currency: "USD", amount: 7.99 })
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    const req = createRequest({ id: "abc-123" })
    const res = await POST(req)
    const data = await res.json()
    expect(data.data?.received).toBe(true)
    expect(mockCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        packType: "ADVANCED",
        analyses: 15
      })
    })
  })

  it("processes successful PREMIUM subscription", async () => {
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM",
      amount: 4.99,
      userId: "user-1",
      user: {}
    })
    mockPayPalStatus.mockResolvedValue({ status: "COMPLETED", currency: "USD", amount: 4.99 })
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    const req = createRequest({ id: "abc-123" })
    const res = await POST(req)
    const data = await res.json()
    expect(data.data?.received).toBe(true)
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: "user-1" },
      data: { plan: "PREMIUM" }
    })
    expect(mockCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        plan: "PREMIUM",
        status: "active",
        provider: "paypal"
      })
    })
  })

  it("P2002 al registrar el evento (reenvío) → duplicate:true y sin error 409", async () => {
    // Auditoría de seguridad S4: WebhookEvent tiene índice ÚNICO (provider,eventType).
    // Si PayPal reenvía la misma entrega, el INSERT falla con P2002 → la ruta
    // responde 200 { duplicate: true } en vez de 409 "Ya existe un registro…".
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM",
      amount: 4.99,
      userId: "user-1",
      user: {}
    })
    mockPayPalStatus.mockResolvedValue({ status: "COMPLETED", currency: "USD", amount: 4.99 })
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})
    mockWebhookCreate.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed on the fields: (`provider`,`eventType`)", {
        code: "P2002",
        clientVersion: "7"
      })
    )

    const req = createRequest({ id: "abc-123" })
    const res = await POST(req)
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.data?.received).toBe(true)
    expect(data.data?.duplicate).toBe(true)
    expect(data.error).toBeUndefined()
  })

  it("processes successful PRO subscription", async () => {
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PRO",
      amount: 9.99,
      userId: "user-2",
      user: {}
    })
    mockPayPalStatus.mockResolvedValue({ status: "COMPLETED", currency: "USD", amount: 9.99 })
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    const req = createRequest({ id: "def-456" })
    const res = await POST(req)
    const data = await res.json()
    expect(data.data?.received).toBe(true)
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: "user-2" },
      data: { plan: "PRO" }
    })
  })

  it("processes successful PRO_PLUS subscription", async () => {
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PRO_PLUS",
      amount: 14.99,
      userId: "user-3",
      user: {}
    })
    mockPayPalStatus.mockResolvedValue({ status: "COMPLETED", currency: "USD", amount: 14.99 })
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    const req = createRequest({ id: "ghi-789" })
    const res = await POST(req)
    const data = await res.json()
    expect(data.data?.received).toBe(true)
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: "user-3" },
      data: { plan: "PRO_PLUS" }
    })
    expect(mockCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        plan: "PRO_PLUS",
        status: "active"
      })
    })
  })

  it("handles payment with no plan (skips pack/subscription)", async () => {
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: null,
      amount: 1.0,
      userId: "user-4",
      user: {}
    })
    mockPayPalStatus.mockResolvedValue({ status: "COMPLETED", currency: "USD", amount: 1.0 })
    mockUpdate.mockResolvedValue({})

    const req = createRequest({ id: "no-plan-001" })
    const res = await POST(req)
    const data = await res.json()
    expect(data.data?.received).toBe(true)
    // El reclamo del pago es ahora updateMany (idempotente); sin plan no se
    // crea pack ni suscripción.
    expect(mockPaymentClaim).toHaveBeenCalledTimes(1)
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it("returns 429 when rate limited", async () => {
    mockCheckRateLimit.mockResolvedValueOnce({ allowed: false, remaining: 0 })
    const req = createRequest({ id: "abc-123" })
    const res = await POST(req)
    expect(res.status).toBe(429)
    const data = await res.json()
    expect(data.error?.message).toBe("Demasiadas solicitudes")
  })

  it("calculates CUP amount correctly for packs", async () => {
    mockGetCUPRate.mockResolvedValue(500)
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "BASIC",
      amount: 1.99,
      userId: "user-1",
      user: {}
    })
    mockPayPalStatus.mockResolvedValue({ status: "COMPLETED", currency: "USD", amount: 1.99 })
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    const req = createRequest({ id: "abc-123" })
    await POST(req)

    expect(mockCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        amountUsd: 1.99,
        amountCup: 1.99 * 500
      })
    })
  })

  it("sets subscription period end to 30 days", async () => {
    const now = new Date()
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM",
      amount: 4.99,
      userId: "user-1",
      user: {}
    })
    mockPayPalStatus.mockResolvedValue({ status: "COMPLETED", currency: "USD", amount: 4.99 })
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    const req = createRequest({ id: "abc-123" })
    await POST(req)

    const createCall = mockCreate.mock.calls.find((c: any[]) => c[0]?.data?.currentPeriodEnd)
    expect(createCall).toBeDefined()
    const periodEnd = createCall[0].data.currentPeriodEnd
    const diffDays = Math.round((periodEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
    expect(diffDays).toBe(30)
  })

  it("sets subscription period end to 365 days for annual plans", async () => {
    const now = new Date()
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM_ANNUAL",
      amount: 79.99,
      userId: "user-1",
      user: {}
    })
    mockPayPalStatus.mockResolvedValue({ status: "COMPLETED", currency: "USD", amount: 79.99 })
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    const req = createRequest({ id: "abc-123" })
    await POST(req)

    const createCall = mockCreate.mock.calls.find((c: any[]) => c[0]?.data?.currentPeriodEnd)
    expect(createCall).toBeDefined()
    const periodEnd = createCall[0].data.currentPeriodEnd
    const diffDays = Math.round((periodEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
    expect(diffDays).toBe(365)
  })

  /* ------------------------------------------------------------------ */
  /* PHASE 2 — captura real, payload real de PayPal, idempotencia        */
  /* ------------------------------------------------------------------ */

  const realisticPayload = {
    id: "WH-7PR0CESS1NG",
    event_type: "CHECKOUT.ORDER.APPROVED",
    resource: {
      id: "ORDER-REAL-55",
      amount: { value: "7.99", currency_code: "USD" }
    }
  }

  it("PHASE2: payload real localiza la orden por resource.id y deduplica por WH-", async () => {
    mockWebhookFindFirst.mockResolvedValue(null)
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM",
      amount: 7.99,
      currency: "USD",
      userId: "user-1",
      user: {}
    })
    mockPayPalStatus
      .mockResolvedValueOnce({ status: "APPROVED", currency: "USD", amount: 7.99 })
      .mockResolvedValueOnce({ status: "COMPLETED", currency: "USD", amount: 7.99 })
    mockCapture.mockResolvedValue({ status: "COMPLETED", id: "CAP-1" })
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    const res = await POST(createRequest(realisticPayload))
    const data = await res.json()

    expect(data.data?.received).toBe(true)
    // Dedup por ID de evento WH-, no por la orden ni por event_type
    expect(mockWebhookFindFirst).toHaveBeenCalledWith({
      where: { provider: "paypal", eventType: "WH-7PR0CESS1NG", processedAt: { not: null } }
    })
    // Localiza la orden por resource.id (el WH- no es un pago)
    expect(mockFindUnique).toHaveBeenCalledWith({
      where: { paypalOrderId: "ORDER-REAL-55" },
      include: { user: true }
    })
    // APPROVED → captura → re-verificación COMPLETED → activación única
    expect(mockCapture).toHaveBeenCalledTimes(1)
    expect(mockPaymentClaim).toHaveBeenCalledTimes(1)
    expect(mockWebhookCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ provider: "paypal", eventType: "WH-7PR0CESS1NG" })
    })
    expect(mockCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ plan: "PREMIUM", status: "active" })
    })
  })

  it("PHASE2: el mismo evento WH- entregado dos veces activa una sola vez", async () => {
    mockWebhookFindFirst.mockResolvedValue(null)
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM",
      amount: 7.99,
      currency: "USD",
      userId: "user-1",
      user: {}
    })
    mockPayPalStatus.mockResolvedValueOnce({ status: "COMPLETED", currency: "USD", amount: 7.99 })
    mockUpdate.mockResolvedValue({})
    mockCreate.mockResolvedValue({})

    const first = await (await POST(createRequest(realisticPayload))).json()
    expect(first.data?.received).toBe(true)
    expect(mockPaymentClaim).toHaveBeenCalledTimes(1)
    expect(mockCreate).toHaveBeenCalledTimes(1)

    // Segunda entrega del mismo evento: deduplicado por WH-
    mockWebhookFindFirst.mockResolvedValueOnce({ id: "e-existing" })
    const second = await (await POST(createRequest(realisticPayload))).json()

    expect(second.data?.duplicate).toBe(true)
    expect(mockPaymentClaim).toHaveBeenCalledTimes(1)
    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(mockCapture).not.toHaveBeenCalled()
  })

  it("PHASE2: APPROVED sin COMPLETED confirmado nunca activa", async () => {
    mockWebhookFindFirst.mockResolvedValue(null)
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM",
      amount: 7.99,
      currency: "USD",
      userId: "user-1",
      user: {}
    })
    // PayPal sigue devolviendo APPROVED tras el intento de captura
    mockPayPalStatus.mockResolvedValue({ status: "APPROVED", currency: "USD", amount: 7.99 })
    mockCapture.mockResolvedValue({ status: "APPROVED", id: "CAP-PENDING" })

    const res = await POST(createRequest(realisticPayload))
    const data = await res.json()

    expect(data.data?.verified).toBe(false)
    expect(mockCapture).toHaveBeenCalledTimes(1)
    expect(mockPaymentClaim).not.toHaveBeenCalled()
    expect(mockUpdate).not.toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it("PHASE2: importe confirmado distinto del registro no activa", async () => {
    mockWebhookFindFirst.mockResolvedValue(null)
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM",
      amount: 7.99,
      currency: "USD",
      userId: "user-1",
      user: {}
    })
    mockPayPalStatus.mockResolvedValue({ status: "COMPLETED", currency: "USD", amount: 4.99 })

    const res = await POST(createRequest(realisticPayload))
    const data = await res.json()

    expect(data.data?.verified).toBe(false)
    expect(data.data?.reason).toBe("amount")
    expect(mockPaymentClaim).not.toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockCapture).not.toHaveBeenCalled()
  })

  it("PHASE2: moneda distinta de la del registro no activa", async () => {
    mockWebhookFindFirst.mockResolvedValue(null)
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM",
      amount: 7.99,
      currency: "USD",
      userId: "user-1",
      user: {}
    })
    mockPayPalStatus.mockResolvedValue({ status: "COMPLETED", currency: "EUR", amount: 7.99 })

    const res = await POST(createRequest(realisticPayload))
    const data = await res.json()

    expect(data.data?.verified).toBe(false)
    expect(data.data?.reason).toBe("currency")
    expect(mockPaymentClaim).not.toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it("PHASE2: error de PayPal no produce falso éxito", async () => {
    mockWebhookFindFirst.mockResolvedValue(null)
    mockFindFirst.mockResolvedValue(null)
    mockFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM",
      amount: 7.99,
      currency: "USD",
      userId: "user-1",
      user: {}
    })
    mockPayPalStatus.mockRejectedValue(new Error("network down"))

    const res = await POST(createRequest(realisticPayload))
    const data = await res.json()

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(data.error?.message).toBe("No se pudo verificar el pago con PayPal")
    expect(data.data).toBeUndefined()
    expect(mockPaymentClaim).not.toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  /* ------------------------------------------------------------------ */
  /* PHASE 2.1 A2 — verificación de firma antes de procesar              */
  /* ------------------------------------------------------------------ */

  it("A2: rechaza con 401 una firma inválida sin procesar el evento", async () => {
    mockVerifySignature.mockResolvedValue({
      ok: false,
      reason: "invalid_signature",
      detail: "Firma del webhook no válida"
    })

    const res = await POST(createRequest(realisticPayload))
    const data = await res.json()

    expect(res.status).toBe(401)
    expect(data.error?.message).toBe("Firma del webhook no válida")
    // Ni dedup, ni lookup, ni PayPal: nada se procesa con firma inválida
    expect(mockWebhookFindFirst).not.toHaveBeenCalled()
    expect(mockFindUnique).not.toHaveBeenCalled()
    expect(mockPayPalStatus).not.toHaveBeenCalled()
    expect(mockPaymentClaim).not.toHaveBeenCalled()
  })

  it("A2: falla cerrado con 503 si falta PAYPAL_WEBHOOK_ID (missing_config)", async () => {
    mockVerifySignature.mockResolvedValue({
      ok: false,
      reason: "missing_config",
      detail: "Webhook no verificable: falta PAYPAL_WEBHOOK_ID (id del webhook creado en el panel de PayPal)"
    })

    const res = await POST(createRequest(realisticPayload))
    const data = await res.json()

    expect(res.status).toBe(503)
    expect(data.error?.message).toContain("PAYPAL_WEBHOOK_ID")
    expect(mockWebhookFindFirst).not.toHaveBeenCalled()
    expect(mockFindUnique).not.toHaveBeenCalled()
  })

  it("A2: rechaza con 400 si faltan headers de transmisión", async () => {
    mockVerifySignature.mockResolvedValue({
      ok: false,
      reason: "missing_headers",
      detail: "Faltan headers de firma: paypal-transmission-sig"
    })

    const res = await POST(createRequest(realisticPayload))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error?.message).toContain("paypal-transmission-sig")
    expect(mockFindUnique).not.toHaveBeenCalled()
  })

  it("A2: devuelve 502 si el endpoint de verificación falla o expira (PayPal reintentará)", async () => {
    mockVerifySignature.mockResolvedValue({
      ok: false,
      reason: "verification_error",
      detail: "No se pudo verificar la firma con PayPal (error o timeout)"
    })

    const res = await POST(createRequest(realisticPayload))
    const data = await res.json()

    expect(res.status).toBe(502)
    expect(data.error?.message).toContain("No se pudo verificar la firma")
    expect(mockFindUnique).not.toHaveBeenCalled()
    expect(mockPaymentClaim).not.toHaveBeenCalled()
  })

  it("A2: con firma válida, evento duplicado sigue deduplicándose por WH-", async () => {
    mockWebhookFindFirst.mockResolvedValueOnce({ id: "e1" })

    const res = await POST(createRequest(realisticPayload))
    const data = await res.json()

    expect(mockVerifySignature).toHaveBeenCalledTimes(1)
    expect(data.data?.duplicate).toBe(true)
    expect(mockFindUnique).not.toHaveBeenCalled()
    expect(mockPaymentClaim).not.toHaveBeenCalled()
  })
})
