import { NextRequest } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { db } from "@/lib/db"
import { ok, error, unauthorized, serverError } from "@/lib/api-response"
import { validateCsrf } from "@/lib/csrf-middleware"
import { logger } from "@/lib/logger"
import {
  AlreadyActivatedError,
  claimPaymentCompletion,
  confirmPayPalOrder,
} from "@/lib/paypal-confirmation"

import { PACK_ANALYSES, getPack } from "@/lib/pricing"

export async function POST(req: NextRequest) {
  try {
    if (!validateCsrf(req)) return error("CSRF token inválido", 403)

    const session = await getServerSession(authOptions)
    if (!session?.user) return unauthorized()

    let body: unknown
    try {
      body = await req.json()
    } catch {
      return error("Cuerpo inválido")
    }

    const bodyData = body as { paypalOrderId?: string }
    const { paypalOrderId } = bodyData

    if (!paypalOrderId || typeof paypalOrderId !== "string") {
      return error("paypalOrderId requerido")
    }

    const payment = await db.payment.findUnique({
      where: { paypalOrderId: paypalOrderId },
      include: { user: true },
    })

    if (!payment) {
      return error("Pago no encontrado", 404)
    }

    if (payment.userId !== session.user.id && session.user.role !== "ADMIN") {
      return error("No autorizado", 403)
    }

    if (payment.status === "completed") {
      return ok({ alreadyCompleted: true })
    }

    // PHASE 2: verificar → (si APPROVED) capturar → re-verificar → exigir
    // COMPLETED + importe/moneda coincidentes con el registro local.
    const confirmation = await confirmPayPalOrder(paypalOrderId, {
      amount: payment.amount,
      currency: payment.currency,
    })

    logger.info("Payment verify result", {
      paypalOrderId,
      outcome: confirmation.outcome,
      paymentStatus: payment.status,
    })

    if (confirmation.outcome === "paypal_error") {
      return error("No se pudo verificar el estado del pago")
    }
    if (confirmation.outcome === "pending") {
      return ok({ completed: false, status: confirmation.status })
    }
    if (confirmation.outcome === "mismatch") {
      // Falla cerrada: importe/moneda discordantes → nada se activa.
      return error("El pago confirmado por PayPal no coincide con el importe del pedido", 400)
    }

    // Regalo: si esta orden pertenece a un GiftPack se activa SOLO el regalo.
    // El comprador no recibe pack ni suscripción (lo recibe el destinatario
    // cuando canjea el código).
    const gift = await db.giftPack.findUnique({ where: { paypalOrderId } })
    if (gift) {
      try {
        await db.$transaction(async (tx) => {
          await claimPaymentCompletion(tx, payment.id)
          await tx.giftPack.update({
            where: { id: gift.id },
            data: { status: "pending" },
          })
        })
      } catch (e) {
        if (e instanceof AlreadyActivatedError) return ok({ alreadyCompleted: true })
        throw e
      }
      const { createGiftNotification } = await import("@/lib/notifications")
      createGiftNotification(gift.buyerId, gift.giftCode, gift.analyses).catch((e) =>
        logger.error("Gift notif failed", { error: e instanceof Error ? e.message : String(e) })
      )
      logger.info("Gift activated after payment", { giftCode: gift.giftCode, paypalOrderId })
      return ok({ completed: true, giftCode: gift.giftCode, isGift: true })
    }

    const packDef = getPack(payment.plan)
    const isPack = Boolean(packDef)
    const amountUsd = payment.amount
    const cupRate = Number(process.env.NEXT_PUBLIC_CUP_FALLBACK) || 500

    try {
      await db.$transaction(async (tx) => {
        // Reclamo atómico: si otra solicitud (webhook) activó ya este pago,
        // count === 0 → revierte todo y no se duplica nada.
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
              status: "completed",
            },
          })
        } else if (payment.plan) {
          const isAnnual = payment.plan.endsWith("_ANNUAL")
          const periodEnd = new Date()
          periodEnd.setDate(periodEnd.getDate() + (isAnnual ? 365 : 30))

          await tx.user.update({
            where: { id: payment.userId },
            data: { plan: payment.plan },
          })

          await tx.subscription.create({
            data: {
              userId: payment.userId,
              provider: "paypal",
              paypalSubscriptionId: paypalOrderId,
              plan: payment.plan,
              status: "active",
              currentPeriodStart: new Date(),
              currentPeriodEnd: periodEnd,
            },
          })
        }
      })
    } catch (e) {
      if (e instanceof AlreadyActivatedError) return ok({ alreadyCompleted: true })
      throw e
    }

    return ok({ completed: true })
  } catch (e) {
    logger.error("Payment verify error", { error: e instanceof Error ? e.message : "Unknown" })
    return serverError(e)
  }
}
