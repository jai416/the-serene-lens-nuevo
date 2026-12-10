import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/**
 * FASE A — Flag de checkout de PayPal (deshabilitado por defecto para el
 * operador residente en Cuba). El código se conserva; solo se bloquea la
 * CREACIÓN de órdenes nuevas.
 */
const m = vi.hoisted(() => ({
  mockSession: vi.fn(),
  mockRateLimit: vi.fn(),
  mockFindFirst: vi.fn(),
  mockCreate: vi.fn(),
  mockUpdate: vi.fn(),
  mockCreatePayPalOrder: vi.fn(),
  mockCupRate: vi.fn(),
}))

vi.mock("next-auth", () => ({ getServerSession: vi.fn(() => m.mockSession()) }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/csrf-middleware", () => ({ validateCsrf: vi.fn(() => true) }))
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn(async () => m.mockRateLimit()) }))
vi.mock("@/lib/db", () => ({
  db: {
    payment: { findFirst: m.mockFindFirst, create: m.mockCreate, update: m.mockUpdate },
  },
}))
vi.mock("@/lib/cup-rate", () => ({ getCUPRate: m.mockCupRate }))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))
vi.mock("@/lib/paypal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/paypal")>()
  return {
    ...actual, // isPaypalCheckoutEnabled REAL (lee process.env en cada llamada)
    createPayPalOrder: m.mockCreatePayPalOrder,
  }
})

import { POST } from "@/app/api/payments/create/route"

function createRequest(body: unknown) {
  return new Request("http://localhost/api/payments/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }) as any
}

describe("POST /api/payments/create — flag de checkout PayPal (FASE A)", () => {
  let saved: Record<string, string | undefined>

  beforeEach(() => {
    vi.clearAllMocks()
    saved = {
      PAYPAL_CHECKOUT_ENABLED: process.env.PAYPAL_CHECKOUT_ENABLED,
      NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED: process.env.NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED,
    }
    delete process.env.PAYPAL_CHECKOUT_ENABLED
    delete process.env.NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED
    m.mockSession.mockResolvedValue({ user: { id: "u1", role: "USER" } })
    m.mockRateLimit.mockResolvedValue({ allowed: true, remaining: 9 })
    m.mockFindFirst.mockResolvedValue(null)
    m.mockCreate.mockResolvedValue({ id: "pay-1" })
    m.mockUpdate.mockResolvedValue({})
    m.mockCupRate.mockResolvedValue(500)
    m.mockCreatePayPalOrder.mockResolvedValue({ id: "ORDER-1", approvalUrl: "https://paypal.test/checkout" })
  })

  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })

  it("flag desactivado (default) →503 y NO se crea ningún pago ni orden", async () => {
    const res = await POST(createRequest({ plan: "PREMIUM" }))
    const data = await res.json()

    expect(res.status).toBe(503)
    expect(data.error?.message).toContain("PayPal no está disponible")
    expect(m.mockCreate).not.toHaveBeenCalled()
    expect(m.mockCreatePayPalOrder).not.toHaveBeenCalled()
  })

  it("flag activado (PAYPAL_CHECKOUT_ENABLED=true) → crea pago y orden como antes", async () => {
    process.env.PAYPAL_CHECKOUT_ENABLED = "true"
    try {
      const res = await POST(createRequest({ plan: "PREMIUM" }))
      const data = await res.json()

      expect(res.status).toBe(200)
      expect(m.mockCreate).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ provider: "paypal", plan: "PREMIUM" }) })
      )
      expect(m.mockCreatePayPalOrder).toHaveBeenCalledTimes(1)
      expect(data.data.url).toBe("https://paypal.test/checkout")
    } finally {
      delete process.env.PAYPAL_CHECKOUT_ENABLED
    }
  })

  it("flag activado vía NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED también habilita la API", async () => {
    process.env.NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED = "true"
    try {
      const res = await POST(createRequest({ plan: "PREMIUM" }))
      expect(res.status).toBe(200)
      expect(m.mockCreatePayPalOrder).toHaveBeenCalledTimes(1)
    } finally {
      delete process.env.NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED
    }
  })

  it("sin sesión →401 (el chequeo del flag va DESPUÉS de la autenticación)", async () => {
    m.mockSession.mockResolvedValue(null)
    const res = await POST(createRequest({ plan: "PREMIUM" }))
    expect(res.status).toBe(401)
    expect(m.mockCreate).not.toHaveBeenCalled()
  })

  it("plan inválido →400 cuando el flag está activo", async () => {
    process.env.PAYPAL_CHECKOUT_ENABLED = "true"
    try {
      const res = await POST(createRequest({ plan: "NO_EXISTE" }))
      expect(res.status).toBe(400)
      expect(m.mockCreate).not.toHaveBeenCalled()
    } finally {
      delete process.env.PAYPAL_CHECKOUT_ENABLED
    }
  })
})
