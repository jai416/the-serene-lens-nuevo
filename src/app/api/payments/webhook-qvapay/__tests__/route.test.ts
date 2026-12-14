import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * FASE B — Webhook QvaPay: firma antes de procesar, dedup por
 * transaction_uuid, consulta DIRECTA a QvaPay, importe validado y
 * activación con reclamo atómico. Todo mockeado: sin llamadas reales.
 */
const m = vi.hoisted(() => ({
  mockWebhookFindFirst: vi.fn(),
  mockPaymentFindUnique: vi.fn(),
  mockTransaction: vi.fn(),
  mockPaymentClaim: vi.fn(),
  mockUserUpdate: vi.fn(),
  mockSubCreate: vi.fn(),
  mockPackCreate: vi.fn(),
  mockWebhookCreate: vi.fn(),
  mockGetQvaPayTransaction: vi.fn(),
  mockIsConfigured: vi.fn(),
  mockVerifySignature: vi.fn(),
  mockCheckRateLimit: vi.fn(),
  mockCupRate: vi.fn()
}))

vi.mock("@/lib/db", () => ({
  db: {
    webhookEvent: { findFirst: m.mockWebhookFindFirst, create: m.mockWebhookCreate },
    payment: { findUnique: m.mockPaymentFindUnique },
    user: { update: m.mockUserUpdate },
    subscription: { create: m.mockSubCreate },
    purchasePack: { create: m.mockPackCreate },
    $transaction: m.mockTransaction
  }
}))
vi.mock("@/lib/qvapay", () => ({
  getQvaPayTransaction: m.mockGetQvaPayTransaction,
  isQvapayConfigured: m.mockIsConfigured,
  verifyQvaPayWebhookSignature: m.mockVerifySignature,
  QVAPAY_SIGNATURE_WINDOW_SEC: 300
}))
vi.mock("@/lib/cup-rate", () => ({ getCUPRate: m.mockCupRate }))
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: m.mockCheckRateLimit }))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}))

import { POST } from "@/app/api/payments/webhook-qvapay/route"
import { Prisma } from "@/generated/prisma/client"

function createRequest(body: unknown, headers?: Record<string, string>) {
  return new Request("http://localhost/api/payments/webhook-qvapay", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body)
  }) as any
}

const VALID_HEADERS = {
  "x-qvapay-signature": "firma-ficticia",
  "x-qvapay-timestamp": "1800000000"
}

const BODY = { transaction_uuid: "uuid-1", remote_id: "pay_1", status: "paid", amount: 7.99 }

beforeEach(() => {
  vi.clearAllMocks()
  m.mockCheckRateLimit.mockResolvedValue({ allowed: true, remaining: 29 })
  m.mockIsConfigured.mockReturnValue(true)
  m.mockVerifySignature.mockResolvedValue({ ok: true })
  m.mockWebhookFindFirst.mockResolvedValue(null)
  m.mockCupRate.mockResolvedValue(500)
  m.mockPaymentClaim.mockResolvedValue({ count: 1 })
  m.mockUserUpdate.mockResolvedValue({})
  m.mockSubCreate.mockResolvedValue({})
  m.mockPackCreate.mockResolvedValue({})
  m.mockWebhookCreate.mockResolvedValue({})
  // Transacción atómica: ejecuta el callback con un tx simulado
  m.mockTransaction.mockImplementation(async (cb: any) =>
    cb({
      payment: { updateMany: m.mockPaymentClaim },
      user: { update: m.mockUserUpdate },
      subscription: { create: m.mockSubCreate },
      purchasePack: { create: m.mockPackCreate },
      webhookEvent: { create: m.mockWebhookCreate }
    })
  )
})

describe("POST /api/payments/webhook-qvapay (FASE B)", () => {
  it("pago REAL confirmado por consulta directa → activa plan y crea webhookEvent (dedup)", async () => {
    m.mockPaymentFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM",
      amount: 7.99,
      userId: "u1"
    })
    m.mockGetQvaPayTransaction.mockResolvedValue({ uuid: "uuid-1", status: "paid", amount: 7.99 })

    const res = await POST(createRequest(BODY, VALID_HEADERS))
    const data = await res.json()

    expect(data.data?.received).toBe(true)
    // Consulta DIRECTA a QvaPay (no se confía en el payload)
    expect(m.mockGetQvaPayTransaction).toHaveBeenCalledWith("uuid-1")
    expect(m.mockPaymentClaim).toHaveBeenCalledTimes(1)
    expect(m.mockUserUpdate).toHaveBeenCalledWith({ where: { id: "u1" }, data: { plan: "PREMIUM" } })
    expect(m.mockSubCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ plan: "PREMIUM", provider: "qvapay", status: "active" })
      })
    )
    // Dedup: evento registrado con el transaction_uuid
    expect(m.mockWebhookCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ provider: "qvapay", eventType: "uuid-1" })
    })
  })

  it("P2002 al registrar el evento (reenvío) → duplicate:true y sin error 409", async () => {
    // Auditoría de seguridad S4: WebhookEvent tiene índice ÚNICO (provider,eventType).
    // Un reenvío de QvaPay ⇒ P2002 ⇒ la ruta responde 200 { duplicate: true }.
    m.mockPaymentFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM",
      amount: 7.99,
      userId: "u1"
    })
    m.mockGetQvaPayTransaction.mockResolvedValue({ uuid: "uuid-1", status: "paid", amount: 7.99 })
    m.mockWebhookCreate.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed on the fields: (`provider`,`eventType`)", {
        code: "P2002",
        clientVersion: "7"
      })
    )

    const res = await POST(createRequest(BODY, VALID_HEADERS))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.data?.received).toBe(true)
    expect(data.data?.duplicate).toBe(true)
    expect(data.error).toBeUndefined()
  })

  it("pack → crea PurchasePack con provider qvapay", async () => {
    m.mockPaymentFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "BASIC",
      amount: 1.99,
      userId: "u1"
    })
    m.mockGetQvaPayTransaction.mockResolvedValue({ uuid: "uuid-1", status: "paid", amount: 1.99 })

    const res = await POST(createRequest(BODY, VALID_HEADERS))
    const data = await res.json()

    expect(data.data?.received).toBe(true)
    expect(m.mockPackCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ packType: "BASIC", analyses: 3, provider: "qvapay", status: "completed" })
    })
    expect(m.mockSubCreate).not.toHaveBeenCalled()
  })

  it("firma inválida →401 y NO se procesa nada", async () => {
    m.mockVerifySignature.mockResolvedValue({
      ok: false,
      reason: "invalid_signature",
      detail: "Firma del webhook no válida"
    })

    const res = await POST(createRequest(BODY, VALID_HEADERS))
    const data = await res.json()

    expect(res.status).toBe(401)
    expect(data.error?.message).toBe("Firma del webhook no válida")
    expect(m.mockPaymentFindUnique).not.toHaveBeenCalled()
    expect(m.mockWebhookFindFirst).not.toHaveBeenCalled()
    expect(m.mockPaymentClaim).not.toHaveBeenCalled()
  })

  it("headers ausentes →400", async () => {
    m.mockVerifySignature.mockResolvedValue({
      ok: false,
      reason: "missing_headers",
      detail: "Faltan headers de firma: x-qvapay-signature"
    })

    const res = await POST(createRequest(BODY))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error?.message).toContain("x-qvapay-signature")
    expect(m.mockPaymentFindUnique).not.toHaveBeenCalled()
  })

  it("timestamp fuera de ventana (replay) →401", async () => {
    m.mockVerifySignature.mockResolvedValue({
      ok: false,
      reason: "stale_timestamp",
      detail: "Timestamp fuera de la ventana de ±300s (posible replay)"
    })

    const res = await POST(createRequest(BODY, VALID_HEADERS))
    expect(res.status).toBe(401)
    expect(m.mockPaymentFindUnique).not.toHaveBeenCalled()
  })

  it("QvaPay sin configurar →503 (fail-closed) y la firma ni se intenta", async () => {
    m.mockIsConfigured.mockReturnValue(false)

    const res = await POST(createRequest(BODY, VALID_HEADERS))
    const data = await res.json()

    expect(res.status).toBe(503)
    expect(data.error?.message).toContain("QvaPay no está configurado")
    expect(m.mockVerifySignature).not.toHaveBeenCalled()
    expect(m.mockPaymentFindUnique).not.toHaveBeenCalled()
  })

  it("evento duplicado (mismo transaction_uuid procesado) → duplicate sin reactivar", async () => {
    m.mockWebhookFindFirst.mockResolvedValue({ id: "e1" })

    const res = await POST(createRequest(BODY, VALID_HEADERS))
    const data = await res.json()

    expect(data.data?.duplicate).toBe(true)
    expect(m.mockPaymentFindUnique).not.toHaveBeenCalled()
    expect(m.mockGetQvaPayTransaction).not.toHaveBeenCalled()
    expect(m.mockPaymentClaim).not.toHaveBeenCalled()
  })

  it("transaction_uuid ausente →400", async () => {
    const res = await POST(createRequest({ status: "paid" }, VALID_HEADERS))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error?.message).toContain("transaction_uuid")
    expect(m.mockPaymentFindUnique).not.toHaveBeenCalled()
  })

  it("pago inexistente →400 (mismo contrato que el webhook PayPal)", async () => {
    m.mockPaymentFindUnique.mockResolvedValue(null)

    const res = await POST(createRequest(BODY, VALID_HEADERS))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error?.message).toBe("Pago no encontrado")
    expect(m.mockGetQvaPayTransaction).not.toHaveBeenCalled()
  })

  it("pago ya completado → received sin tocar nada", async () => {
    m.mockPaymentFindUnique.mockResolvedValue({
      id: "p1",
      status: "completed",
      plan: "PREMIUM",
      amount: 7.99,
      userId: "u1"
    })

    const res = await POST(createRequest(BODY, VALID_HEADERS))
    const data = await res.json()

    expect(data.data?.received).toBe(true)
    expect(m.mockGetQvaPayTransaction).not.toHaveBeenCalled()
    expect(m.mockPaymentClaim).not.toHaveBeenCalled()
  })

  it("QvaPay aún no confirma el pago (status pending) → verified:false sin activar", async () => {
    m.mockPaymentFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM",
      amount: 7.99,
      userId: "u1"
    })
    m.mockGetQvaPayTransaction.mockResolvedValue({ uuid: "uuid-1", status: "pending", amount: 7.99 })

    const res = await POST(createRequest(BODY, VALID_HEADERS))
    const data = await res.json()

    expect(data.data?.verified).toBe(false)
    expect(m.mockPaymentClaim).not.toHaveBeenCalled()
    expect(m.mockSubCreate).not.toHaveBeenCalled()
  })

  it("importe discordante → verified:false reason=amount sin activar", async () => {
    m.mockPaymentFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM",
      amount: 7.99,
      userId: "u1"
    })
    m.mockGetQvaPayTransaction.mockResolvedValue({ uuid: "uuid-1", status: "paid", amount: 4.99 })

    const res = await POST(createRequest(BODY, VALID_HEADERS))
    const data = await res.json()

    expect(data.data?.verified).toBe(false)
    expect(data.data?.reason).toBe("amount")
    expect(m.mockPaymentClaim).not.toHaveBeenCalled()
    expect(m.mockSubCreate).not.toHaveBeenCalled()
  })

  it("error consultando QvaPay → error del servidor (sin falso éxito)", async () => {
    m.mockPaymentFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM",
      amount: 7.99,
      userId: "u1"
    })
    m.mockGetQvaPayTransaction.mockRejectedValue(new Error("timeout"))

    const res = await POST(createRequest(BODY, VALID_HEADERS))
    const data = await res.json()

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(data.error?.message).toBe("No se pudo verificar el pago con QvaPay")
    expect(m.mockPaymentClaim).not.toHaveBeenCalled()
    expect(data.data).toBeUndefined()
  })

  it("dos entregas simultáneas → UNA sola activación (reclamo atómico)", async () => {
    m.mockPaymentFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM",
      amount: 7.99,
      userId: "u1"
    })
    m.mockGetQvaPayTransaction.mockResolvedValue({ uuid: "uuid-1", status: "paid", amount: 7.99 })
    // Solo la primera solicitud gana el reclamo pending→completed; la segunda
    // recibe count:0 → claimPaymentCompletion lanza AlreadyActivatedError →
    // la transacción se revierte y la ruta responde duplicate (comportamiento
    // real de la ruta, sin atajos en el mock).
    m.mockPaymentClaim.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })

    const [r1, r2] = await Promise.all([
      POST(createRequest(BODY, VALID_HEADERS)),
      POST(createRequest(BODY, VALID_HEADERS))
    ])
    const d1 = await r1.json()
    const d2 = await r2.json()

    const activated = [d1, d2].filter((d) => d?.data?.received === true && !d?.data?.duplicate)
    const lost = [d1, d2].filter((d) => d?.data?.duplicate === true)
    expect(activated).toHaveLength(1)
    expect(lost).toHaveLength(1)
    expect(m.mockSubCreate).toHaveBeenCalledTimes(1)
    expect(m.mockPaymentClaim).toHaveBeenCalledTimes(2)
  })

  // ── FASE C (auditoría) ──────────────────────────────────────────────

  it("cuerpo mayor de64KB →413 ANTES de verificar la firma (nada se procesa)", async () => {
    const bigBody = JSON.stringify({
      transaction_uuid: "uuid-1",
      status: "paid",
      pad: "x".repeat(70 * 1024)
    })

    const res = await POST(createRequest(bigBody, VALID_HEADERS))
    const data = await res.json()

    expect(res.status).toBe(413)
    expect(data.error?.message).toContain("demasiado grande")
    expect(m.mockVerifySignature).not.toHaveBeenCalled()
    expect(m.mockIsConfigured).not.toHaveBeenCalled()
    expect(m.mockPaymentFindUnique).not.toHaveBeenCalled()
  })

  it("la traza del evento se acota a4000 caracteres (payload sin persistir gigante)", async () => {
    m.mockPaymentFindUnique.mockResolvedValue({
      id: "p1",
      status: "pending",
      plan: "PREMIUM",
      amount: 7.99,
      userId: "u1"
    })
    m.mockGetQvaPayTransaction.mockResolvedValue({ uuid: "uuid-1", status: "paid", amount: 7.99 })

    const body = JSON.stringify({
      transaction_uuid: "uuid-1",
      status: "paid",
      amount: 7.99,
      nota: "y".repeat(8000) // <64KB: pasa el tope pero no debe persistirse entero
    })

    const res = await POST(createRequest(body, VALID_HEADERS))
    const data = await res.json()

    expect(data.data?.received).toBe(true)
    expect(m.mockWebhookCreate).toHaveBeenCalledTimes(1)
    const stored = m.mockWebhookCreate.mock.calls[0][0].data.payload
    expect(typeof stored).toBe("string")
    expect(stored.length).toBe(4000)
  })
})
