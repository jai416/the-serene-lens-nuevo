/**
 * PHASE 2 — Confirmación de pagos PayPal.
 *
 * Módulo compartido por `/payments/verify`, `/payments/webhook` y
 * `/payments/verify-guide` para que las tres rutas sigan EXACTAMENTE el mismo
 * protocolo:
 *
 *  1. Consultar el estado real a PayPal (nunca confiar en el payload).
 *  2. `APPROVED` **no** activa: se captura (`capturePayPalOrder`) y se vuelve
 *     a consultar; solo `COMPLETED` confirmado por PayPal activa.
 *  3. Validar importe y moneda contra el registro local antes de activar
 *     (tolerancia de medio céntavo = comparación por céntimos) y fallar
 *     cerrado ante datos ausentes o discrepantes.
 *  4. Idempotencia: las llamadas simultáneas del mismo pedido comparten una
 *     única confirmación en proceso (un solo capturador) y la activación queda
 *     protegida por un reclamo atómico en BD (pending → completed).
 *
 * Sin I/O propia: solo delega en `@/lib/paypal` (mockeable en tests).
 */
import { capturePayPalOrder, verifyPayPalOrder } from "@/lib/paypal"
import { logger } from "@/lib/logger"

/**
 * Diferencia máxima aceptada entre el importe local y el de PayPal.
 * Medio céntavo: suficiente para ruido de punto flotante, insuficiente para
 * aceptar un pago parcial (que se desvía céntimos o dólares enteros).
 */
export const AMOUNT_EPSILON = 0.005

export type ExpectedAmount = {
  amount: number
  currency?: string | null
}

export type ConfirmationResult =
  | { outcome: "confirmed" }
  | { outcome: "pending"; status: string }
  | { outcome: "mismatch"; reason: "amount" | "currency" | "missing_data"; detail: string }
  | { outcome: "paypal_error"; detail: string }

type ValidationResult =
  | { ok: true }
  | { ok: false; reason: "amount" | "currency" | "missing_data"; detail: string }

/**
 * Compara el importe/moneda que PayPal confirma contra el registro local.
 * Falla cerrado: importe ausente/cero/no numérico o moneda ausente → rechazo.
 */
export function validateConfirmedAmount(
  expected: ExpectedAmount,
  actual: { amount: number; currency?: string | null }
): ValidationResult {
  if (!Number.isFinite(expected.amount)) {
    return { ok: false, reason: "missing_data", detail: "El pago local no tiene importe válido" }
  }
  if (!Number.isFinite(actual.amount) || actual.amount <= 0) {
    return { ok: false, reason: "missing_data", detail: "PayPal no devolvió un importe válido" }
  }
  if (Math.abs(actual.amount - expected.amount) > AMOUNT_EPSILON) {
    return {
      ok: false,
      reason: "amount",
      detail: `Importe discordante: esperado ${expected.amount}, confirmado ${actual.amount}`,
    }
  }

  const expectedCurrency = (expected.currency || "USD").toUpperCase()
  const actualCurrency = actual.currency ? actual.currency.toUpperCase() : null
  if (!actualCurrency) {
    return { ok: false, reason: "missing_data", detail: "PayPal no devolvió la moneda" }
  }
  if (actualCurrency !== expectedCurrency) {
    return {
      ok: false,
      reason: "currency",
      detail: `Moneda discordante: esperada ${expectedCurrency}, confirmada ${actualCurrency}`,
    }
  }
  return { ok: true }
}

/**
 * Confirmación en curso por orderId. Las llamadas simultáneas (verify +
 * webhook, o dos tabs del usuario) comparten la misma promesa: se verifica y
 * captura UNA sola vez y todas reciben el mismo resultado.
 */
const inflightConfirmations = new Map<string, Promise<ConfirmationResult>>()

export function confirmPayPalOrder(orderId: string, expected: ExpectedAmount): Promise<ConfirmationResult> {
  const inflight = inflightConfirmations.get(orderId)
  if (inflight) return inflight

  const run = runConfirmation(orderId, expected).finally(() => {
    inflightConfirmations.delete(orderId)
  })
  inflightConfirmations.set(orderId, run)
  return run
}

async function runConfirmation(orderId: string, expected: ExpectedAmount): Promise<ConfirmationResult> {
  let current: { status: string; amount: number; currency?: string | null }
  try {
    current = await verifyPayPalOrder(orderId)
  } catch (e) {
    logger.error("PayPal confirmation: verify failed", {
      orderId,
      error: e instanceof Error ? e.message : "unknown",
    })
    return { outcome: "paypal_error", detail: "No se pudo verificar el estado del pago con PayPal" }
  }

  if (current.status === "APPROVED") {
    // APPROVED NO es un pago: con intent CAPTURE hay que capturar y
    // re-consultar. Solo activamos si PayPal confirma COMPLETED.
    try {
      await capturePayPalOrder(orderId)
    } catch (e) {
      // Carrera válida: otra solicitud pudo haber capturado ya
      // (PayPal responde ORDER_ALREADY_CAPTURED). La re-consulta decide.
      logger.warn("PayPal capture attempt failed, re-verifying", {
        orderId,
        error: e instanceof Error ? e.message : "unknown",
      })
    }
    try {
      current = await verifyPayPalOrder(orderId)
    } catch (e) {
      logger.error("PayPal confirmation: re-verify after capture failed", {
        orderId,
        error: e instanceof Error ? e.message : "unknown",
      })
      return { outcome: "paypal_error", detail: "No se pudo confirmar la captura del pago con PayPal" }
    }
  }

  if (current.status !== "COMPLETED") {
    return { outcome: "pending", status: current.status || "unknown" }
  }

  const validation = validateConfirmedAmount(expected, {
    amount: current.amount,
    currency: current.currency ?? null,
  })
  if (!validation.ok) {
    logger.error("PayPal confirmation: amount/currency mismatch", {
      orderId,
      reason: validation.reason,
      detail: validation.detail,
    })
    return { outcome: "mismatch", reason: validation.reason, detail: validation.detail }
  }

  return { outcome: "confirmed" }
}

/* ------------------------------------------------------------------ */
/* Parsing del payload real de webhook                                  */
/* ------------------------------------------------------------------ */

export type ParsedPayPalWebhook = {
  /** ID de la ORDEN de PayPal (para localizar el pago en BD). */
  orderId: string | null
  /** ID del EVENTO (WH-…, para deduplicar). En legacy coincide con orderId. */
  eventId: string | null
  /** `event_type` real de PayPal (null en payloads legacy). */
  eventType: string | null
}

/**
 * Interpreta el formato real de los webhooks de PayPal
 * (`id` = WH-…, `event_type`, `resource.id`) y conserva compatibilidad con
 * los payloads legacy (`body.eventType` / `body.id` como orderId).
 */
export function parsePayPalWebhook(body: unknown): ParsedPayPalWebhook {
  if (!body || typeof body !== "object") {
    return { orderId: null, eventId: null, eventType: null }
  }
  const b = body as Record<string, unknown>

  const eventId = typeof b.id === "string" ? b.id : null
  const eventType = typeof b.event_type === "string" ? b.event_type : null

  const resource = b.resource && typeof b.resource === "object"
    ? (b.resource as Record<string, unknown>)
    : null
  const resourceId = resource && typeof resource.id === "string" ? resource.id : null

  // PAYMENT.CAPTURE.*: resource.id es el CAP-…; la orden está en
  // supplementary_data.related_ids.order_id.
  let relatedOrderId: string | null = null
  if (resource) {
    const supplementary = resource.supplementary_data
    const related = supplementary && typeof supplementary === "object"
      ? (supplementary as Record<string, unknown>).related_ids
      : null
    const candidate = related && typeof related === "object"
      ? (related as Record<string, unknown>).order_id
      : null
    if (typeof candidate === "string") relatedOrderId = candidate
  }

  if (eventType) {
    let orderId: string | null = null
    if (eventType.startsWith("CHECKOUT.ORDER.") && resourceId) {
      orderId = resourceId
    } else if (relatedOrderId) {
      orderId = relatedOrderId
    } else if (resourceId) {
      orderId = resourceId
    }
    // Sin dónde localizar la orden → null (no confiar en el payload).
    return { orderId, eventId, eventType }
  }

  // Compatibilidad legacy: se usaba body.eventType (o body.id) como orderId.
  const legacyType = typeof b.eventType === "string" ? b.eventType : null
  return { orderId: legacyType ?? eventId, eventId, eventType: null }
}

/** Clave de deduplicación: el evento WH-… de PayPal; en legacy, el orderId. */
export function webhookDedupKey(parsed: ParsedPayPalWebhook): string | null {
  return parsed.eventId ?? parsed.orderId
}

/* ------------------------------------------------------------------ */
/* Reclamo atómico de activación (idempotencia)                        */
/* ------------------------------------------------------------------ */

// FASE B: los reclamos viven en `payment-claims.ts` (compartido con el
// flujo QvaPay); se re-exportan aquí para no romper los importadores
// existentes de PHASE 2.
export { AlreadyActivatedError, claimPaymentCompletion, claimGuideCompletion } from "@/lib/payment-claims"
