import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * Tests de cancelación de suscripción (`POST /api/user/subscription/cancel`).
 *
 * Cubren:
 * - Sin sesión → 401.
 * - CSRF inválido → 403.
 * - Sin suscripción activa → 404.
 * - Suscripción de pago único (order id) → cancelación LOCAL, sin llamar a la
 *   API de suscripciones de PayPal (no existe suscripción recurrente).
 * - Suscripción recurrente real (id `I-...`) → se llama a la API de PayPal.
 * - Fallo de la API de PayPal → NO se marca cancelada (fallo cerrado).
 * - Idempotencia: cancelada dos veces → la segunda no vuelve a tocar nada.
 * - Dos cancelaciones simultáneas → solo una aplica el cambio.
 * - Conserva `currentPeriodEnd` (acceso hasta el fin del período pagado).
 * - Sin credenciales ni valores sensibles en la respuesta.
 *
 * Sin llamadas reales: `@/lib/paypal` está mockeado por completo.
 */
const {
  mockFindFirst,
  mockFindUnique,
  mockUpdateMany,
  mockGetServerSession,
  mockValidateCsrf,
  mockCheckRateLimit,
  mockCancelPayPalSubscription
} = vi.hoisted(() => ({
  mockFindFirst: vi.fn(),
  mockFindUnique: vi.fn(),
  mockUpdateMany: vi.fn(),
  mockGetServerSession: vi.fn(),
  mockValidateCsrf: vi.fn(),
  mockCheckRateLimit: vi.fn(),
  mockCancelPayPalSubscription: vi.fn()
}))

vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/csrf-middleware", () => ({ validateCsrf: mockValidateCsrf }))
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: mockCheckRateLimit
}))
vi.mock("@/lib/db", () => ({
  db: {
    subscription: {
      findFirst: mockFindFirst,
      findUnique: mockFindUnique,
      updateMany: mockUpdateMany
    }
  }
}))
vi.mock("@/lib/paypal", () => ({
  cancelPayPalSubscription: mockCancelPayPalSubscription,
  isPayPalSubscriptionId: (id: string | null | undefined) => (id ? /^I-[A-Z0-9]+$/i.test(id.trim()) : false)
}))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() }
}))

import { POST } from "@/app/api/user/subscription/cancel/route"

function createRequest() {
  return new Request("http://localhost/api/user/subscription/cancel", { method: "POST" }) as any
}

const PERIOD_END = new Date("2026-12-31T00:00:00.000Z")

/** Suscripción de pago único (PayPal order id, no suscripción recurrente). */
function oneTimeSubscription(overrides: Record<string, unknown> = {}) {
  return {
    id: "sub_1",
    plan: "PREMIUM",
    provider: "paypal",
    status: "active",
    paypalSubscriptionId: "5X1234567890ABCDE",
    qvapayInvoiceId: null,
    currentPeriodEnd: PERIOD_END,
    ...overrides
  }
}

describe("POST /api/user/subscription/cancel", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetServerSession.mockResolvedValue({ user: { id: "user_1" } })
    mockValidateCsrf.mockReturnValue(true)
    mockCheckRateLimit.mockResolvedValue({ allowed: true, remaining: 4 })
    mockFindFirst.mockResolvedValue(oneTimeSubscription())
    mockUpdateMany.mockResolvedValue({ count: 1 })
    mockFindUnique.mockResolvedValue({ status: "cancelled", currentPeriodEnd: PERIOD_END })
    mockCancelPayPalSubscription.mockResolvedValue({ cancelled: true, id: "I-TEST123" })
  })

  it("rechaza sin sesión con 401", async () => {
    mockGetServerSession.mockResolvedValue(null)
    const res = await POST(createRequest())
    expect(res.status).toBe(401)
    expect(mockUpdateMany).not.toHaveBeenCalled()
  })

  it("rechaza con CSRF inválido con 403", async () => {
    mockValidateCsrf.mockReturnValue(false)
    const res = await POST(createRequest())
    expect(res.status).toBe(403)
    expect(mockUpdateMany).not.toHaveBeenCalled()
  })

  it("devuelve 404 si no hay suscripción activa", async () => {
    mockFindFirst.mockResolvedValue(null)
    const res = await POST(createRequest())
    expect(res.status).toBe(404)
    expect(mockUpdateMany).not.toHaveBeenCalled()
  })

  it("cancela localmente una suscripción de pago único sin llamar a la API de suscripciones de PayPal", async () => {
    const res = await POST(createRequest())
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.data.cancelled).toBe(true)
    expect(data.data.paypalCancelled).toBe(false)
    expect(mockCancelPayPalSubscription).not.toHaveBeenCalled()
    expect(mockUpdateMany).toHaveBeenCalledWith({
      where: { id: "sub_1", userId: "user_1", status: "active" },
      data: { status: "cancelled" }
    })
  })

  it("conserva el fin del período pagado (acceso hasta el final del período)", async () => {
    const res = await POST(createRequest())
    const data = await res.json()
    expect(data.data.accessUntil).toBe(PERIOD_END.toISOString())
  })

  it("llama a la API de PayPal cuando la suscripción es recurrente real (I-...)", async () => {
    mockFindFirst.mockResolvedValue(oneTimeSubscription({ paypalSubscriptionId: "I-BW452GLLEP1G" }))
    const res = await POST(createRequest())
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(mockCancelPayPalSubscription).toHaveBeenCalledWith("I-BW452GLLEP1G")
    expect(data.data.paypalCancelled).toBe(true)
    expect(mockUpdateMany).toHaveBeenCalled()
  })

  it("no marca la suscripción como cancelada si falla la API de PayPal (fallo cerrado)", async () => {
    mockFindFirst.mockResolvedValue(oneTimeSubscription({ paypalSubscriptionId: "I-BW452GLLEP1G" }))
    mockCancelPayPalSubscription.mockRejectedValue(new Error("Error al cancelar la suscripción en PayPal (500)"))

    const res = await POST(createRequest())
    expect(res.status).toBe(502)
    expect(mockUpdateMany).not.toHaveBeenCalled()
  })

  it("es idempotente: una suscripción ya cancelada no se vuelve a tocar", async () => {
    mockFindFirst.mockResolvedValue(oneTimeSubscription({ status: "cancelled" }))

    const res = await POST(createRequest())
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.data.alreadyCancelled).toBe(true)
    expect(mockUpdateMany).not.toHaveBeenCalled()
    expect(mockCancelPayPalSubscription).not.toHaveBeenCalled()
  })

  it("dos cancelaciones simultáneas solo aplican un cambio", async () => {
    // La primera gana; la segunda observa count = 0 y lo trata como idempotente.
    mockUpdateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })

    const [resA, resB] = await Promise.all([POST(createRequest()), POST(createRequest())])
    const dataA = await resA.json()
    const dataB = await resB.json()

    expect(resA.status).toBe(200)
    expect(resB.status).toBe(200)
    expect(dataA.data.cancelled).toBe(true)
    expect(dataB.data.alreadyCancelled).toBe(true)
    expect(mockUpdateMany).toHaveBeenCalledTimes(2)
  })

  it("no expone credenciales ni secretos en la respuesta", async () => {
    const res = await POST(createRequest())
    const raw = JSON.stringify(await res.json())
    expect(raw).not.toMatch(/PAYPAL_CLIENT_SECRET|PAYPAL_CLIENT_ID|access_token|Bearer/i)
  })

  it("aplica rate limit por usuario e IP", async () => {
    mockCheckRateLimit.mockResolvedValue({ allowed: false, remaining: 0 })
    const res = await POST(createRequest())
    expect(res.status).toBe(429)
    expect(mockUpdateMany).not.toHaveBeenCalled()
  })

  it("cancelar una suscripción de otro proveedor es local y no toca PayPal", async () => {
    mockFindFirst.mockResolvedValue(oneTimeSubscription({ provider: "transfer", paypalSubscriptionId: null }))
    const res = await POST(createRequest())
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.data.provider).toBe("transfer")
    expect(mockCancelPayPalSubscription).not.toHaveBeenCalled()
  })
})
