import { describe, it, expect, vi, beforeEach } from "vitest"

const { mockVerify, mockCapture } = vi.hoisted(() => ({
  mockVerify: vi.fn(),
  mockCapture: vi.fn(),
}))

vi.mock("@/lib/paypal", () => ({
  verifyPayPalOrder: mockVerify,
  capturePayPalOrder: mockCapture,
}))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

import {
  AMOUNT_EPSILON,
  confirmPayPalOrder,
  parsePayPalWebhook,
  validateConfirmedAmount,
  webhookDedupKey,
} from "@/lib/paypal-confirmation"

describe("parsePayPalWebhook (payload real de PayPal)", () => {
  it("lee CHECKOUT.ORDER.APPROVED con resource.id y evento WH-", () => {
    const parsed = parsePayPalWebhook({
      id: "WH-2ABC123",
      event_type: "CHECKOUT.ORDER.APPROVED",
      resource: { id: "ORDER-99", amount: { value: "7.99", currency_code: "USD" } },
    })
    expect(parsed.orderId).toBe("ORDER-99")
    expect(parsed.eventId).toBe("WH-2ABC123")
    expect(parsed.eventType).toBe("CHECKOUT.ORDER.APPROVED")
    expect(webhookDedupKey(parsed)).toBe("WH-2ABC123")
  })

  it("resuelve PAYMENT.CAPTURE.COMPLETED vía supplementary_data.related_ids.order_id", () => {
    const parsed = parsePayPalWebhook({
      id: "WH-CAP456",
      event_type: "PAYMENT.CAPTURE.COMPLETED",
      resource: {
        id: "CAP-77",
        supplementary_data: { related_ids: { order_id: "ORDER-99" } },
      },
    })
    expect(parsed.orderId).toBe("ORDER-99")
    expect(webhookDedupKey(parsed)).toBe("WH-CAP456")
  })

  it("acepta payloads legacy (body.eventType / body.id)", () => {
    expect(parsePayPalWebhook({ eventType: "abc-123" })).toEqual({
      orderId: "abc-123",
      eventId: null,
      eventType: null,
    })
    expect(parsePayPalWebhook({ id: "xyz-789" })).toEqual({
      orderId: "xyz-789",
      eventId: "xyz-789",
      eventType: null,
    })
  })

  it("falla cerrado ante ids no string o cuerpos inválidos", () => {
    expect(parsePayPalWebhook({ id: 12345 }).orderId).toBeNull()
    expect(parsePayPalWebhook({}).orderId).toBeNull()
    expect(parsePayPalWebhook(null).orderId).toBeNull()
    expect(parsePayPalWebhook("nope").orderId).toBeNull()
    // event_type sin forma de localizar la orden → no se confía en el payload
    expect(parsePayPalWebhook({ id: "WH-1", event_type: "CHECKOUT.ORDER.APPROVED" }).orderId).toBeNull()
  })

  it("deduplica por orderId en legacy cuando no hay evento WH-", () => {
    expect(webhookDedupKey(parsePayPalWebhook({ eventType: "abc" }))).toBe("abc")
  })
})

describe("validateConfirmedAmount (importe y moneda)", () => {
  it("acepta el importe exacto con moneda correcta", () => {
    expect(validateConfirmedAmount({ amount: 7.99, currency: "USD" }, { amount: 7.99, currency: "USD" })).toEqual({ ok: true })
  })

  it(`tolera ruido decimal menor a ${AMOUNT_EPSILON} (medio céntavo)`, () => {
    expect(validateConfirmedAmount({ amount: 7.99, currency: "USD" }, { amount: 7.9900001, currency: "USD" }).ok).toBe(true)
  })

  it("rechaza un pago parcial o importe discrepante", () => {
    const r = validateConfirmedAmount({ amount: 7.99, currency: "USD" }, { amount: 4.99, currency: "USD" })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe("amount")
    // Diferencia de un céntavo completo ya es discrepante (no es ruido float)
    expect(validateConfirmedAmount({ amount: 7.99, currency: "USD" }, { amount: 7.98, currency: "USD" }).ok).toBe(false)
  })

  it("rechaza moneda distinta", () => {
    const r = validateConfirmedAmount({ amount: 7.99, currency: "USD" }, { amount: 7.99, currency: "EUR" })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toBe("currency")
  })

  it("falla cerrado ante datos ausentes", () => {
    // Importe de PayPal ausente/cero
    expect(validateConfirmedAmount({ amount: 7.99, currency: "USD" }, { amount: 0, currency: "USD" }).ok).toBe(false)
    expect(validateConfirmedAmount({ amount: 7.99, currency: "USD" }, { amount: NaN, currency: "USD" }).ok).toBe(false)
    // Moneda de PayPal ausente
    const noCurrency = validateConfirmedAmount({ amount: 7.99, currency: "USD" }, { amount: 7.99, currency: null })
    expect(noCurrency.ok).toBe(false)
    if (!noCurrency.ok) expect(noCurrency.reason).toBe("missing_data")
    // Importe local ausente
    expect(validateConfirmedAmount({ amount: NaN }, { amount: 7.99, currency: "USD" }).ok).toBe(false)
  })
})

describe("confirmPayPalOrder (verificar → capturar → re-verificar)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("APPROVED se captura y solo confirma si PayPal responde COMPLETED", async () => {
    mockVerify
      .mockResolvedValueOnce({ status: "APPROVED", amount: 7.99, currency: "USD" })
      .mockResolvedValueOnce({ status: "COMPLETED", amount: 7.99, currency: "USD" })
    mockCapture.mockResolvedValue({ status: "COMPLETED", id: "CAP-1" })

    const result = await confirmPayPalOrder("ORDER-CAP-1", { amount: 7.99, currency: "USD" })

    expect(result).toEqual({ outcome: "confirmed" })
    expect(mockCapture).toHaveBeenCalledTimes(1)
    expect(mockVerify).toHaveBeenCalledTimes(2)
  })

  it("si la captura falla (orden ya capturada) pero PayPal confirma COMPLETED, confirma", async () => {
    mockVerify
      .mockResolvedValueOnce({ status: "APPROVED", amount: 7.99, currency: "USD" })
      .mockResolvedValueOnce({ status: "COMPLETED", amount: 7.99, currency: "USD" })
    mockCapture.mockRejectedValue(new Error("ORDER_ALREADY_CAPTURED"))

    const result = await confirmPayPalOrder("ORDER-CAP-2", { amount: 7.99, currency: "USD" })

    expect(result).toEqual({ outcome: "confirmed" })
  })

  it("no confirma mientras el estado no sea COMPLETED", async () => {
    mockVerify.mockResolvedValue({ status: "APPROVED", amount: 7.99, currency: "USD" })
    mockCapture.mockResolvedValue({ status: "APPROVED", id: "CAP-P" })

    const result = await confirmPayPalOrder("ORDER-CAP-3", { amount: 7.99, currency: "USD" })

    expect(result).toEqual({ outcome: "pending", status: "APPROVED" })
    expect(mockCapture).toHaveBeenCalledTimes(1)
  })

  it("devuelve mismatch si el importe/moneda no cuadran con el registro local", async () => {
    mockVerify.mockResolvedValue({ status: "COMPLETED", amount: 4.99, currency: "EUR" })

    const result = await confirmPayPalOrder("ORDER-CAP-4", { amount: 7.99, currency: "USD" })

    expect(result.outcome).toBe("mismatch")
    expect(mockCapture).not.toHaveBeenCalled()
  })

  it("un error de PayPal se convierte en paypal_error (nunca en éxito)", async () => {
    mockVerify.mockRejectedValue(new Error("network down"))

    const result = await confirmPayPalOrder("ORDER-CAP-5", { amount: 7.99, currency: "USD" })

    expect(result.outcome).toBe("paypal_error")
    expect(mockCapture).not.toHaveBeenCalled()
  })

  it("dos confirmaciones simultáneas del mismo orderId comparten un solo capturador", async () => {
    mockVerify
      .mockResolvedValueOnce({ status: "APPROVED", amount: 7.99, currency: "USD" })
      .mockResolvedValueOnce({ status: "COMPLETED", amount: 7.99, currency: "USD" })
    mockCapture.mockResolvedValue({ status: "COMPLETED", id: "CAP-RACE" })

    const [a, b] = await Promise.all([
      confirmPayPalOrder("ORDER-RACE", { amount: 7.99, currency: "USD" }),
      confirmPayPalOrder("ORDER-RACE", { amount: 7.99, currency: "USD" }),
    ])

    expect(a).toEqual({ outcome: "confirmed" })
    expect(b).toEqual({ outcome: "confirmed" })
    expect(mockCapture).toHaveBeenCalledTimes(1)
    expect(mockVerify).toHaveBeenCalledTimes(2)
  })
})
