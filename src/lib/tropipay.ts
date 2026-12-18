import { createHash, createHmac, timingSafeEqual } from "crypto"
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

/**
 * Verifica la firma `signatureV3` del payload de TropiPay (fallback).
 *
 * Según la documentación del proveedor, la firma puede venir dentro del propio
 * payload en el campo `signatureV3` (o `signature`) y se calcula como:
 *
 *     sha256(bankOrderCode + apiKey + sha1(apiSecret) + originalCurrencyAmount)
 *
 * donde `apiKey` = `TROPIPAY_CLIENT_ID` y `apiSecret` = `TROPIPAY_CLIENT_SECRET`.
 *
 * ⚠️ Esta firma **NO cubre el estado del evento**: protege el código de banco
 * y el importe, no el `transaction_completed`/`transaction_failed`. Por eso el
 * webhook la usa sólo como *fallback* (cuando no llega la cabecera HMAC, que sí
 * cubre todo el cuerpo) y, además, exige que el importe coincida con la orden.
 *
 * Se aceptan varias representaciones del importe (el proveedor puede mandar
 * céntimos enteros "750" o decimales "7.50") y del `sha1` (hex o base64) para
 * no depender de un formato único no verificado contra el proveedor real.
 */
export function verifyTropipaySignatureV3(input: {
  bankOrderCode: string | undefined
  originalCurrencyAmount: string | number | undefined
  signature: string | undefined
  apiKey?: string
  apiSecret?: string
}): { ok: boolean; reason?: string } {
  const apiKey = input.apiKey ?? process.env.TROPIPAY_CLIENT_ID
  const apiSecret = input.apiSecret ?? process.env.TROPIPAY_CLIENT_SECRET
  if (!apiKey || !apiSecret) return { ok: false, reason: "missing_config" }
  if (!input.signature) return { ok: false, reason: "missing_signature" }
  if (!input.bankOrderCode) return { ok: false, reason: "missing_signature" }

  const received = input.signature.trim().toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(received)) return { ok: false, reason: "invalid_signature" }

  const secretHashes = [
    createHash("sha1").update(apiSecret, "utf8").digest("hex"),
    createHash("sha1").update(apiSecret, "utf8").digest("base64")
  ]

  for (const secretHash of secretHashes) {
    for (const amount of amountCandidates(input.originalCurrencyAmount)) {
      const expected = createHash("sha256")
        .update(`${input.bankOrderCode}${apiKey}${secretHash}${amount}`, "utf8")
        .digest("hex")
      if (
        expected.length === received.length &&
        timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(received, "utf8"))
      ) {
        return { ok: true }
      }
    }
  }
  return { ok: false, reason: "invalid_signature" }
}

/** Representaciones plausibles del importe para el cálculo de `signatureV3`. */
function amountCandidates(value: string | number | undefined): string[] {
  if (value === undefined || value === null) return [""]
  const out: string[] = []
  const raw = String(value).trim()
  if (raw !== "") out.push(raw)
  const parsed = Number(raw)
  if (Number.isFinite(parsed)) {
    const cents = Math.round(parsed)
    const centsStr = String(cents)
    const twoDecimals = parsed.toFixed(2)
    if (!out.includes(centsStr)) out.push(centsStr)
    if (!out.includes(twoDecimals)) out.push(twoDecimals)
    // "750" puede venir en céntimos: 750 -> 7.50
    if (Number.isInteger(parsed) && parsed > 0) {
      const asDecimal = (parsed / 100).toFixed(2)
      if (!out.includes(asDecimal)) out.push(asDecimal)
    }
  }
  return out.length > 0 ? out : [""]
}

/**
 * Datos del evento de TropiPay extraídos del payload (tolerante a formatos).
 */
export interface TropipayEventData {
  /** Estado/evento detectado (minúsculas, tal cual lo manda el proveedor). */
  status: string
  /** Importe cobrado en céntimos (ausente si el payload no lo trae). */
  amountCents?: number
  /** Referencia del pago (la que enviamos = id de nuestro `Payment`). */
  reference?: string
  /** Código de banco del proveedor (participa en `signatureV3`). */
  bankOrderCode?: string
  /** Importe original tal como lo manda el proveedor (participa en `signatureV3`). */
  originalCurrencyAmount?: string | number
  /** Firma `signatureV3` del payload. */
  signatureV3?: string
  /** Firma `signature` alternativa del payload. */
  signature?: string
}

/**
 * Extrae el evento de pago de un payload de TropiPay (varios formatos).
 *
 * El proveedor notifica con nombres de evento propios (`transaction_completed`,
 * `transaction_failed`) que pueden venir en `event`/`eventType`/`type`, y el
 * estado "clásico" (`status`/`state`) en la raíz o en `data`. Se recogen TODOS
 * los candidatos y se decide con el más informativo:
 *
 * 1. si alguno es un evento de pago confirmado ⇒ ese (es lo que activa);
 * 2. si alguno es un evento de fallo ⇒ ese;
 * 3. si no, el primer candidato no vacío (p. ej. "pending").
 */
export function extractTropipayEvent(payload: unknown): TropipayEventData {
  const root = (payload ?? {}) as Record<string, unknown>
  const data = (root.data ?? root) as Record<string, unknown>
  const payment = (data.payment ?? root.payment ?? {}) as Record<string, unknown>

  const statusCandidates = [
    data.status,
    payment.status,
    data.state,
    payment.state,
    root.status,
    root.state,
    // Nombres de evento del proveedor (p. ej. "transaction_completed").
    data.eventType,
    root.eventType,
    data.event,
    root.event,
    data.eventName,
    root.eventName,
    data.type,
    root.type,
    data.notificationType,
    root.notificationType
  ]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.trim().toLowerCase())

  const paid = statusCandidates.find((s) => isTropipayPaidStatus(s))
  const failed = statusCandidates.find((s) => isTropipayFailedStatus(s))
  const status = paid ?? failed ?? statusCandidates[0] ?? ""

  const amountRaw = data.amount ?? payment.amount ?? root.amount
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

  const referenceCandidates = [
    data.reference,
    root.reference,
    data.orderId,
    root.orderId,
    data.bankOrderCode,
    root.bankOrderCode
  ]
  const reference = referenceCandidates.find((v): v is string => typeof v === "string" && v.length > 0)

  const bankOrderCodeCandidates = [data.bankOrderCode, root.bankOrderCode, data.orderCode, root.orderCode]
  const bankOrderCode = bankOrderCodeCandidates.find((v): v is string => typeof v === "string" && v.length > 0)

  const originalAmountCandidates = [data.originalCurrencyAmount, root.originalCurrencyAmount, data.amount, root.amount]
  const originalCurrencyAmount = originalAmountCandidates.find(
    (v) => typeof v === "number" || (typeof v === "string" && v.trim() !== "")
  ) as string | number | undefined

  const signatureV3Candidates = [data.signatureV3, root.signatureV3]
  const signatureV3 = signatureV3Candidates.find((v): v is string => typeof v === "string" && v.trim().length > 0)
  const signatureCandidates = [data.signature, root.signature]
  const signature = signatureCandidates.find((v): v is string => typeof v === "string" && v.trim().length > 0)

  return { status, amountCents, reference, bankOrderCode, originalCurrencyAmount, signatureV3, signature }
}

/** @deprecated usa `extractTropipayEvent` (mantiene el nombre anterior). */
export function extractTropipayStatus(payload: unknown): {
  status: string
  amountCents?: number
  reference?: string
} {
  const event = extractTropipayEvent(payload)
  return { status: event.status, amountCents: event.amountCents, reference: event.reference }
}

/** Normaliza un estado/evento: minúsculas y sin separadores. */
function normalizeStatus(status: string): string {
  return status.toLowerCase().replace(/[^a-z0-9]/g, "")
}

/**
 * Considera "pagado" cualquier estado de pago confirmado por el proveedor.
 *
 * El proveedor notifica con nombres de evento propios: `transaction_completed`
 * (y variantes `payment_completed`, `transaction_paid`, `transaction_successful`).
 * Se aceptan también los estados "clásicos" (`paid`, `completed`, `confirmed`,
 * `success`).
 *
 * ⚠️ `approved` queda EXCLUIDO a propósito: en otros proveedores (PayPal)
 * "aprobado" significa "autorizado, todavía sin cobrar" y activar con ese
 * estado fue el bug crítico que se corrigió en el hardening de pagos. El
 * vocabulario real de TropiPay se confirma en el smoke test con credenciales
 * (si el proveedor usara otra palabra, se añade aquí, nunca se elimina).
 */
export function isTropipayPaidStatus(status: string): boolean {
  const s = normalizeStatus(status)
  return (
    s === "paid" ||
    s === "completed" ||
    s === "confirmed" ||
    s === "success" ||
    s === "succeeded" ||
    s === "transactioncompleted" ||
    s === "paymentcompleted" ||
    s === "transactionpaid" ||
    s === "transactionsuccessful" ||
    s === "paymentpaid" ||
    s === "transactionapprovedandpaid"
  )
}

/**
 * Considera "fallido" un evento de pago rechazado o caducado.
 *
 * `transaction_failed` es el nombre de evento que manda el proveedor cuando el
 * pago NO se completó; debe quedar inequívocamente separado de los pagados.
 */
export function isTropipayFailedStatus(status: string): boolean {
  const s = normalizeStatus(status)
  return (
    s === "failed" ||
    s === "transactionfailed" ||
    s === "paymentfailed" ||
    s === "error" ||
    s === "declined" ||
    s === "rejected" ||
    s === "cancelled" ||
    s === "canceled" ||
    s === "expired" ||
    s === "refunded" ||
    s === "refund"
  )
}
