import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { ok, error, serverError } from "@/lib/api-response"
import { checkRateLimit } from "@/lib/rate-limit"
import { getClientIp } from "@/lib/client-ip"
import { logger } from "@/lib/logger"
import { AlreadyActivatedError, claimPaymentCompletion } from "@/lib/payment-claims"
import { DuplicateWebhookError, recordWebhookEvent } from "@/lib/webhook-log"
import { extractTropipayStatus, isTropipayPaidStatus, verifyTropipayWebhookSignature } from "@/lib/tropipay"

/** Tolerancia al comparar importes (0,05 EUR = 5 céntimos). */
const AMOUNT_EPSILON_CENTS = 5

/**
 * Webhook de TropiPay (tarjeta).
 *
 * - Verifica la firma `x-tropipay-signature` (HMAC-SHA256 hex del cuerpo crudo
 *   con `TROPIPAY_WEBHOOK_SECRET`) ANTES de mirar nada ⇒ falla cerrado.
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

    const signature = req.headers.get("x-tropipay-signature")
    const verified = verifyTropipayWebhookSignature({ rawBody, signature })
    if (!verified.ok) {
      if (verified.reason === "missing_config") {
        return error("Sistema de pagos no configurado. Contacta al soporte.", 503)
      }
      if (verified.reason === "missing_signature") {
        return error("Faltan headers de firma", 400)
      }
      return error("Firma inválida", 401)
    }

    let payload: unknown
    try {
      payload = JSON.parse(rawBody)
    } catch {
      return error("Cuerpo inválido")
    }

    const { status, amountCents, reference } = extractTropipayStatus(payload)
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

    const now = new Date()
    const periodEnd = new Date(now)
    periodEnd.setMonth(periodEnd.getMonth() + (payment.plan.endsWith("_ANNUAL") ? 12 : 1))

    try {
      await db.$transaction(async (tx) => {
        await claimPaymentCompletion(tx, payment.id)

        await tx.user.update({
          where: { id: payment.userId },
          data: { plan: payment.plan, trialEndsAt: null }
        })

        await tx.subscription.create({
          data: {
            userId: payment.userId,
            plan: payment.plan,
            provider: "tropipay",
            status: "active",
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd
          }
        })

        await recordWebhookEvent(tx, {
          provider: "tropipay",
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
