import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { ok, error, serverError } from "@/lib/api-response"
import { handlePrismaError } from "@/lib/prisma-error"
import { getCUPRate } from "@/lib/cup-rate"
import { checkRateLimit } from "@/lib/rate-limit"
import { logger } from "@/lib/logger"
import { PACK_ANALYSES, getPack } from "@/lib/pricing"
import { getClientIp } from "@/lib/client-ip"
import { extractWebhookSignatureHeaders, verifyPayPalWebhookSignature } from "@/lib/paypal"
import {
  AlreadyActivatedError,
  claimGuideCompletion,
  claimPaymentCompletion,
  confirmPayPalOrder,
  parsePayPalWebhook,
  webhookDedupKey
} from "@/lib/paypal-confirmation"
import { DuplicateWebhookError, recordWebhookEvent } from "@/lib/webhook-log"

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req)
    const rl = await checkRateLimit(`webhook:${ip}`, 30, 60 * 1000)
    if (!rl.allowed) {
      return error("Demasiadas solicitudes", 429)
    }

    let body: unknown
    try {
      body = await req.json()
    } catch {
      return error("Cuerpo inválido")
    }

    // A2: verificación de firma ANTES de procesar nada. Un JSON bien
    // formado no basta: la firma se valida con el mecanismo oficial de
    // PayPal (verify-webhook-signature + PAYPAL_WEBHOOK_ID).
    const { values: signatureHeaders } = extractWebhookSignatureHeaders(req.headers)
    const signature = await verifyPayPalWebhookSignature(signatureHeaders, body)
    if (!signature.ok) {
      logger.warn("Webhook rejected: signature verification failed", {
        reason: signature.reason,
        detail: signature.detail
      })
      switch (signature.reason) {
        case "missing_headers":
          return error(signature.detail, 400)
        case "missing_config":
          return error(signature.detail, 503)
        case "invalid_signature":
          return error(signature.detail, 401)
        default:
          // Error/timeout del endpoint: PayPal reintentará la entrega.
          return error(signature.detail, 502)
      }
    }

    // Payload real de PayPal: `id` (WH-…, dedup), `event_type` y
    // `resource.id` (la orden). Legacy: body.eventType / body.id.
    const parsed = parsePayPalWebhook(body)
    const orderId = parsed.orderId
    const dedupKey = webhookDedupKey(parsed)

    logger.info("Webhook received", {
      orderId,
      eventId: parsed.eventId,
      eventType: parsed.eventType
    })

    if (!orderId || !dedupKey) {
      return error("orderId requerido")
    }

    // Deduplicación por ID de EVENTO (WH-…): los reintentos de PayPal del
    // mismo evento no repiten activaciones.
    const existingEvent = await db.webhookEvent.findFirst({
      where: { provider: "paypal", eventType: dedupKey, processedAt: { not: null } }
    })
    if (existingEvent) {
      logger.info("Webhook already processed, skipping", { dedupKey })
      return ok({ received: true, duplicate: true })
    }

    const guidePurchase = await db.digitalProductPurchase.findFirst({
      where: { paypalOrderId: orderId },
      include: { digitalProduct: true }
    })

    if (guidePurchase) {
      if (guidePurchase.status === "completed") {
        return ok({ received: true, type: "guide" })
      }

      const confirmation = await confirmPayPalOrder(orderId, {
        amount: guidePurchase.amount,
        currency: guidePurchase.currency
      })

      if (confirmation.outcome === "paypal_error") {
        return error("No se pudo verificar el pago con PayPal")
      }
      if (confirmation.outcome === "pending") {
        return ok({ received: true, verified: false, type: "guide" })
      }
      if (confirmation.outcome === "mismatch") {
        logger.error("Webhook guide amount/currency mismatch", {
          orderId,
          reason: confirmation.reason,
          detail: confirmation.detail
        })
        return ok({ received: true, verified: false, type: "guide", reason: confirmation.reason })
      }

      const downloadUrl = guidePurchase.digitalProduct?.fileUrl || ""

      try {
        await db.$transaction(async (tx) => {
          await claimGuideCompletion(tx, guidePurchase.id, downloadUrl)
          await recordWebhookEvent(tx, {
            provider: "paypal",
            eventType: dedupKey,
            payload: JSON.stringify(body)
          })
        })
      } catch (e) {
        if (e instanceof AlreadyActivatedError || e instanceof DuplicateWebhookError) {
          return ok({ received: true, duplicate: true })
        }
        throw e
      }

      logger.info("Guide purchase completed via webhook", { guideId: guidePurchase.digitalProductId })

      return ok({ received: true, verified: true, type: "guide" })
    }

    const payment = await db.payment.findUnique({
      where: { paypalOrderId: orderId },
      include: { user: true }
    })

    if (!payment) {
      return error("Pago no encontrado")
    }

    if (payment.status === "completed") {
      return ok({ received: true, type: "plan" })
    }

    // Nunca confiar en el payload: se verifica (y captura si hace falta)
    // contra la API de PayPal, exigiendo COMPLETED + importe/moneda.
    const confirmation = await confirmPayPalOrder(orderId, {
      amount: payment.amount,
      currency: payment.currency
    })

    if (confirmation.outcome === "paypal_error") {
      return error("No se pudo verificar el pago con PayPal")
    }
    if (confirmation.outcome === "pending") {
      return ok({ received: true, verified: false, type: "plan" })
    }
    if (confirmation.outcome === "mismatch") {
      logger.error("Webhook payment amount/currency mismatch", {
        orderId,
        reason: confirmation.reason,
        detail: confirmation.detail
      })
      return ok({ received: true, verified: false, type: "plan", reason: confirmation.reason })
    }

    // Regalo: esta orden pertenece a un GiftPack → solo se activa el regalo.
    // Sin este chequeo el flujo creaba un PurchasePack para el COMPRADOR
    // (el destinatario canjea después con su código).
    const gift = await db.giftPack.findUnique({ where: { paypalOrderId: orderId } })
    if (gift) {
      try {
        await db.$transaction(async (tx) => {
          await claimPaymentCompletion(tx, payment.id)
          await tx.giftPack.update({
            where: { id: gift.id },
            data: { status: "pending" }
          })
          await recordWebhookEvent(tx, {
            provider: "paypal",
            eventType: dedupKey,
            payload: JSON.stringify(body)
          })
        })
      } catch (e) {
        if (e instanceof AlreadyActivatedError || e instanceof DuplicateWebhookError) {
          return ok({ received: true, duplicate: true })
        }
        throw e
      }
      const { createGiftNotification } = await import("@/lib/notifications")
      createGiftNotification(gift.buyerId, gift.giftCode, gift.analyses).catch((e) =>
        logger.error("Gift notif failed", { error: e instanceof Error ? e.message : String(e) })
      )
      logger.info("Gift activated via webhook", { giftCode: gift.giftCode, orderId })
      return ok({ received: true, verified: true, type: "gift" })
    }

    const packDef = getPack(payment.plan)
    const isPack = Boolean(packDef)
    const amountUsd = payment.amount
    let cupRate = 500
    try {
      cupRate = await getCUPRate()
    } catch {
      logger.warn("CUP rate failed in webhook, using default")
    }

    try {
      await db.$transaction(async (tx) => {
        // Reclamo atómico pending → completed: verify y webhook (o dos
        // entregas simultáneas) no pueden activar dos veces el mismo pago.
        await claimPaymentCompletion(tx, payment.id)

        if (isPack && packDef) {
          const analyses = packDef.analyses || PACK_ANALYSES[payment.plan] || 0
          await tx.purchasePack.create({
            data: {
              userId: payment.userId,
              packType: payment.plan,
              provider: "paypal",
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
              provider: "paypal",
              paypalSubscriptionId: orderId,
              plan: payment.plan,
              status: "active",
              currentPeriodStart: new Date(),
              currentPeriodEnd: periodEnd
            }
          })
        }

        await recordWebhookEvent(tx, {
          provider: "paypal",
          eventType: dedupKey,
          payload: JSON.stringify(body)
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
    const prismaRes = handlePrismaError(e)
    if (prismaRes) return prismaRes

    logger.error("Webhook error", { error: e instanceof Error ? e.message : "Unknown" })
    return serverError(e)
  }
}
