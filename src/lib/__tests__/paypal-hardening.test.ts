import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/**
 * PHASE 2.1 — A1 (PayPal-Request-Id) y A2 (verificación de firma).
 *
 * GARANTÍA ANTI-LIVE: la URL de API se fija a SANDBOX antes de cargar el
 * módulo y `fetch` se reemplaza en cada test → ninguna llamada real puede
 * salir de estos tests (ni a entorno live ni a sandbox).
 */
vi.hoisted(() => {
  process.env.PAYPAL_API_URL = "https://api-m.sandbox.paypal.com"
})

const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }))

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

import {
  capturePayPalOrder,
  captureRequestId,
  extractWebhookSignatureHeaders,
  verifyPayPalWebhookSignature,
} from "@/lib/paypal"

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response
}

function timeoutError(): Error {
  return Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" })
}

/** OAuth siempre responde token; las capturas/verificaciones las controla cada test. */
function oauthOk() {
  return { ok: true, status: 200, json: async () => ({ access_token: "fake-token-not-a-secret" }), text: async () => "" } as Response
}

function isOauth(url: unknown): boolean {
  return String(url).includes("/v1/oauth2/token")
}

function isCapture(url: unknown): boolean {
  return String(url).includes("/capture")
}

function isVerifySignature(url: unknown): boolean {
  return String(url).includes("verify-webhook-signature")
}

function captureHeaderOf(init?: { headers?: Record<string, string> }): string | undefined {
  return init?.headers?.["PayPal-Request-Id"]
}

const SIG_HEADERS = {
  "paypal-transmission-id": "TID-123",
  "paypal-transmission-time": "2026-12-03T10:00:00Z",
  "paypal-transmission-sig": "SIG-BASE64-FICTICIO",
  "paypal-cert-url": "https://api-m.sandbox.paypal.com/cert",
  "paypal-auth-algo": "SHA256withRSA",
}

describe("A1 — PayPal-Request-Id en capturePayPalOrder", () => {
  let savedEnv: Record<string, string | undefined>

  beforeEach(() => {
    savedEnv = {
      PAYPAL_CLIENT_ID: process.env.PAYPAL_CLIENT_ID,
      PAYPAL_CLIENT_SECRET: process.env.PAYPAL_CLIENT_SECRET,
    }
    process.env.PAYPAL_CLIENT_ID = "fake-client-id"
    process.env.PAYPAL_CLIENT_SECRET = "fake-client-secret"
    mockFetch.mockReset()
    vi.stubGlobal("fetch", mockFetch)
  })

  afterEach(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    vi.unstubAllGlobals()
  })

  it("dos capturas simultáneas de la misma orden envían la MISMA clave", async () => {
    const sentKeys: Array<string | undefined> = []
    mockFetch.mockImplementation(async (url: string, init?: { headers?: Record<string, string> }) => {
      if (isOauth(url)) return oauthOk()
      if (isCapture(url)) {
        sentKeys.push(captureHeaderOf(init))
        return jsonResponse({ status: "COMPLETED", id: "CAP-1" }, 201)
      }
      throw new Error(`URL inesperada: ${url}`)
    })

    const [a, b] = await Promise.all([
      capturePayPalOrder("ORDSIM1"),
      capturePayPalOrder("ORDSIM1"),
    ])

    expect(a.status).toBe("COMPLETED")
    expect(b.status).toBe("COMPLETED")
    expect(sentKeys).toHaveLength(2)
    expect(sentKeys[0]).toBe("capture-order-ORDSIM1")
    expect(sentKeys[1]).toBe(sentKeys[0])
  })

  it("reintento después de timeout reutiliza la misma clave", async () => {
    const sentKeys: Array<string | undefined> = []
    let captureAttempts = 0
    mockFetch.mockImplementation(async (url: string, init?: { headers?: Record<string, string> }) => {
      if (isOauth(url)) return oauthOk()
      if (isCapture(url)) {
        sentKeys.push(captureHeaderOf(init))
        captureAttempts++
        if (captureAttempts === 1) throw timeoutError()
        return jsonResponse({ status: "COMPLETED", id: "CAP-1" }, 201)
      }
      throw new Error(`URL inesperada: ${url}`)
    })

    await expect(capturePayPalOrder("ORDTMO1")).rejects.toThrow()
    const retry = await capturePayPalOrder("ORDTMO1")

    expect(retry.status).toBe("COMPLETED")
    expect(sentKeys).toEqual(["capture-order-ORDTMO1", "capture-order-ORDTMO1"])
  })

  it("respuesta ambigua de PayPal (5xx): reintento con la MISMA clave", async () => {
    // PayPal documenta: ante 5xx/red en un /capture puede haber transacción
    // creada → reintentar SIEMPRE con el mismo PayPal-Request-Id.
    const sentKeys: Array<string | undefined> = []
    let captureAttempts = 0
    mockFetch.mockImplementation(async (url: string, init?: { headers?: Record<string, string> }) => {
      if (isOauth(url)) return oauthOk()
      if (isCapture(url)) {
        sentKeys.push(captureHeaderOf(init))
        captureAttempts++
        if (captureAttempts === 1) return jsonResponse({ message: "server error" }, 500)
        return jsonResponse({ status: "COMPLETED", id: "CAP-1" }, 201)
      }
      throw new Error(`URL inesperada: ${url}`)
    })

    await expect(capturePayPalOrder("ORDAMB1")).rejects.toThrow("500")
    const retry = await capturePayPalOrder("ORDAMB1")

    expect(retry.status).toBe("COMPLETED")
    expect(sentKeys).toEqual(["capture-order-ORDAMB1", "capture-order-ORDAMB1"])
  })

  it("captura ya completada (422 ORDER_ALREADY_CAPTURED) falla con la misma clave estable", async () => {
    const sentKeys: Array<string | undefined> = []
    mockFetch.mockImplementation(async (url: string, init?: { headers?: Record<string, string> }) => {
      if (isOauth(url)) return oauthOk()
      if (isCapture(url)) {
        sentKeys.push(captureHeaderOf(init))
        return jsonResponse({ name: "ORDER_ALREADY_CAPTURED", message: "already captured" }, 422)
      }
      throw new Error(`URL inesperada: ${url}`)
    })

    await expect(capturePayPalOrder("ORDDUP1")).rejects.toThrow("422")
    expect(sentKeys).toEqual(["capture-order-ORDDUP1"])
    // La ruta de confirmación (PHASE2) cubre este caso: la captura falla →
    // se re-verifica → si PayPal dice COMPLETED, se confirma igual.
  })

  it("la clave es estable por orden y única entre ordenes (repetición de la misma clave)", async () => {
    expect(captureRequestId("ORDREP1")).toBe(captureRequestId("ORDREP1"))
    expect(captureRequestId("ORDREP1")).not.toBe(captureRequestId("ORDREP2"))
    expect(captureRequestId("ORDREP1")).toBe("capture-order-ORDREP1")
    // Orders v2 limita el header a 108 caracteres: orderId de PayPal ≤ 36
    expect(captureRequestId("A".repeat(36)).length).toBeLessThanOrEqual(108)

    const sentKeys: Array<string | undefined> = []
    mockFetch.mockImplementation(async (url: string, init?: { headers?: Record<string, string> }) => {
      if (isOauth(url)) return oauthOk()
      if (isCapture(url)) {
        sentKeys.push(captureHeaderOf(init))
        return jsonResponse({ status: "COMPLETED", id: "CAP-1" }, 201)
      }
      throw new Error(`URL inesperada: ${url}`)
    })

    await capturePayPalOrder("ORDREP1")
    await capturePayPalOrder("ORDREP1")

    expect(sentKeys).toEqual(["capture-order-ORDREP1", "capture-order-ORDREP1"])
  })
})

describe("A2 — verificación criptográfica de la firma del webhook", () => {
  let savedEnv: Record<string, string | undefined>

  beforeEach(() => {
    savedEnv = {
      PAYPAL_CLIENT_ID: process.env.PAYPAL_CLIENT_ID,
      PAYPAL_CLIENT_SECRET: process.env.PAYPAL_CLIENT_SECRET,
      PAYPAL_WEBHOOK_ID: process.env.PAYPAL_WEBHOOK_ID,
    }
    process.env.PAYPAL_CLIENT_ID = "fake-client-id"
    process.env.PAYPAL_CLIENT_SECRET = "fake-client-secret"
    delete process.env.PAYPAL_WEBHOOK_ID
    mockFetch.mockReset()
    vi.stubGlobal("fetch", mockFetch)
  })

  afterEach(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    vi.unstubAllGlobals()
  })

  it("extrae los headers de transmisión y lista los que faltan", () => {
    const complete = extractWebhookSignatureHeaders(new Headers(SIG_HEADERS))
    expect(complete.missing).toEqual([])
    expect(complete.values.transmissionId).toBe("TID-123")

    const partial = extractWebhookSignatureHeaders(new Headers({ "paypal-transmission-id": "TID-1" }))
    expect(partial.values.transmissionId).toBe("TID-1")
    expect(partial.values.transmissionSig).toBeNull()
    expect(partial.missing).toEqual([
      "paypal-transmission-time",
      "paypal-transmission-sig",
      "paypal-cert-url",
      "paypal-auth-algo",
    ])
  })

  it("firma válida: SUCCESS desde el endpoint oficial → ok", async () => {
    process.env.PAYPAL_WEBHOOK_ID = "WHCFG-SANDBOX-1"
    const event = { id: "WH-VALIDA1", event_type: "CHECKOUT.ORDER.APPROVED", resource: { id: "ORDER-1" } }
    mockFetch.mockImplementation(async (url: string) => {
      if (isOauth(url)) return oauthOk()
      if (isVerifySignature(url)) return jsonResponse({ verification_status: "SUCCESS" })
      throw new Error(`URL inesperada: ${url}`)
    })

    const { values, missing } = extractWebhookSignatureHeaders(new Headers(SIG_HEADERS))
    expect(missing).toEqual([])

    const result = await verifyPayPalWebhookSignature(values, event)
    expect(result).toEqual({ ok: true })

    // El endpoint oficial recibe webhook_id configurado + headers + evento
    const verifyCall = mockFetch.mock.calls.find(([url]) => isVerifySignature(url))
    expect(verifyCall).toBeDefined()
    const verifyInit = (verifyCall as unknown[])[1] as { body: string }
    const sentBody = JSON.parse(verifyInit.body)
    expect(sentBody.webhook_id).toBe("WHCFG-SANDBOX-1")
    expect(sentBody.transmission_id).toBe("TID-123")
    expect(sentBody.transmission_sig).toBe("SIG-BASE64-FICTICIO")
    expect(sentBody.cert_url).toBe(SIG_HEADERS["paypal-cert-url"])
    expect(sentBody.event).toEqual(event)
  })

  it("firma inválida: PayPal devuelve FAILED → invalid_signature", async () => {
    process.env.PAYPAL_WEBHOOK_ID = "WHCFG-SANDBOX-1"
    mockFetch.mockImplementation(async (url: string) => {
      if (isOauth(url)) return oauthOk()
      if (isVerifySignature(url)) return jsonResponse({ verification_status: "FAILED" })
      throw new Error(`URL inesperada: ${url}`)
    })

    const { values } = extractWebhookSignatureHeaders(new Headers(SIG_HEADERS))
    const result = await verifyPayPalWebhookSignature(values, { id: "WH-MANIPULADA" })

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe("invalid_signature")
  })

  it("headers ausentes → missing_headers SIN llegar a llamar a PayPal", async () => {
    process.env.PAYPAL_WEBHOOK_ID = "WHCFG-SANDBOX-1"
    const { values, missing } = extractWebhookSignatureHeaders(
      new Headers({ "paypal-transmission-id": "TID-1" })
    )
    expect(missing.length).toBeGreaterThan(0)

    const result = await verifyPayPalWebhookSignature(values, { id: "WH-X" })

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toBe("missing_headers")
      expect(result.detail).toContain("paypal-transmission-sig")
    }
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it("webhook ID ausente → missing_config (fail cerrado, sin inventar valores)", async () => {
    const { values } = extractWebhookSignatureHeaders(new Headers(SIG_HEADERS))
    // beforeEach borró PAYPAL_WEBHOOK_ID
    const result = await verifyPayPalWebhookSignature(values, { id: "WH-X" })

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toBe("missing_config")
      expect(result.detail).toContain("PAYPAL_WEBHOOK_ID")
    }
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it("error o timeout del endpoint de verificación → verification_error (se rechaza)", async () => {
    process.env.PAYPAL_WEBHOOK_ID = "WHCFG-SANDBOX-1"
    mockFetch.mockImplementation(async (url: string) => {
      if (isOauth(url)) return oauthOk()
      if (isVerifySignature(url)) throw timeoutError()
      throw new Error(`URL inesperada: ${url}`)
    })

    const { values } = extractWebhookSignatureHeaders(new Headers(SIG_HEADERS))
    const result = await verifyPayPalWebhookSignature(values, { id: "WH-X" })

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe("verification_error")
  })

  it("fallo de OAuth durante la verificación → también verification_error", async () => {
    process.env.PAYPAL_WEBHOOK_ID = "WHCFG-SANDBOX-1"
    mockFetch.mockImplementation(async (url: string) => {
      if (isOauth(url)) return jsonResponse({ error: "invalid_client" }, 401)
      throw new Error(`URL inesperada: ${url}`)
    })

    const { values } = extractWebhookSignatureHeaders(new Headers(SIG_HEADERS))
    const result = await verifyPayPalWebhookSignature(values, { id: "WH-X" })

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe("verification_error")
  })
})
