import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createHmac } from "crypto"

const mockAuthorize = vi.fn()
const mockCreatePaymentCard = vi.fn()

vi.mock("sertropipay", () => ({
  Tropipay: {
    getInstance: () => ({
      Authorize: mockAuthorize,
      CreatePaymentCard: mockCreatePaymentCard
    })
  }
}))

import {
  createTropipayPaymentLink,
  extractTropipayStatus,
  isTropipayConfigured,
  isTropipayPaidStatus,
  verifyTropipayWebhookSignature
} from "@/lib/tropipay"

const SECRET = "secret-de-prueba"

describe("tropipay — configuración", () => {
  const original = { ...process.env }
  afterEach(() => {
    process.env = { ...original }
  })

  it("no está configurado sin credenciales", () => {
    delete process.env.TROPIPAY_CLIENT_ID
    delete process.env.TROPIPAY_CLIENT_SECRET
    expect(isTropipayConfigured()).toBe(false)
  })

  it("está configurado con client id y secret", () => {
    process.env.TROPIPAY_CLIENT_ID = "id"
    process.env.TROPIPAY_CLIENT_SECRET = "secret"
    expect(isTropipayConfigured()).toBe(true)
  })
})

describe("tropipay — firma del webhook", () => {
  const original = { ...process.env }
  beforeEach(() => {
    process.env.TROPIPAY_WEBHOOK_SECRET = SECRET
  })
  afterEach(() => {
    process.env = { ...original }
  })

  it("acepta una firma válida", () => {
    const body = '{"status":"paid"}'
    const signature = createHmac("sha256", SECRET).update(body, "utf8").digest("hex")
    expect(verifyTropipayWebhookSignature({ rawBody: body, signature })).toEqual({ ok: true })
  })

  it("rechaza una firma incorrecta", () => {
    const result = verifyTropipayWebhookSignature({ rawBody: '{"a":1}', signature: "a".repeat(64) })
    expect(result.ok).toBe(false)
    expect(result.reason).toBe("invalid_signature")
  })

  it("rechaza una firma de otra longitud sin lanzar", () => {
    const result = verifyTropipayWebhookSignature({ rawBody: "x", signature: "abc" })
    expect(result.ok).toBe(false)
    expect(result.reason).toBe("invalid_signature")
  })

  it("distingue la firma ausente", () => {
    const result = verifyTropipayWebhookSignature({ rawBody: "x", signature: null })
    expect(result.reason).toBe("missing_signature")
  })

  it("falla cerrado sin secreto configurado", () => {
    delete process.env.TROPIPAY_WEBHOOK_SECRET
    const result = verifyTropipayWebhookSignature({ rawBody: "x", signature: "a".repeat(64) })
    expect(result.ok).toBe(false)
    expect(result.reason).toBe("missing_config")
  })
})

describe("tropipay — estado del pago", () => {
  it("extrae el estado de un payload plano", () => {
    expect(extractTropipayStatus({ status: "PAID", amount: 799 }).status).toBe("paid")
  })

  it("extrae el estado anidado en data.payment", () => {
    const result = extractTropipayStatus({ data: { payment: { status: "Completed", amount: 750 } } })
    expect(result.status).toBe("completed")
    expect(result.amountCents).toBe(750)
  })

  it("devuelve estado vacío si no hay ninguno", () => {
    expect(extractTropipayStatus({}).status).toBe("")
  })

  it("acepta el importe como cadena numérica", () => {
    const result = extractTropipayStatus({ status: "paid", amount: "750" })
    expect(result.amountCents).toBe(750)
  })

  it("degrada el importe no numérico a ausente (falla cerrada)", () => {
    expect(extractTropipayStatus({ status: "paid", amount: "no-es-un-numero" }).amountCents).toBeUndefined()
    expect(extractTropipayStatus({ status: "paid", amount: null }).amountCents).toBeUndefined()
  })

  it("reconoce los estados pagados", () => {
    expect(isTropipayPaidStatus("paid")).toBe(true)
    expect(isTropipayPaidStatus("completed")).toBe(true)
    // "approved" NO es un pago (mismo criterio que el hardening de PayPal:
    // aprobado ≠ cobrado ⇒ nunca activa).
    expect(isTropipayPaidStatus("approved")).toBe(false)
    expect(isTropipayPaidStatus("pending")).toBe(false)
    expect(isTropipayPaidStatus("")).toBe(false)
  })
})

describe("tropipay — creación del paylink", () => {
  const original = { ...process.env }
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.TROPIPAY_CLIENT_ID = "id"
    process.env.TROPIPAY_CLIENT_SECRET = "secret"
    mockAuthorize.mockResolvedValue({ access_token: "t" })
  })
  afterEach(() => {
    process.env = { ...original }
  })

  const opciones = {
    reference: "pay_1",
    concept: "Suscripción Premium",
    description: "Acceso a The Serene Lens",
    amountCents: 799,
    currency: "EUR",
    urlSuccess: "https://app.example/pricing/success",
    urlFailed: "https://app.example/pricing",
    urlNotification: "https://app.example/api/payments/webhook-tropipay"
  }

  it("devuelve la URL de pago y el QR", async () => {
    mockCreatePaymentCard.mockResolvedValue({
      success: { data: { id: "pc_1", shortUrl: "https://pay.tropipay/x", qrImage: "https://qr" } }
    })
    const link = await createTropipayPaymentLink(opciones)
    expect(link.shortUrl).toBe("https://pay.tropipay/x")
    expect(link.qrImage).toBe("https://qr")
    expect(link.id).toBe("pc_1")
    expect(mockCreatePaymentCard).toHaveBeenCalledWith(
      expect.objectContaining({ reference: "pay_1", amount: 799, currency: "EUR", singleUse: true })
    )
  })

  it("acepta la URL anidada en data.paymentCard", async () => {
    mockCreatePaymentCard.mockResolvedValue({
      success: { data: { paymentCard: { shortUrl: "https://pay.tropipay/y" } } }
    })
    const link = await createTropipayPaymentLink(opciones)
    expect(link.shortUrl).toBe("https://pay.tropipay/y")
  })

  it("falla si el proveedor no devuelve enlace", async () => {
    mockCreatePaymentCard.mockResolvedValue({ error: "boom" })
    await expect(createTropipayPaymentLink(opciones)).rejects.toThrow()
  })

  it("rechaza importes no válidos antes de llamar al SDK", async () => {
    await expect(createTropipayPaymentLink({ ...opciones, amountCents: 0 })).rejects.toThrow()
    expect(mockCreatePaymentCard).not.toHaveBeenCalled()
  })
})
