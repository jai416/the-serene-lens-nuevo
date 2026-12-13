import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/**
 * FASE B — Creación de pago por QvaPay: configuración, dedup de intención
 * pendiente, creación de la factura y fila Payment con provider qvapay.
 */
const m = vi.hoisted(() => ({
  mockSession: vi.fn(),
  mockRateLimit: vi.fn(),
  mockFindFirst: vi.fn(),
  mockCreate: vi.fn(),
  mockUpdate: vi.fn(),
  mockIsConfigured: vi.fn(),
  mockCreateInvoice: vi.fn(),
  mockCupRate: vi.fn()
}))

vi.mock("next-auth", () => ({ getServerSession: vi.fn(() => m.mockSession()) }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/csrf-middleware", () => ({ validateCsrf: vi.fn(() => true) }))
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn(async () => m.mockRateLimit()) }))
vi.mock("@/lib/db", () => ({
  db: {
    payment: { findFirst: m.mockFindFirst, create: m.mockCreate, update: m.mockUpdate }
  }
}))
vi.mock("@/lib/cup-rate", () => ({ getCUPRate: m.mockCupRate }))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}))
vi.mock("@/lib/qvapay", () => ({
  isQvapayConfigured: m.mockIsConfigured,
  createQvaPayInvoice: m.mockCreateInvoice,
  // Réplica de la clase real para que `instanceof` funcione en el route.
  QvaPayApiError: class QvaPayApiError extends Error {
    status: number
    code?: string
    retryAfter?: number
    constructor(message: string, opts: { status: number; code?: string; retryAfter?: number }) {
      super(message)
      this.name = "QvaPayApiError"
      this.status = opts.status
      this.code = opts.code
      this.retryAfter = opts.retryAfter
    }
  }
}))

import { POST } from "@/app/api/payments/create-qvapay/route"

function createRequest(body: unknown) {
  return new Request("http://localhost/api/payments/create-qvapay", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  }) as any
}

describe("POST /api/payments/create-qvapay (FASE B)", () => {
  let saved: Record<string, string | undefined>

  beforeEach(() => {
    vi.clearAllMocks()
    saved = { NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL }
    process.env.NEXT_PUBLIC_APP_URL = "https://the-serene-lens.test"
    m.mockSession.mockResolvedValue({ user: { id: "u1", role: "USER" } })
    m.mockRateLimit.mockResolvedValue({ allowed: true, remaining: 9 })
    m.mockIsConfigured.mockReturnValue(true)
    m.mockFindFirst.mockResolvedValue(null)
    m.mockCreate.mockResolvedValue({ id: "pay-1" })
    m.mockUpdate.mockResolvedValue({})
    m.mockCupRate.mockResolvedValue(500)
    m.mockCreateInvoice.mockResolvedValue({
      transactionUuid: "uuid-123",
      url: "https://www.qvapay.com/pay/uuid-123"
    })
  })

  afterEach(() => {
    if (saved.NEXT_PUBLIC_APP_URL === undefined) delete process.env.NEXT_PUBLIC_APP_URL
    else process.env.NEXT_PUBLIC_APP_URL = saved.NEXT_PUBLIC_APP_URL
  })

  it("plan PREMIUM → crea Payment provider qvapay + factura + devuelve URL de pago", async () => {
    const res = await POST(createRequest({ plan: "PREMIUM" }))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.data.url).toBe("https://www.qvapay.com/pay/uuid-123")
    expect(data.data.provider).toBe("qvapay")
    expect(data.data.id).toBe("uuid-123")

    expect(m.mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ provider: "qvapay", plan: "PREMIUM", amount: 7.99, status: "pending_creation" })
      })
    )
    expect(m.mockCreateInvoice).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 7.99,
        remoteId: "pay-1",
        webhookUrl: expect.stringContaining("/api/payments/webhook-qvapay")
      })
    )
    // Tras la factura: qvapayId = transaction_uuid y estado pending
    expect(m.mockUpdate).toHaveBeenCalledWith({
      where: { id: "pay-1" },
      data: { qvapayId: "uuid-123", status: "pending" }
    })
  })

  it("pack (BASIC) → crea la factura con el importe del pack", async () => {
    const res = await POST(createRequest({ plan: "BASIC" }))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(m.mockCreateInvoice).toHaveBeenCalledWith(expect.objectContaining({ amount: 1.99 }))
    expect(data.data.url).toContain("qvapay.com/pay/")
  })

  it("QvaPay sin configurar →503 y NO se crea ningún pago", async () => {
    m.mockIsConfigured.mockReturnValue(false)

    const res = await POST(createRequest({ plan: "PREMIUM" }))
    const data = await res.json()

    expect(res.status).toBe(503)
    expect(data.error?.message).toContain("no configurado")
    expect(m.mockCreate).not.toHaveBeenCalled()
    expect(m.mockCreateInvoice).not.toHaveBeenCalled()
  })

  it("intención pendiente existente →409 (sin crear factura)", async () => {
    m.mockFindFirst.mockResolvedValue({ id: "pay-0", status: "pending_creation" })

    const res = await POST(createRequest({ plan: "PREMIUM" }))
    const data = await res.json()

    expect(res.status).toBe(409)
    expect(data.error?.message).toContain("en proceso")
    expect(m.mockCreate).not.toHaveBeenCalled()
    expect(m.mockCreateInvoice).not.toHaveBeenCalled()
  })

  it("intención pendiente ya con URL → devuelve existing sin reabrir", async () => {
    m.mockFindFirst.mockResolvedValue({
      id: "pay-0",
      status: "pending",
      qvapayId: "uuid-previo",
      paypalOrderId: null,
      provider: "qvapay"
    })

    const res = await POST(createRequest({ plan: "PREMIUM" }))
    const data = await res.json()

    expect(data.data.existing).toBe(true)
    expect(data.data.id).toBe("uuid-previo")
    expect(m.mockCreate).not.toHaveBeenCalled()
    expect(m.mockCreateInvoice).not.toHaveBeenCalled()
  })

  it("plan inválido →400", async () => {
    const res = await POST(createRequest({ plan: "NO_EXISTE" }))
    expect(res.status).toBe(400)
    expect(m.mockCreate).not.toHaveBeenCalled()
  })

  it("plan gratuito →400", async () => {
    const res = await POST(createRequest({ plan: "FREE" }))
    expect(res.status).toBe(400)
    expect(m.mockCreateInvoice).not.toHaveBeenCalled()
  })

  it("sin sesión →401", async () => {
    m.mockSession.mockResolvedValue(null)
    const res = await POST(createRequest({ plan: "PREMIUM" }))
    expect(res.status).toBe(401)
    expect(m.mockCreate).not.toHaveBeenCalled()
  })

  it("CSRF inválido →403", async () => {
    const { validateCsrf } = await import("@/lib/csrf-middleware")
    vi.mocked(validateCsrf).mockReturnValueOnce(false)
    const res = await POST(createRequest({ plan: "PREMIUM" }))
    expect(res.status).toBe(403)
    expect(m.mockCreate).not.toHaveBeenCalled()
  })

  it("fallo de la API de QvaPay → marca el pago failed y responde error (sin falso éxito)", async () => {
    m.mockCreateInvoice.mockRejectedValue(new Error("Error al crear factura en QvaPay (500)"))

    const res = await POST(createRequest({ plan: "PREMIUM" }))
    const data = await res.json()

    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(data.success).toBe(false)
    expect(m.mockUpdate).toHaveBeenCalledWith({
      where: { id: "pay-1" },
      data: { status: "failed" }
    })
  })

  // ── FASE C (auditoría) ──────────────────────────────────────────────

  it("rate limit de QvaPay (429) →429 con retry_after, pago marcado failed y sin falso éxito", async () => {
    const { QvaPayApiError } = await import("@/lib/qvapay")
    m.mockCreateInvoice.mockRejectedValue(
      new QvaPayApiError("Error al crear factura en QvaPay (429)", {
        status: 429,
        code: "RATE_LIMITED",
        retryAfter: 20
      })
    )

    const res = await POST(createRequest({ plan: "PREMIUM" }))
    const data = await res.json()

    expect(res.status).toBe(429)
    expect(data.success).toBe(false)
    expect(data.error?.message).toContain("saturado")
    expect(data.error?.message).toContain("20s")
    expect(m.mockUpdate).toHaveBeenCalledWith({
      where: { id: "pay-1" },
      data: { status: "failed" }
    })
  })

  it("credenciales de QvaPay inválidas (401) →503 (problema de configuración, no del usuario)", async () => {
    const { QvaPayApiError } = await import("@/lib/qvapay")
    m.mockCreateInvoice.mockRejectedValue(
      new QvaPayApiError("Error al crear factura en QvaPay (401)", {
        status: 401,
        code: "APP_CREDENTIALS_INVALID"
      })
    )

    const res = await POST(createRequest({ plan: "PREMIUM" }))
    const data = await res.json()

    expect(res.status).toBe(503)
    expect(data.error?.message).toContain("no configurado")
  })

  it("webhook rechazado por QvaPay (WEBHOOK_NOT_ALLOWED) →503", async () => {
    const { QvaPayApiError } = await import("@/lib/qvapay")
    m.mockCreateInvoice.mockRejectedValue(
      new QvaPayApiError("Error al crear factura en QvaPay (400)", {
        status: 400,
        code: "WEBHOOK_NOT_ALLOWED"
      })
    )

    const res = await POST(createRequest({ plan: "PREMIUM" }))
    const data = await res.json()

    expect(res.status).toBe(503)
    expect(data.error?.message).toContain("no configurado correctamente")
  })

  it("NEXT_PUBLIC_APP_URL ausente o sin https →503 y NO se crea nada", async () => {
    delete process.env.NEXT_PUBLIC_APP_URL

    const res = await POST(createRequest({ plan: "PREMIUM" }))
    const data = await res.json()

    expect(res.status).toBe(503)
    expect(data.error?.message).toContain("https://")
    expect(m.mockCreate).not.toHaveBeenCalled()
    expect(m.mockCreateInvoice).not.toHaveBeenCalled()
  })

  it("dos creaciones simultáneas → UNA sola factura y UN solo Payment (lock de intención)", async () => {
    m.mockCreateInvoice.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 10)) // ventana de carrera ampliada
      return { transactionUuid: "uuid-concurrente", url: "https://www.qvapay.com/pay/uuid-concurrente" }
    })

    const [r1, r2] = await Promise.all([
      POST(createRequest({ plan: "PREMIUM" })),
      POST(createRequest({ plan: "PREMIUM" }))
    ])
    const d1 = await r1.json()
    const d2 = await r2.json()

    expect(m.mockCreateInvoice).toHaveBeenCalledTimes(1)
    expect(m.mockCreate).toHaveBeenCalledTimes(1)
    expect(d1.data.url).toBe(d2.data.url)
    expect(d1.data.id).toBe(d2.data.id)
  })
})
