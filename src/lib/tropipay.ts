import { createHmac, timingSafeEqual } from "crypto"
import { logger } from "@/lib/logger"

/**
 * TropiPay (tarjeta) — cliente mínimo y aislado.
 *
 * El SDK oficial (`sertropipay`) NO publica tipos y lee `process.env.TROPIPAY_*`
 * en el momento de importarse, asi que:
 * - se carga en tiempo de ejecucion (`import()` dinamico) para que el build de
 *   Next.js no dependa de las credenciales ni las empaquete en el cliente;
 * - toda la superficie que usamos vive aqui, con una forma estable de los
 *   datos (el SDK devuelve `{ success: { data } }` o `{ error }`).
 *
 * Variables de entorno (solo servidor):
 * - TROPIPAY_CLIENT_ID / TROPIPAY_CLIENT_SECRET (obligatorias para autorizar)
 * - TROPIPAY_SERVER (opcional; por defecto el entorno de desarrollo del SDK)
 * - TROPIPAY_SCOPE (opcional)
 * - TROPIPAY_WEBHOOK_SECRET (obligatoria para validar el webhook)
 */

export interface TropipayPaymentLink {
  shortUrl: string
  qrImage?: string
  id?: string
}

export function isTropipayConfigured(): boolean {
  return !!(process.env.TROPIPAY_CLIENT_ID && process.env.TROPIPAY_CLIENT_SECRET)
}

export function isTropipayWebhookConfigured(): boolean {
  return !!process.env.TROPIPAY_WEBHOOK_SECRET
}

/**
 * Extrae `shortUrl`/`qrImage` de la respuesta del SDK sin depender de la
 * forma exacta (el SDK anida los datos y los campos varian por version).
 *
 * Busca en profundidad por las claves conocidas (`data`, `success`,
 * `paymentCard`, `payment`, `result`) hasta encontrar el objeto con
 * `shortUrl`: asi funciona tanto con `{shortUrl}` como con
 * `{success:{data:{paymentCard:{shortUrl}}}}`.
 */
const LINK_CONTAINER_KEYS = ["data", "success", "paymentCard", "payment", "result"]

function findPaymentLink(value: unknown, depth = 0): TropipayPaymentLink | null {
  if (!value || typeof value !== "object" || depth > 5) return null
  const c = value as Record<string, unknown>
  if (typeof c.shortUrl === "string" && c.shortUrl.length > 0) {
    return {
      shortUrl: c.shortUrl,
      qrImage: typeof c.qrImage === "string" ? c.qrImage : undefined,
      id: typeof c.id === "string" ? c.id : undefined
    }
  }
  for (const key of LINK_CONTAINER_KEYS) {
    const found = findPaymentLink(c[key], depth + 1)
    if (found) return found
  }
  return null
}

function extractPaymentCard(data: unknown): TropipayPaymentLink | null {
  return findPaymentLink(data)
}

/**
 * Crea un "payment card" (paylink) en TropiPay y devuelve la URL de pago.
 *
 * `amountCents` va en centimos (799 = 7,99 EUR). Falla cerrado: si el SDK no
 * devuelve una URL de pago, se lanza un error y el llamante responde 502 sin
 * filtrar el cuerpo crudo del proveedor.
 */
export async function createTropipayPaymentLink(options: {
  reference: string
  concept: string
  description?: string
  amountCents: number
  currency?: string
  urlSuccess: string
  urlFailed: string
  urlNotification: string
  paymentMethods?: string[]
}): Promise<TropipayPaymentLink> {
  if (!isTropipayConfigured()) {
    throw new Error("TropiPay no configurado")
  }
  if (!Number.isInteger(options.amountCents) || options.amountCents <= 0) {
    throw new Error("Importe invalido")
  }

  // Carga perezosa: el SDK lee process.env al importarse. Se usa `import()`
  // dinámico (no `require`) para que el bundler lo trate como dependencia
  // externa y para que las pruebas puedan sustituirlo por un mock.
  const sdk = (await import("sertropipay")) as typeof import("sertropipay")
  const tpp = sdk.Tropipay.getInstance()

  await tpp.Authorize()

  const result = await tpp.CreatePaymentCard({
    reference: options.reference,
    concept: options.concept,
    description: options.description,
    amount: options.amountCents,
    currency: options.currency || "EUR",
    singleUse: true,
    urlSuccess: options.urlSuccess,
    urlFailed: options.urlFailed,
    urlNotification: options.urlNotification,
    // Métodos tomados del ejemplo oficial del SDK (`["EXT", "TPP"]`): añadir
    // códigos no documentados puede hacer que el proveedor rechace la tarjeta.
    paymentMethods: options.paymentMethods || ["EXT", "TPP"]
  })

  const link = extractPaymentCard(result)
  if (!link) {
    logger.error("TropiPay did not return a payment link", {
      hasError: Boolean(result?.error),
      errorType: result?.error ? typeof result.error : "none"
    })
    throw new Error("TropiPay no devolvio un enlace de pago")
  }
  return link
}

/**
 * Verifica la firma del webhook de TropiPay.
 *
 * La cabecera `x-tropipay-signature` es un HMAC-SHA256 hexadecimal del cuerpo
 * crudo con `TROPIPAY_WEBHOOK_SECRET`. Falla cerrado: sin secreto, sin firma o
 * con firma incorrecta el webhook NUNCA se procesa.
 */
export function verifyTropipayWebhookSignature(input: { rawBody: string; signature: string | null | undefined }): {
  ok: boolean
  reason?: string
} {
  const secret = process.env.TROPIPAY_WEBHOOK_SECRET
  if (!secret) return { ok: false, reason: "missing_config" }
  if (!input.signature) return { ok: false, reason: "missing_signature" }

  const expected = createHmac("sha256", secret).update(input.rawBody, "utf8").digest("hex")
  const received = input.signature.trim().toLowerCase()
  if (received.length !== expected.length) return { ok: false, reason: "invalid_signature" }

  const expectedBuf = Buffer.from(expected, "utf8")
  const receivedBuf = Buffer.from(received, "utf8")
  if (!timingSafeEqual(expectedBuf, receivedBuf)) return { ok: false, reason: "invalid_signature" }
  return { ok: true }
}

/** Extrae el estado de pago de un payload de TropiPay (varios formatos). */
export function extractTropipayStatus(payload: unknown): { status: string; amountCents?: number; reference?: string } {
  const root = (payload ?? {}) as Record<string, unknown>
  const data = (root.data ?? root) as Record<string, unknown>
  const statusCandidates = [
    data.status,
    (data.payment as Record<string, unknown>)?.status,
    data.state,
    root.status,
    root.state
  ]
  const status = statusCandidates.find((v): v is string => typeof v === "string" && v.length > 0) ?? ""
  const amountRaw = data.amount ?? (data.payment as Record<string, unknown>)?.amount ?? root.amount
  // El proveedor puede mandar el importe como número o como cadena ("750").
  // Se acepta la forma numérica; si no es un número válido, queda ausente y el
  // webhook falla cerrado (no activa).
  const amountNumber =
    typeof amountRaw === "number"
      ? amountRaw
      : typeof amountRaw === "string" && amountRaw.trim() !== ""
        ? Number(amountRaw)
        : NaN
  const amountCents = Number.isFinite(amountNumber) ? amountNumber : undefined
  const referenceCandidates = [data.reference, root.reference, data.orderId, root.orderId]
  const reference = referenceCandidates.find((v): v is string => typeof v === "string" && v.length > 0)
  return { status: status.toLowerCase(), amountCents, reference }
}

/**
 * Considera "pagado" cualquier estado de pago confirmado por el proveedor.
 *
 * ⚠️ `approved` queda EXCLUIDO a propósito: en otros proveedores (PayPal)
 * "aprobado" significa "autorizado, todavía sin cobrar" y activar con ese
 * estado fue el bug crítico que se corrigió en el hardening de pagos. El
 * vocabulario real de TropiPay se confirma en el smoke test con credenciales
 * (si el proveedor usara otra palabra, se añade aquí, nunca se elimina).
 */
export function isTropipayPaidStatus(status: string): boolean {
  const s = status.toLowerCase()
  return s === "paid" || s === "completed" || s === "confirmed" || s === "success"
}
