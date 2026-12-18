import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { ok, error, serverError } from "@/lib/api-response"
import { checkRateLimit } from "@/lib/rate-limit"
import { getClientIp } from "@/lib/client-ip"
import { logger } from "@/lib/logger"
import { AlreadyActivatedError } from "@/lib/payment-claims"
import { DuplicateWebhookError } from "@/lib/webhook-log"
import { activateTropipayPayment } from "@/lib/tropipay-activation"
import {
  extractTropipayEvent,
  isTropipayPaidStatus,
  verifyTropipaySignatureV3,
  verifyTropipayWebhookSignature
} from "@/lib/tropipay"

/** Tolerancia al comparar importes (0,05 EUR = 5 céntimos). */
const AMOUNT_EPSILON_CENTS = 5

/**
 * Webhook de TropiPay (tarjeta).
 *
 * - **Firma**: se aceptan las dos formas que documenta TropiPay.
 *   1. Cabecera `x-tropipay-signature` = HMAC-SHA256 hex del cuerpo crudo con
 *      `TROPIPAY_WEBHOOK_SECRET` (preferida: **cubre todo el cuerpo**).
 *   2. Campo `signatureV3` (o `signature`) en el propio payload =
 *      `sha256(bankOrderCode + apiKey + sha1(apiSecret) + originalCurrencyAmount)`
 *      (fallback: cubre referencia e importe, **no** el estado ⇒ ver nota de
 *      riesgo en `DOC-payments.md`).
 *   Falla cerrado en ambos casos: 503 sin configuración, 400 sin firma,
 *   401 firma inválida.
 * - **Estados**: el vocabulario real de TropiPay es `transaction_completed` /
 *   `transaction_failed` (se normalizan quitando separadores, así que
 *   `transaction_completed` ≡ `completed`). Sólo `COMPLETED` activa.
 * - La referencia que enviamos al crear el paylink es el id de nuestro
 *   `Payment`, así que el webhook sabe qué pedido activar.
 * - Compara el importe cobrado con el importe de la orden antes de activar.
 * - Activa el plan y crea la `Subscription` con el reclamo atómico
 *   (`claimPaymentCompletion`) y deja traza en `WebhookEvent` con índice único
 *   (anti-replay: un reenvío responde `duplicate`).
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req)
    const { allowed } = await checkRateLimit(`webhook-tropipay:${ip}`, 60, 60000)
    if (!allowed) return error("Demasiadas solicitudes", 429)

    const rawBody = await req.text()
    if (rawBody.length > 64 * 1024) return error("Cuerpo demasiado grande", 413)

    let payload: unknown
    try {
      payload = JSON.parse(rawBody)
    } catch {
      return error("Cuerpo inválido")
    }

    const event = extractTropipayEvent(payload)

    // ---- Firma (fail-closed) -------------------------------------------
    const headerSignature = req.headers.get("x-tropipay-signature")
    if (headerSignature) {
      const verified = verifyTropipayWebhookSignature({ rawBody, signature: headerSignature })
      if (!verified.ok) {
        if (verified.reason === "missing_config") {
          return error("Sistema de pagos no configurado. Contacta al soporte.", 503)
        }
        if (verified.reason === "missing_signature") {
          return error("Faltan headers de firma", 400)
        }
        return error("Firma inválida", 401)
      }
    } else {
      // Fallback: firma dentro del payload (`signatureV3` / `signature`).
      const payloadSignature = event.signatureV3 || event.signature
      if (!payloadSignature) return error("Faltan datos de firma", 400)

      const verified = verifyTropipaySignatureV3({
        bankOrderCode: event.bankOrderCode || event.reference || "",
        originalCurrencyAmount: event.originalCurrencyAmount,
        signature: payloadSignature
      })
      if (!verified.ok) {
        if (verified.reason === "missing_config") {
          return error("Sistema de pagos no configurado. Contacta al soporte.", 503)
        }
        if (verified.reason === "missing_signature") {
          return error("Faltan datos de firma", 400)
        }
        return error("Firma inválida", 401)
      }
      logger.info("TropiPay webhook verified with payload signature", {
        hasBankOrderCode: Boolean(event.bankOrderCode),
        method: event.signatureV3 ? "signatureV3" : "signature"
      })
    }

    const { status, amountCents, reference } = event
    if (!reference) return error("Falta la referencia del pago")

    if (!isTropipayPaidStatus(status)) {
      return ok({ received: true, verified: false, status: status || "unknown" })
    }

    const payment =
      (await db.payment.findUnique({ where: { id: reference } })) ??
      (await db.payment.findFirst({ where: { provider: "tropipay", remoteId: reference } }))

    if (!payment) return error("Pago no encontrado")
    // El webhook sólo puede activar pagos de TropiPay (defensa en profundidad:
    // una referencia válida firmada no debe tocar un pago de otro proveedor).
    if (payment.provider !== "tropipay") return error("Pago no encontrado")
    if (payment.status === "completed") return ok({ received: true, type: "plan" })

    // El importe cobrado debe coincidir con el de la orden (céntimos).
    // FALLA CERRADA: si el payload no trae importe (dato ausente) NO se activa.
    const expectedCents = Math.round(payment.amount * 100)
    if (typeof amountCents !== "number") {
      logger.warn("TropiPay amount missing", { paymentId: payment.id, expectedCents })
      return ok({ received: true, verified: false, reason: "amount" })
    }
    if (Math.abs(amountCents - expectedCents) > AMOUNT_EPSILON_CENTS) {
      logger.warn("TropiPay amount mismatch", {
        paymentId: payment.id,
        expectedCents,
        receivedCents: amountCents
      })
      return ok({ received: true, verified: false, reason: "amount" })
    }

    try {
      await db.$transaction(async (tx) => {
        await activateTropipayPayment(tx, {
          payment: { id: payment.id, userId: payment.userId, plan: payment.plan },
          eventType: reference,
          payload: rawBody.slice(0, 4000)
        })
      })
    } catch (e) {
      if (e instanceof AlreadyActivatedError || e instanceof DuplicateWebhookError) {
        return ok({ received: true, duplicate: true })
      }
      throw e
    }

    return ok({ received: true, type: "plan" })
  } catch (e) {
    const errMsg = e instanceof Error ? e.message : String(e)
    logger.error("TropiPay webhook error", { errorType: typeof e, error: errMsg })
    return serverError(e)
  }
}
