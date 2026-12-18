import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/**
 * TropiPay (tarjeta) — creación del paylink:
 * configuración, precio en EUR, reutilización del pago pendiente, fallo cerrado
 * del proveedor y controles (CSRF, sesión, rate-limit, appUrl https).
 */
const m = vi.hoisted(() => ({
  mockSession: vi.fn(),
  mockRateLimit: vi.fn(),
  mockFindFirst: vi.fn(),
  mockCreate: vi.fn(),
  mockUpdate: vi.fn(),
  mockIsConfigured: vi.fn(),
  mockCreateLink: vi.fn()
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
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}))
vi.mock("@/lib/tropipay", () => ({
  isTropipayConfigured: m.mockIsConfigured,
  createTropipayPaymentLink: m.mockCreateLink
}))

import { POST } from "@/app/api/payments/tropipay/create/route"
import type { NextRequest } from "next/server"

function createRequest(body: unknown) {
  return new Request("http://localhost/api/payments/tropipay/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  }) as unknown as NextRequest
}

describe("POST /api/payments/tropipay/create", () => {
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
    m.mockCreateLink.mockResolvedValue({
      shortUrl: "https://tropipay.com/p/abc123",
      qrImage: "https://tropipay.com/qr/abc123.png",
      id: "card-abc123"
    })
  })

  afterEach(() => {
    if (saved.NEXT_PUBLIC_APP_URL === undefined) delete process.env.NEXT_PUBLIC_APP_URL
    else process.env.NEXT_PUBLIC_APP_URL = saved.NEXT_PUBLIC_APP_URL
  })

  it("plan PREMIUM → crea Payment en EUR + paylink + devuelve URL y referencia", async () => {
    const res = await POST(createRequest({ plan: "PREMIUM" }))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.data.url).toBe("https://tropipay.com/p/abc123")
    expect(data.data.reference).toBe("pay-1")
    expect(data.data.currency).toBe("EUR")
    expect(data.data.amount).toBe(7.35)

    // El pago se guarda en EUR (lo que se cobra) y conserva el precio USD.
    expect(m.mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          provider: "tropipay",
          plan: "PREMIUM",
          amount: 7.35,
          amountUsd: 7.99,
          currency: "EUR",
          status: "pending"
        })
      })
    )

    // El importe viaja en céntimos y las URLs apuntan a la app y al webhook.
    expect(m.mockCreateLink).toHaveBeenCalledWith(
      expect.objectContaining({
        reference: "pay-1",
        amountCents: 735,
        currency: "EUR",
        urlSuccess: expect.stringContaining("/pricing/success?provider=tropipay&token=pay-1"),
        urlFailed: expect.stringContaining("/pricing?provider=tropipay"),
        urlNotification: expect.stringContaining("/api/payments/webhook-tropipay")
      })
    )

    // El id de la payment card se guarda en remoteId.
    expect(m.mockUpdate).toHaveBeenCalledWith({
      where: { id: "pay-1" },
      data: { remoteId: "card-abc123" }
    })
  })

  it("TropiPay sin configurar →503 y NO se crea ningún pago", async () => {
    m.mockIsConfigured.mockReturnValue(false)

    const res = await POST(createRequest({ plan: "PREMIUM" }))
    const data = await res.json()

    expect(res.status).toBe(503)
    expect(data.error?.message).toContain("no está disponible")
    expect(m.mockCreate).not.toHaveBeenCalled()
    expect(m.mockCreateLink).not.toHaveBeenCalled()
  })

  it("NEXT_PUBLIC_APP_URL sin https →503 y NO se crea nada", async () => {
    process.env.NEXT_PUBLIC_APP_URL = "http://the-serene-lens.test"

    const res = await POST(createRequest({ plan: "PREMIUM" }))
    const data = await res.json()

    expect(res.status).toBe(503)
    expect(data.error?.message).toContain("https://")
    expect(m.mockCreate).not.toHaveBeenCalled()
    expect(m.mockCreateLink).not.toHaveBeenCalled()
  })

  it("plan inexistente →400 (no se puede comprar con tarjeta)", async () => {
    const res = await POST(createRequest({ plan: "NO_EXISTE" }))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error?.message).toContain("no se puede comprar con tarjeta")
    expect(m.mockCreate).not.toHaveBeenCalled()
  })

  it("plan gratuito →400", async () => {
    const res = await POST(createRequest({ plan: "FREE" }))
    expect(res.status).toBe(400)
    expect(m.mockCreateLink).not.toHaveBeenCalled()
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

  it("rate limit excedido →429", async () => {
    m.mockRateLimit.mockResolvedValue({ allowed: false, remaining: 0 })

    const res = await POST(createRequest({ plan: "PREMIUM" }))
    expect(res.status).toBe(429)
    expect(m.mockCreate).not.toHaveBeenCalled()
  })

  it("cuerpo inválido (sin plan) →400", async () => {
    const res = await POST(createRequest({}))
    expect(res.status).toBe(400)
    expect(m.mockCreate).not.toHaveBeenCalled()
  })

  it("pago pendiente existente → lo reutiliza (no crea un segundo Payment)", async () => {
    m.mockFindFirst.mockResolvedValue({ id: "pay-0", status: "pending" })

    const res = await POST(createRequest({ plan: "PREMIUM" }))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.data.reference).toBe("pay-0")
    expect(m.mockCreate).not.toHaveBeenCalled()
    expect(m.mockCreateLink).toHaveBeenCalledWith(expect.objectContaining({ reference: "pay-0" }))
  })

  it("fallo del proveedor →502 sin falso éxito (no se guarda remoteId)", async () => {
    m.mockCreateLink.mockRejectedValue(new Error("TropiPay no devolvio un enlace de pago"))

    const res = await POST(createRequest({ plan: "PREMIUM" }))
    const data = await res.json()

    expect(res.status).toBe(502)
    expect(data.success).toBe(false)
    expect(data.error?.message).toContain("No se pudo generar el enlace de pago")
    expect(m.mockUpdate).not.toHaveBeenCalled()
  })
})
