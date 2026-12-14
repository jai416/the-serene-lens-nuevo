import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { ok, error, serverError } from "@/lib/api-response"
import { handlePrismaError } from "@/lib/prisma-error"
import { getCUPRate } from "@/lib/cup-rate"
import { checkRateLimit } from "@/lib/rate-limit"
import { logger } from "@/lib/logger"
import { PACK_ANALYSES, getPack } from "@/lib/pricing"
import { getClientIp } from "@/lib/client-ip"
import { getQvaPayTransaction, isQvapayConfigured, verifyQvaPayWebhookSignature } from "@/lib/qvapay"
import { AlreadyActivatedError, claimPaymentCompletion } from "@/lib/payment-claims"
import { DuplicateWebhookError, recordWebhookEvent } from "@/lib/webhook-log"

const AMOUNT_EPSILON = 0.005 // medio céntavo (misma tolerancia que el flujo PayPal)

/**
 * FASE B — Webhook de QvaPay (facturas pagadas).
 *
 * 1. Firma HMAC-SHA256 verificada ANTES de procesar (fail-closed).
 * 2. Dedup por `transaction_uuid` en `webhookEvent` (provider "qvapay").
 * 3. El pago se confirma con una consulta DIRECTA a QvaPay
 *    (`POST /v2/transactions/:uuid` → status "paid"): el payload no se da
 *    por bueno.
 * 4. Importe validado contra el registro local (medio céntavo).
 * 5. Activación con reclamo atómico pending → completed (verify/webhook
 *    simultáneos no activan dos veces).
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req)
    const rl = await checkRateLimit(`webhook-qvapay:${ip}`, 30, 60 * 1000)
    if (!rl.allowed) {
      return error("Demasiadas solicitudes", 429)
    }

    const rawBody = await req.text()

    // Tope de tamaño (auditoría FASE C): los webhooks de QvaPay son JSON
    // pequeño; un cuerpo enorme es un intento de agotar memoria. Se rechaza
    // ANTES de firmar o procesar nada.
    if (rawBody.length > 64 * 1024) {
      return error("Cuerpo demasiado grande", 413)
    }

    // Firma ANTES de procesar nada (no se confía en el JSON por estructura).
    if (!isQvapayConfigured()) {
      return error("Webhook no verificable: QvaPay no está configurado", 503)
    }
    // await: la función real es síncrona; el await es inocuo y permite que
    // los tests la mockeen como promesa.
    const signature = await verifyQvaPayWebhookSignature({
      rawBody,
      signature: req.headers.get("x-qvapay-signature"),
      timestamp: req.headers.get("x-qvapay-timestamp")
    })
    if (!signature.ok) {
      logger.warn("QvaPay webhook rejected: signature verification failed", {
        reason: signature.reason,
        detail: signature.detail
      })
      switch (signature.reason) {
        case "missing_headers":
          return error(signature.detail, 400)
        case "missing_config":
          return error(signature.detail, 503)
        default:
          // firma inválida o timestamp fuera de ventana (replay)
          return error(signature.detail, 401)
      }
    }

    let body: unknown
    try {
      body = JSON.parse(rawBody)
    } catch {
      return error("Cuerpo inválido")
    }

    const orderId = (body as { transaction_uuid?: unknown })?.transaction_uuid
    if (!orderId || typeof orderId !== "string") {
      return error("transaction_uuid requerido")
    }

    logger.info("QvaPay webhook received", { transactionUuid: orderId })

    // Deduplicación por ID de transacción de QvaPay.
    const existingEvent = await db.webhookEvent.findFirst({
      where: { provider: "qvapay", eventType: orderId, processedAt: { not: null } }
    })
    if (existingEvent) {
      logger.info("QvaPay webhook already processed, skipping", { transactionUuid: orderId })
      return ok({ received: true, duplicate: true })
    }

    const payment = await db.payment.findUnique({
      where: { qvapayId: orderId }
    })

    if (!payment) {
      return error("Pago no encontrado")
    }

    if (payment.status === "completed") {
      return ok({ received: true, type: "plan" })
    }

    // Consulta DIRECTA a QvaPay: el estado del payload no se confía.
    let transaction: { uuid: string; status: string; amount: number }
    try {
      transaction = await getQvaPayTransaction(orderId)
    } catch {
      return error("No se pudo verificar el pago con QvaPay")
    }

    if (transaction.status !== "paid") {
      return ok({ received: true, verified: false, type: "plan", status: transaction.status })
    }

    if (!(Math.abs(transaction.amount - payment.amount) <= AMOUNT_EPSILON)) {
      logger.error("QvaPay webhook amount mismatch", {
        transactionUuid: orderId,
        expected: payment.amount,
        actual: transaction.amount
      })
      return ok({ received: true, verified: false, type: "plan", reason: "amount" })
    }

    const packDef = getPack(payment.plan)
    const isPack = Boolean(packDef)
    const amountUsd = payment.amount
    let cupRate = 500
    try {
      cupRate = await getCUPRate()
    } catch {
      logger.warn("CUP rate failed in qvapay webhook, using default")
    }

    try {
      await db.$transaction(async (tx) => {
        // Reclamo atómico pending → completed: sin activaciones dobles.
        await claimPaymentCompletion(tx, payment.id)

        if (isPack && packDef) {
          const analyses = packDef.analyses || PACK_ANALYSES[payment.plan] || 0
          await tx.purchasePack.create({
            data: {
              userId: payment.userId,
              packType: payment.plan,
              provider: "qvapay",
              amountUsd,
              amountCup: amountUsd * cupRate,
              analyses,
              status: "completed"
            }
          })
        } else if (payment.plan) {
          await tx.user.update({
            where: { id: payment.userId },
            data: { plan: payment.plan }
          })

          const isAnnual = payment.plan.endsWith("_ANNUAL")
          const periodEnd = new Date()
          periodEnd.setDate(periodEnd.getDate() + (isAnnual ? 365 : 30))

          await tx.subscription.create({
            data: {
              userId: payment.userId,
              provider: "qvapay",
              plan: payment.plan,
              status: "active",
              currentPeriodStart: new Date(),
              currentPeriodEnd: periodEnd
            }
          })
        }

        await recordWebhookEvent(tx, {
          provider: "qvapay",
          eventType: orderId,
          // Auditoría FASE C: traza acotada (el cuerpo completo no aporta
          // y un payload enorme no debe persistirse).
          payload: rawBody.slice(0, 4000)
        })
      })
    } catch (e) {
      if (e instanceof AlreadyActivatedError || e instanceof DuplicateWebhookError) {
        return ok({ received: true, duplicate: true })
      }
      throw e
    }

    logger.info("QvaPay payment activated via webhook", { transactionUuid: orderId, plan: payment.plan })

    return ok({ received: true, type: "plan" })
  } catch (e) {
    const prismaRes = handlePrismaError(e)
    if (prismaRes) return prismaRes

    logger.error("QvaPay webhook error", { error: e instanceof Error ? e.message : "Unknown" })
    return serverError(e)
  }
}
