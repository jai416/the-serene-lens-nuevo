import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/**
 * Tests de las utilidades de cancelación de PayPal (`src/lib/paypal.ts`).
 *
 * - `isPayPalSubscriptionId` distingue una suscripción real (`I-...`) de un
 *   order id de pago único (17 caracteres alfanuméricos) y de una entrada
 *   ausente/inválida.
 * - `cancelPayPalSubscription` llama a `POST /v1/billing/subscriptions/{id}/cancel`
 *   con el `reason` obligatorio y falla de forma explícita si PayPal rechaza.
 *
 * Sin llamadas reales: se sustituye `globalThis.fetch`.
 */
const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }))

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() }
}))

import { isPayPalSubscriptionId } from "@/lib/paypal"

const ORIGINAL_ENV = { ...process.env }

describe("isPayPalSubscriptionId", () => {
  it("reconoce un id de suscripción real de PayPal (I-...)", () => {
    expect(isPayPalSubscriptionId("I-BW452GLLEP1G")).toBe(true)
    expect(isPayPalSubscriptionId("i-bw452gllep1g")).toBe(true)
  })

  it("NO confunde un order id de pago único con una suscripción", () => {
    // Este es el caso real del proyecto: `paypalSubscriptionId` guarda un order id.
    expect(isPayPalSubscriptionId("5X1234567890ABCDE")).toBe(false)
    expect(isPayPalSubscriptionId("8AB12345CD678901E")).toBe(false)
  })

  it("devuelve false para valores ausentes o vacíos", () => {
    expect(isPayPalSubscriptionId(null)).toBe(false)
    expect(isPayPalSubscriptionId(undefined)).toBe(false)
    expect(isPayPalSubscriptionId("")).toBe(false)
    expect(isPayPalSubscriptionId("   ")).toBe(false)
  })
})

describe("cancelPayPalSubscription", () => {
  const originalFetch = globalThis.fetch

  // `PAYPAL_API_URL` es una constante a nivel de módulo en `src/lib/paypal.ts`:
  // se resuelve al importar el módulo. Por eso se importa dinámicamente
  // (con `vi.resetModules()`) después de fijar el entorno.
  async function loadCancel() {
    vi.resetModules()
    const mod = await import("@/lib/paypal")
    return mod.cancelPayPalSubscription
  }

  beforeEach(() => {
    vi.clearAllMocks()
    process.env.PAYPAL_CLIENT_ID = "test-client-id"
    process.env.PAYPAL_CLIENT_SECRET = "test-client-secret"
    process.env.PAYPAL_API_URL = "https://api-m.sandbox.paypal.com"
    globalThis.fetch = mockFetch as any
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    process.env = { ...ORIGINAL_ENV }
  })

  it("cancela la suscripción contra la API de PayPal con el reason obligatorio", async () => {
    const cancelPayPalSubscription = await loadCancel()
    mockFetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "tok" }) })
      .mockResolvedValueOnce({ ok: true, status: 204, text: async () => "" })

    const result = await cancelPayPalSubscription("I-BW452GLLEP1G")

    expect(result).toEqual({ cancelled: true, id: "I-BW452GLLEP1G" })
    expect(mockFetch).toHaveBeenCalledTimes(2)

    const [url, init] = mockFetch.mock.calls[1]
    expect(url).toBe("https://api-m.sandbox.paypal.com/v1/billing/subscriptions/I-BW452GLLEP1G/cancel")
    expect(init.method).toBe("POST")
    expect(init.headers["Content-Type"]).toBe("application/json")
    expect(JSON.parse(init.body)).toEqual({ reason: "Cancelled by user from dashboard" })
  })

  it("acepta un reason personalizado", async () => {
    const cancelPayPalSubscription = await loadCancel()
    mockFetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "tok" }) })
      .mockResolvedValueOnce({ ok: true, status: 204, text: async () => "" })

    await cancelPayPalSubscription("I-BW452GLLEP1G", "Cliente lo solicito")

    const [, init] = mockFetch.mock.calls[1]
    expect(JSON.parse(init.body).reason).toBe("Cliente lo solicito")
  })

  it("falla explícitamente si PayPal rechaza la cancelación", async () => {
    const cancelPayPalSubscription = await loadCancel()
    mockFetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "tok" }) })
      .mockResolvedValueOnce({ ok: false, status: 500, text: async () => "server error" })

    await expect(cancelPayPalSubscription("I-BW452GLLEP1G")).rejects.toThrow(/500/)
  })

  it("rechaza un id que no es una suscripción de PayPal sin llamar a la red", async () => {
    const cancelPayPalSubscription = await loadCancel()
    await expect(cancelPayPalSubscription("5X1234567890ABCDE")).rejects.toThrow(/no corresponde a una suscripción/)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it("no filtra el token de acceso en el error", async () => {
    const cancelPayPalSubscription = await loadCancel()
    mockFetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: "super-secret-token" }) })
      .mockResolvedValueOnce({ ok: false, status: 400, text: async () => "bad request" })

    await expect(cancelPayPalSubscription("I-BW452GLLEP1G")).rejects.toThrow(/400/)
    const err = await cancelPayPalSubscription("I-BW452GLLEP1G").catch((e: Error) => e.message)
    expect(err).not.toContain("super-secret-token")
  })
})
