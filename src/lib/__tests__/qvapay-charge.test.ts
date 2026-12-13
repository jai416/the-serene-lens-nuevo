import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/**
 * FASE 2 (Modo Operador) — Cobro directo de QvaPay (`POST /v2/charge`).
 *
 * Este endpoint MUEVE FONDOS al instante, a diferencia de `create_invoice`.
 * Por eso la idempotencia es obligatoria: QvaPay NO deduplica por `remote_id`,
 * usa `idempotency_key` (8–64 chars `[A-Za-z0-9._-]`).
 *
 * Semántica documentada por QvaPay:
 * - misma clave + mismos datos ⇒ 200 con el cobro original y `duplicate: true`
 * - misma clave con el primero en curso ⇒ 409 `DUPLICATE_REQUEST`
 * - misma clave con otros datos ⇒ 422 `IDEMPOTENCY_KEY_REUSED`
 * - rate limit ⇒ 429 `RATE_LIMITED` con `Retry-After`
 *
 * Todo con `fetch` mockeado y credenciales ficticias: sin llamadas reales.
 */
const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }))

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}))

import { buildQvaPayIdempotencyKey, chargeQvaPayUser, QvaPayApiError } from "@/lib/qvapay"

const FAKE_APP_ID = "test-app-id-ficticio"
const FAKE_SECRET = "test-app-secret-ficticio"

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    json: async () => body,
    text: async () => JSON.stringify(body)
  } as unknown as Response
}

function lastBody(): Record<string, unknown> {
  const call = mockFetch.mock.calls[mockFetch.mock.calls.length - 1]
  return JSON.parse((call?.[1]?.body as string) ?? "{}")
}

describe("QvaPay — idempotency_key", () => {
  it("genera una clave determinista con el formato que exige QvaPay", () => {
    const key = buildQvaPayIdempotencyKey("charge", "payment-123")

    expect(key).toMatch(/^[A-Za-z0-9._-]{8,64}$/)
    expect(buildQvaPayIdempotencyKey("charge", "payment-123")).toBe(key)
  })

  it("ids distintos ⇒ claves distintas", () => {
    expect(buildQvaPayIdempotencyKey("charge", "payment-123")).not.toBe(
      buildQvaPayIdempotencyKey("charge", "payment-456")
    )
  })

  it("sanea caracteres no permitidos", () => {
    const key = buildQvaPayIdempotencyKey("cobro con espacios", "id/../raro")

    expect(key).toMatch(/^[A-Za-z0-9._-]{8,64}$/)
    expect(key).not.toContain(" ")
    expect(key).not.toContain("/")
  })

  it("clave demasiado corta ⇒ la expands sin perder el formato", () => {
    const key = buildQvaPayIdempotencyKey("a", "b")

    expect(key.length).toBeGreaterThanOrEqual(8)
    expect(key).toMatch(/^[A-Za-z0-9._-]{8,64}$/)
  })

  it("clave demasiado larga ⇒ la recorta a 64 caracteres", () => {
    const key = buildQvaPayIdempotencyKey("scope-largo", "x".repeat(200))

    expect(key.length).toBeLessThanOrEqual(64)
    expect(key).toMatch(/^[A-Za-z0-9._-]{8,64}$/)
  })
})

describe("QvaPay — POST /v2/charge (cobro directo)", () => {
  let saved: Record<string, string | undefined>

  beforeEach(() => {
    saved = {
      QVAPAY_APP_ID: process.env.QVAPAY_APP_ID,
      QVAPAY_APP_SECRET: process.env.QVAPAY_APP_SECRET,
      QVAPAY_API_URL: process.env.QVAPAY_API_URL
    }
    process.env.QVAPAY_APP_ID = FAKE_APP_ID
    process.env.QVAPAY_APP_SECRET = FAKE_SECRET
    delete process.env.QVAPAY_API_URL
    mockFetch.mockReset()
    vi.stubGlobal("fetch", mockFetch)
  })

  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    vi.unstubAllGlobals()
  })

  it("envía idempotency_key y auth_secret, y devuelve la transacción", async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({
        success: true,
        transaction: { uuid: "tx-1", status: "paid", amount: 7.99 }
      })
    )

    const result = await chargeQvaPayUser({
      amount: 7.99,
      userUuid: "user-uuid-1",
      description: "Plan Premium - The Serene Lens",
      remoteId: "pay-1",
      idempotencyKey: "charge-pay-1",
      authSecret: "auth-secret-1"
    })

    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe("https://api.qvapay.com/v2/charge")
    expect((init as RequestInit).method).toBe("POST")
    expect((init as RequestInit).headers).toMatchObject({
      "app-id": FAKE_APP_ID,
      "app-secret": FAKE_SECRET
    })
    expect(lastBody()).toMatchObject({
      amount: 7.99,
      user_uuid: "user-uuid-1",
      description: "Plan Premium - The Serene Lens",
      remote_id: "pay-1",
      idempotency_key: "charge-pay-1",
      auth_secret: "auth-secret-1"
    })
    expect(result).toEqual({
      transactionUuid: "tx-1",
      status: "paid",
      amount: 7.99,
      duplicate: false
    })
  })

  it("sin auth_secret no se envía el campo (sigue siendo válido para llamadas antiguas)", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ transaction: { uuid: "tx-2", status: "paid", amount: 1.99 } }))

    await chargeQvaPayUser({
      amount: 1.99,
      userUuid: "user-uuid-1",
      description: "Pack BASIC",
      remoteId: "pay-2",
      idempotencyKey: "charge-pay-2"
    })

    expect(lastBody()).not.toHaveProperty("auth_secret")
  })

  it("reintento con la misma clave ⇒ duplicate:true y NO cobra otra vez", async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({
        success: true,
        duplicate: true,
        transaction: { uuid: "tx-1", status: "paid", amount: 7.99 }
      })
    )

    const result = await chargeQvaPayUser({
      amount: 7.99,
      userUuid: "user-uuid-1",
      description: "Plan Premium - The Serene Lens",
      remoteId: "pay-1",
      idempotencyKey: "charge-pay-1"
    })

    expect(result.duplicate).toBe(true)
    expect(result.transactionUuid).toBe("tx-1")
  })

  it("409 DUPLICATE_REQUEST (misma clave en curso) → error tipado 409", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ message: "Duplicado", code: "DUPLICATE_REQUEST" }, 409))

    await expect(
      chargeQvaPayUser({
        amount: 7.99,
        userUuid: "user-uuid-1",
        description: "Plan Premium - The Serene Lens",
        remoteId: "pay-1",
        idempotencyKey: "charge-pay-1"
      })
    ).rejects.toMatchObject({ name: "QvaPayApiError", status: 409, code: "DUPLICATE_REQUEST" })
  })

  it("422 IDEMPOTENCY_KEY_REUSED (misma clave, otros datos) → error tipado 422", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ message: "Reutilizada", code: "IDEMPOTENCY_KEY_REUSED" }, 422))

    await expect(
      chargeQvaPayUser({
        amount: 49.99,
        userUuid: "otro-usuario",
        description: "Plan Esteticista - The Serene Lens",
        remoteId: "pay-99",
        idempotencyKey: "charge-pay-1"
      })
    ).rejects.toMatchObject({ status: 422, code: "IDEMPOTENCY_KEY_REUSED" })
  })

  it("429 RATE_LIMITED → error tipado con retryAfter del header", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ code: "RATE_LIMITED", retry_after: 7 }, 429, { "Retry-After": "7" }))

    await expect(
      chargeQvaPayUser({
        amount: 7.99,
        userUuid: "user-uuid-1",
        description: "Plan Premium - The Serene Lens",
        remoteId: "pay-1",
        idempotencyKey: "charge-pay-1"
      })
    ).rejects.toMatchObject({ status: 429, code: "RATE_LIMITED", retryAfter: 7 })
  })

  it("400 INSUFFICIENT_BALANCE → error tipado con fee y total", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ code: "INSUFFICIENT_BALANCE", fee: 0.05, total: 8.04 }, 400))

    try {
      await chargeQvaPayUser({
        amount: 7.99,
        userUuid: "user-uuid-1",
        description: "Plan Premium - The Serene Lens",
        remoteId: "pay-1",
        idempotencyKey: "charge-pay-1"
      })
      throw new Error("debería lanzar")
    } catch (e) {
      expect(e).toBeInstanceOf(QvaPayApiError)
      const err = e as QvaPayApiError
      expect(err.status).toBe(400)
      expect(err.code).toBe("INSUFFICIENT_BALANCE")
      expect(err.fee).toBe(0.05)
      expect(err.total).toBe(8.04)
    }
  })

  it("idempotency_key inválida ⇒ falla ANTES de tocar la red (no se cobra nada)", async () => {
    await expect(
      chargeQvaPayUser({
        amount: 7.99,
        userUuid: "user-uuid-1",
        description: "Plan Premium - The Serene Lens",
        remoteId: "pay-1",
        idempotencyKey: "corta"
      })
    ).rejects.toMatchObject({ status: 400, code: "INVALID_IDEMPOTENCY_KEY" })

    expect(mockFetch).not.toHaveBeenCalled()
  })

  it("respuesta sin transaction ⇒ error 502 (respuesta inválida del proveedor)", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ success: true }))

    await expect(
      chargeQvaPayUser({
        amount: 7.99,
        userUuid: "user-uuid-1",
        description: "Plan Premium - The Serene Lens",
        remoteId: "pay-1",
        idempotencyKey: "charge-pay-1"
      })
    ).rejects.toMatchObject({ status: 502 })
  })

  it("no filtra el app-secret en el mensaje de error", async () => {
    mockFetch.mockResolvedValue(jsonResponse({ code: "APP_CREDENTIALS_INVALID" }, 401))

    try {
      await chargeQvaPayUser({
        amount: 7.99,
        userUuid: "user-uuid-1",
        description: "Plan Premium - The Serene Lens",
        remoteId: "pay-1",
        idempotencyKey: "charge-pay-1"
      })
      throw new Error("debería lanzar")
    } catch (e) {
      expect(String((e as Error).message)).not.toContain(FAKE_SECRET)
    }
  })
})
