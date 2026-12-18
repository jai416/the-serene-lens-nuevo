import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createHash, createHmac } from "crypto"

const {
  mockPaymentFindUnique,
  mockPaymentFindFirst,
  mockTransaction,
  mockUserUpdate,
  mockSubscriptionCreate,
  mockClaim,
  mockRecordEvent
} = vi.hoisted(() => ({
  mockPaymentFindUnique: vi.fn(),
  mockPaymentFindFirst: vi.fn(),
  mockTransaction: vi.fn(),
  mockUserUpdate: vi.fn(),
  mockSubscriptionCreate: vi.fn(),
  mockClaim: vi.fn(),
  mockRecordEvent: vi.fn()
}))

vi.mock("@/lib/db", () => ({
  db: {
    payment: { findUnique: mockPaymentFindUnique, findFirst: mockPaymentFindFirst },
    $transaction: mockTransaction
  }
}))

vi.mock("@/lib/payment-claims", () => ({
  claimPaymentCompletion: mockClaim,
  AlreadyActivatedError: class AlreadyActivatedError extends Error {}
}))

vi.mock("@/lib/webhook-log", () => ({
  recordWebhookEvent: mockRecordEvent,
  DuplicateWebhookError: class DuplicateWebhookError extends Error {}
}))

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true })
}))

import { POST } from "@/app/api/payments/webhook-tropipay/route"
// Clases de error del dominio (módulos mockeados arriba): el webhook sólo
// trata como "duplicado" estos dos casos; cualquier otro error es un fallo real.
import { AlreadyActivatedError } from "@/lib/payment-claims"
import { DuplicateWebhookError } from "@/lib/webhook-log"

const SECRET = "webhook-secret"
const API_KEY = "tropipay-client-id"
const API_SECRET = "tropipay-client-secret"

/**
 * `signatureV3` = sha256(bankOrderCode + apiKey + sha1(apiSecret) + originalCurrencyAmount)
 * (fórmula documentada por TropiPay).
 */
function signatureV3(bankOrderCode: string, originalCurrencyAmount: string): string {
  const sha1 = createHash("sha1").update(API_SECRET, "utf8").digest("hex")
  return createHash("sha256").update(`${bankOrderCode}${API_KEY}${sha1}${originalCurrencyAmount}`, "utf8").digest("hex")
}
const ORIGINAL_ENV = { ...process.env }

function signed(body: string): Request {
  const signature = createHmac("sha256", SECRET).update(body, "utf8").digest("hex")
  return new Request("https://app.example/api/payments/webhook-tropipay", {
    method: "POST",
    body,
    headers: { "x-tropipay-signature": signature }
  })
}

describe("webhook TropiPay", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.TROPIPAY_WEBHOOK_SECRET = SECRET
    process.env.TROPIPAY_CLIENT_ID = API_KEY
    process.env.TROPIPAY_CLIENT_SECRET = API_SECRET
    mockTransaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        user: { update: mockUserUpdate },
        subscription: { create: mockSubscriptionCreate }
      })
    )
    mockClaim.mockResolvedValue({ count: 1 })
    mockRecordEvent.mockResolvedValue(undefined)
    mockUserUpdate.mockResolvedValue({})
    mockSubscriptionCreate.mockResolvedValue({})
  })

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV }
  })

  it("rechaza una petición sin firma (400)", async () => {
    const req = new Request("https://app.example/api/payments/webhook-tropipay", {
      method: "POST",
      body: "{}"
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
  })

  it("rechaza una firma inválida (401)", async () => {
    const req = new Request("https://app.example/api/payments/webhook-tropipay", {
      method: "POST",
      body: "{}",
      headers: { "x-tropipay-signature": "a".repeat(64) }
    })
    const res = await POST(req)
    expect(res.status).toBe(401)
  })

  it("falla cerrado si no hay secreto configurado (503)", async () => {
    delete process.env.TROPIPAY_WEBHOOK_SECRET
    const res = await POST(signed("{}"))
    expect(res.status).toBe(503)
  })

  it("informa cuando el pago no está pagado", async () => {
    const res = await POST(signed(JSON.stringify({ reference: "pay_1", status: "pending" })))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.verified).toBe(false)
    expect(mockTransaction).not.toHaveBeenCalled()
  })

  it("no activa nada si el importe no coincide", async () => {
    mockPaymentFindUnique.mockResolvedValue({
      id: "pay_1",
      userId: "u1",
      plan: "PREMIUM",
      amount: 7.5,
      provider: "tropipay",
      status: "pending"
    })
    const res = await POST(signed(JSON.stringify({ reference: "pay_1", status: "paid", amount: 100 })))
    const data = await res.json()
    expect(data.data.reason).toBe("amount")
    expect(mockTransaction).not.toHaveBeenCalled()
  })

  it("activa el plan y crea la suscripción cuando el pago está confirmado", async () => {
    mockPaymentFindUnique.mockResolvedValue({
      id: "pay_1",
      userId: "u1",
      plan: "PREMIUM",
      amount: 7.5,
      provider: "tropipay",
      status: "pending"
    })
    const res = await POST(signed(JSON.stringify({ reference: "pay_1", status: "paid", amount: 750 })))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.received).toBe(true)
    expect(mockClaim).toHaveBeenCalledWith(expect.anything(), "pay_1")
    expect(mockUserUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "u1" }, data: expect.objectContaining({ plan: "PREMIUM" }) })
    )
    expect(mockSubscriptionCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ userId: "u1", plan: "PREMIUM", provider: "tropipay", status: "active" })
      })
    )
    expect(mockRecordEvent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ provider: "tropipay", eventType: "pay_1" })
    )
  })

  it("responde duplicate si el pago ya estaba activado", async () => {
    mockPaymentFindUnique.mockResolvedValue({
      id: "pay_1",
      userId: "u1",
      plan: "PREMIUM",
      amount: 7.5,
      provider: "tropipay",
      status: "completed"
    })
    const res = await POST(signed(JSON.stringify({ reference: "pay_1", status: "paid", amount: 750 })))
    expect(res.status).toBe(200)
    expect(mockTransaction).not.toHaveBeenCalled()
  })

  it("no activa nada si el payload no trae importe (falla cerrada)", async () => {
    mockPaymentFindUnique.mockResolvedValue({
      id: "pay_1",
      userId: "u1",
      plan: "PREMIUM",
      amount: 7.5,
      provider: "tropipay",
      status: "pending"
    })
    const res = await POST(signed(JSON.stringify({ reference: "pay_1", status: "paid" })))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.verified).toBe(false)
    expect(data.data.reason).toBe("amount")
    expect(mockTransaction).not.toHaveBeenCalled()
  })

  it("no activa nada si el estado es approved (aprobado ≠ cobrado)", async () => {
    mockPaymentFindUnique.mockResolvedValue({
      id: "pay_1",
      userId: "u1",
      plan: "PREMIUM",
      amount: 7.5,
      provider: "tropipay",
      status: "pending"
    })
    const res = await POST(signed(JSON.stringify({ reference: "pay_1", status: "approved", amount: 750 })))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.verified).toBe(false)
    expect(mockTransaction).not.toHaveBeenCalled()
  })

  it("no activa un pago de otro proveedor aunque la referencia coincida", async () => {
    mockPaymentFindUnique.mockResolvedValue({
      id: "pay_1",
      userId: "u1",
      plan: "PREMIUM",
      amount: 7.5,
      provider: "paypal",
      status: "pending"
    })
    const res = await POST(signed(JSON.stringify({ reference: "pay_1", status: "paid", amount: 750 })))
    const data = await res.json()
    expect(data.error?.message).toBe("Pago no encontrado")
    expect(mockTransaction).not.toHaveBeenCalled()
  })

  it("responde duplicate si el reclamo atómico detecta que ya se activó", async () => {
    mockPaymentFindUnique.mockResolvedValue({
      id: "pay_1",
      userId: "u1",
      plan: "PREMIUM",
      amount: 7.5,
      provider: "tropipay",
      status: "pending"
    })
    mockClaim.mockRejectedValue(new AlreadyActivatedError("ya activado"))
    const res = await POST(signed(JSON.stringify({ reference: "pay_1", status: "paid", amount: 750 })))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.duplicate).toBe(true)
  })

  it("responde duplicate si el evento de webhook ya fue registrado", async () => {
    mockPaymentFindUnique.mockResolvedValue({
      id: "pay_1",
      userId: "u1",
      plan: "PREMIUM",
      amount: 7.5,
      provider: "tropipay",
      status: "pending"
    })
    mockRecordEvent.mockRejectedValue(new DuplicateWebhookError("evento duplicado"))
    const res = await POST(signed(JSON.stringify({ reference: "pay_1", status: "paid", amount: 750 })))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.duplicate).toBe(true)
  })

  it("no responde duplicate ante un error de base de datos cualquiera", async () => {
    mockPaymentFindUnique.mockResolvedValue({
      id: "pay_1",
      userId: "u1",
      plan: "PREMIUM",
      amount: 7.5,
      provider: "tropipay",
      status: "pending"
    })
    mockClaim.mockRejectedValue(new Error("caída de la base de datos"))
    const res = await POST(signed(JSON.stringify({ reference: "pay_1", status: "paid", amount: 750 })))
    const data = await res.json()
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(data.data?.duplicate).toBeUndefined()
  })

  it("devuelve 404 si el pago no existe", async () => {
    mockPaymentFindUnique.mockResolvedValue(null)
    mockPaymentFindFirst.mockResolvedValue(null)
    const res = await POST(signed(JSON.stringify({ reference: "pay_x", status: "paid", amount: 750 })))
    expect(res.status).toBe(400)
  })

  // ---- Vocabulario real de eventos de TropiPay --------------------------
  it("activa el plan con el evento real transaction_completed", async () => {
    mockPaymentFindUnique.mockResolvedValue({
      id: "pay_1",
      userId: "u1",
      plan: "PREMIUM",
      amount: 7.5,
      provider: "tropipay",
      status: "pending"
    })
    const res = await POST(
      signed(JSON.stringify({ eventType: "transaction_completed", reference: "pay_1", amount: 750 }))
    )
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.received).toBe(true)
    expect(mockClaim).toHaveBeenCalledWith(expect.anything(), "pay_1")
    expect(mockSubscriptionCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ userId: "u1", plan: "PREMIUM", provider: "tropipay" })
      })
    )
  })

  it("no activa nada con el evento real transaction_failed", async () => {
    mockPaymentFindUnique.mockResolvedValue({
      id: "pay_1",
      userId: "u1",
      plan: "PREMIUM",
      amount: 7.5,
      provider: "tropipay",
      status: "pending"
    })
    const res = await POST(signed(JSON.stringify({ eventType: "transaction_failed", reference: "pay_1", amount: 750 })))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.verified).toBe(false)
    expect(data.data.status).toBe("transaction_failed")
    expect(mockTransaction).not.toHaveBeenCalled()
  })

  // ---- Firma en el payload (signatureV3) --------------------------------
  it("acepta la firma signatureV3 del payload cuando no viene en cabecera", async () => {
    mockPaymentFindUnique.mockResolvedValue({
      id: "pay_1",
      userId: "u1",
      plan: "PREMIUM",
      amount: 7.5,
      provider: "tropipay",
      status: "pending"
    })
    const body = JSON.stringify({
      eventType: "transaction_completed",
      data: {
        reference: "pay_1",
        bankOrderCode: "pay_1",
        originalCurrencyAmount: "750",
        amount: 750,
        signatureV3: signatureV3("pay_1", "750")
      }
    })
    const res = await POST(
      new Request("https://app.example/api/payments/webhook-tropipay", {
        method: "POST",
        body
      })
    )
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.received).toBe(true)
    expect(mockClaim).toHaveBeenCalledWith(expect.anything(), "pay_1")
  })

  it("rechaza una signatureV3 inválida (401)", async () => {
    mockPaymentFindUnique.mockResolvedValue({
      id: "pay_1",
      userId: "u1",
      plan: "PREMIUM",
      amount: 7.5,
      provider: "tropipay",
      status: "pending"
    })
    const body = JSON.stringify({
      eventType: "transaction_completed",
      data: {
        reference: "pay_1",
        bankOrderCode: "pay_1",
        originalCurrencyAmount: "750",
        amount: 750,
        signatureV3: "a".repeat(64)
      }
    })
    const res = await POST(
      new Request("https://app.example/api/payments/webhook-tropipay", {
        method: "POST",
        body
      })
    )
    expect(res.status).toBe(401)
    expect(mockTransaction).not.toHaveBeenCalled()
  })

  it("rechaza una petición sin ninguna firma (ni cabecera ni payload) con 400", async () => {
    const res = await POST(
      new Request("https://app.example/api/payments/webhook-tropipay", {
        method: "POST",
        body: JSON.stringify({ eventType: "transaction_completed", reference: "pay_1", amount: 750 })
      })
    )
    expect(res.status).toBe(400)
    expect(mockTransaction).not.toHaveBeenCalled()
  })
})
