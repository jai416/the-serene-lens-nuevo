import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import crypto from "crypto"

/**
 * FASE B — Cliente QvaPay: facturas, consulta de transacciones y firma
 * HMAC del webhook (±300 s). Todo con fetch mockeado y credenciales
 * ficticias: sin llamadas reales y sin secretos reales en el repo.
 */
const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }))

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import {
  createQvaPayInvoice,
  getQvaPayTransaction,
  isQvapayConfigured,
  verifyQvaPayWebhookSignature,
  QVAPAY_SIGNATURE_WINDOW_SEC,
} from "@/lib/qvapay"

const FAKE_APP_ID = "test-app-id-ficticio"
const FAKE_SECRET = "test-app-secret-ficticio"

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response
}

function hmac(body: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(body).digest("hex")
}

describe("QvaPay — configuración", () => {
  let saved: Record<string, string | undefined>

  beforeEach(() => {
    saved = {
      QVAPAY_APP_ID: process.env.QVAPAY_APP_ID,
      QVAPAY_APP_SECRET: process.env.QVAPAY_APP_SECRET,
      QVAPAY_API_URL: process.env.QVAPAY_API_URL,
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

  it("isQvapayConfigured refleja la presencia de app-id/app-secret", () => {
    expect(isQvapayConfigured()).toBe(true)
    delete process.env.QVAPAY_APP_SECRET
    expect(isQvapayConfigured()).toBe(false)
    process.env.QVAPAY_APP_SECRET = FAKE_SECRET
  })

  it("createQvaPayInvoice: POST /v2/create_invoice con credenciales en headers y la URL sin secretos", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ transaction_uuid: "uuid-123", url: "https://www.qvapay.com/pay/uuid-123" })
    )

    const out = await createQvaPayInvoice({
      amount: 7.99,
      description: "Plan Premium - The Serene Lens",
      remoteId: "pay_1",
      webhookUrl: "https://example.com/api/payments/webhook-qvapay",
    })

    expect(out).toEqual({ transactionUuid: "uuid-123", url: "https://www.qvapay.com/pay/uuid-123" })

    const [url, init] = mockFetch.mock.calls[0]
    expect(String(url).endsWith("/v2/create_invoice")).toBe(true)
    expect(String(url)).not.toContain(FAKE_SECRET) // el secreto jamás viaja en la URL
    expect(init.headers["app-id"]).toBe(FAKE_APP_ID)
    expect(init.headers["app-secret"]).toBe(FAKE_SECRET)

    const body = JSON.parse(init.body)
    expect(body).toMatchObject({
      amount: 7.99,
      description: "Plan Premium - The Serene Lens",
      remote_id: "pay_1",
      webhook: "https://example.com/api/payments/webhook-qvapay",
    })
  })

  it("sin credenciales → lanza (la ruta responde503, nunca crea facturas)", async () => {
    delete process.env.QVAPAY_APP_SECRET
    await expect(
      createQvaPayInvoice({ amount: 1, description: "x", remoteId: "r" })
    ).rejects.toThrow(/credentials not configured/)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it("error HTTP de QvaPay → lanza con el status (sin fingir éxito)", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ error: "bad" }, 400))
    await expect(
      createQvaPayInvoice({ amount: 1, description: "x", remoteId: "r" })
    ).rejects.toThrow(/\(400\)/)
  })

  it("createQvaPayInvoice: respuesta sin transaction_uuid → lanza", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ url: "https://www.qvapay.com/pay/x" }))
    await expect(
      createQvaPayInvoice({ amount: 1, description: "x", remoteId: "r" })
    ).rejects.toThrow(/factura válida/)
  })

  it("getQvaPayTransaction: POST /v2/transactions/:uuid y parsea status/amount", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        message: "APP Transaction",
        transaction: { uuid: "uuid-123", status: "paid", amount: 7.99, remote_id: "pay_1" },
      })
    )

    const out = await getQvaPayTransaction("uuid-123")

    expect(out).toEqual({ uuid: "uuid-123", status: "paid", amount: 7.99 })
    const [url, init] = mockFetch.mock.calls[0]
    expect(String(url)).toContain("/v2/transactions/uuid-123")
    expect(init.method).toBe("POST")
    expect(init.headers["app-secret"]).toBe(FAKE_SECRET)
  })

  it("getQvaPayTransaction: respuesta inválida → lanza (falla cerrado)", async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ unexpected: true }))
    await expect(getQvaPayTransaction("uuid-123")).rejects.toThrow(/inválida/)
  })
})

describe("QvaPay — verificación de firma del webhook (HMAC ±300 s)", () => {
  const RAW = JSON.stringify({ transaction_uuid: "uuid-1", status: "paid", amount: 7.99 })
  const NOW = 1_800_000_000

  let savedSecret: string | undefined

  beforeEach(() => {
    savedSecret = process.env.QVAPAY_APP_SECRET
    process.env.QVAPAY_APP_SECRET = FAKE_SECRET
  })

  afterEach(() => {
    if (savedSecret === undefined) delete process.env.QVAPAY_APP_SECRET
    else process.env.QVAPAY_APP_SECRET = savedSecret
  })

  function sign(nowSec = NOW, secret = FAKE_SECRET) {
    return {
      rawBody: RAW,
      signature: hmac(RAW, secret),
      timestamp: String(nowSec),
      nowSec: NOW,
    }
  }

  it("firma válida dentro de la ventana → ok", () => {
    expect(verifyQvaPayWebhookSignature(sign())).toEqual({ ok: true })
    // también en el borde exacto de la ventana
    expect(verifyQvaPayWebhookSignature(sign(NOW - QVAPAY_SIGNATURE_WINDOW_SEC)).ok).toBe(true)
    expect(verifyQvaPayWebhookSignature(sign(NOW + QVAPAY_SIGNATURE_WINDOW_SEC)).ok).toBe(true)
  })

  it("firma inválida (cuerpo manipulado) → invalid_signature", () => {
    const input = sign()
    const tampered = { ...input, rawBody: JSON.stringify({ transaction_uuid: "uuid-1", status: "paid", amount: 999 }) }
    const result = verifyQvaPayWebhookSignature(tampered)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe("invalid_signature")
  })

  it("firma de otro secreto → invalid_signature (comparación en tiempo constante)", () => {
    const input = sign(NOW, "otro-secreto")
    const result = verifyQvaPayWebhookSignature(input)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toBe("invalid_signature")
  })

  it("headers ausentes → missing_headers (sin procesar)", () => {
    const r1 = verifyQvaPayWebhookSignature({ rawBody: RAW, signature: null, timestamp: String(NOW), nowSec: NOW })
    expect(r1.ok).toBe(false)
    if (!r1.ok) expect(r1.detail).toContain("x-qvapay-signature")

    const r2 = verifyQvaPayWebhookSignature({ rawBody: RAW, signature: hmac(RAW, FAKE_SECRET), timestamp: null, nowSec: NOW })
    expect(r2.ok).toBe(false)
    if (!r2.ok) expect(r2.detail).toContain("x-qvapay-timestamp")
  })

  it("secret no configurado → missing_config (fail-closed, sin inventar valores)", () => {
    const saved = process.env.QVAPAY_APP_SECRET
    delete process.env.QVAPAY_APP_SECRET
    try {
      const result = verifyQvaPayWebhookSignature(sign())
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.reason).toBe("missing_config")
        expect(result.detail).toContain("QVAPAY_APP_SECRET")
      }
    } finally {
      if (saved === undefined) delete process.env.QVAPAY_APP_SECRET
      else process.env.QVAPAY_APP_SECRET = saved
    }
  })

  it("timestamp fuera de la ventana → stale_timestamp (anti-replay)", () => {
    const old = verifyQvaPayWebhookSignature(sign(NOW - QVAPAY_SIGNATURE_WINDOW_SEC - 1))
    expect(old.ok).toBe(false)
    if (!old.ok) expect(old.reason).toBe("stale_timestamp")

    const future = verifyQvaPayWebhookSignature(sign(NOW + QVAPAY_SIGNATURE_WINDOW_SEC + 1))
    expect(future.ok).toBe(false)
    if (!future.ok) expect(future.reason).toBe("stale_timestamp")

    const garbage = verifyQvaPayWebhookSignature({ rawBody: RAW, signature: hmac(RAW, FAKE_SECRET), timestamp: "not-a-number", nowSec: NOW })
    expect(garbage.ok).toBe(false)
    if (!garbage.ok) expect(garbage.reason).toBe("stale_timestamp")
  })

  it("firma en mayúsculas se acepta (normalización hex)", () => {
    const input = { ...sign(), signature: hmac(RAW, FAKE_SECRET).toUpperCase() }
    expect(verifyQvaPayWebhookSignature(input)).toEqual({ ok: true })
  })
})
