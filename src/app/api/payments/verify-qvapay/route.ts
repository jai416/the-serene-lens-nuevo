import { NextRequest } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { db } from "@/lib/db"
import { ok, error, unauthorized, serverError } from "@/lib/api-response"
import { logger } from "@/lib/logger"
import { validateCsrf } from "@/lib/csrf-middleware"
import { checkRateLimit } from "@/lib/rate-limit"
import { getClientIp } from "@/lib/client-ip"
import { getQvaPayTransaction } from "@/lib/qvapay"
import { AlreadyActivatedError, claimPaymentCompletion } from "@/lib/payment-claims"
import { PACK_ANALYSES, getPack } from "@/lib/pricing"

const AMOUNT_EPSILON = 0.005 // medio céntavo (misma tolerancia que el flujo PayPal)

/**
 * FASE B — Verificación del pago QvaPay desde la página de éxito
 * (redirect del checkout con `transaction_uuid` en la query).
 * Espejo de `/api/payments/verify` (PayPal): ownership, consulta directa a
 * QvaPay, importe/moneda, activación con reclamo atómico.
 */
export async function POST(req: NextRequest) {
  try {
    if (!validateCsrf(req)) return error("CSRF token inválido", 403)

    const session = await getServerSession(authOptions)
    if (!session?.user) return unauthorized()

    // Auditoría FASE C: esta ruta dispara una llamada a la API de QvaPay
    // por petición → rate-limit por usuario+IP (evita agotar cuotas/DoS
    // desde una sesión válida).
    const ip = getClientIp(req)
    const rl = await checkRateLimit(`payments:verify-qvapay:${session.user.id}:${ip}`, 10, 60000)
    if (!rl.allowed) {
      return error("Demasiadas solicitudes. Intenta de nuevo en un minuto.", 429)
    }

    let body: unknown
    try {
      body = await req.json()
    } catch {
      return error("Cuerpo inválido")
    }

    const { qvapayTransactionId } = body as { qvapayTransactionId?: string }
    if (!qvapayTransactionId || typeof qvapayTransactionId !== "string") {
      return error("qvapayTransactionId requerido")
    }

    const payment = await db.payment.findUnique({
      where: { qvapayId: qvapayTransactionId },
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

    // Consulta DIRECTA a QvaPay (fuente de verdad; el payload del redirect
    // no se confía).
    let transaction: { uuid: string; status: string; amount: number }
    try {
      transaction = await getQvaPayTransaction(qvapayTransactionId)
    } catch (e) {
      logger.error("QvaPay status check failed", {
        error: e instanceof Error ? e.message : "Unknown",
        transactionId: qvapayTransactionId,
      })
      return error("No se pudo verificar el estado del pago")
    }

    logger.info("QvaPay payment verify result", {
      transactionId: qvapayTransactionId,
      status: transaction.status,
      paymentStatus: payment.status,
    })

    if (transaction.status !== "paid") {
      return ok({ completed: false, status: transaction.status || "unknown" })
    }

    if (!(Math.abs(transaction.amount - payment.amount) <= AMOUNT_EPSILON)) {
      logger.error("QvaPay verify amount mismatch", {
        transactionId: qvapayTransactionId,
        expected: payment.amount,
        actual: transaction.amount,
      })
      return error("El pago confirmado por QvaPay no coincide con el importe del pedido", 400)
    }

    const packDef = getPack(payment.plan)
    const isPack = Boolean(packDef)
    const amountUsd = payment.amount
    const cupRate = Number(process.env.NEXT_PUBLIC_CUP_FALLBACK) || 500

    try {
      await db.$transaction(async (tx) => {
        // Reclamo atómico: si el webhook ya activó este pago, count === 0 →
        // revierte todo y no se duplica nada.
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
              provider: "qvapay",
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
    logger.error("QvaPay verify error", { error: e instanceof Error ? e.message : "Unknown" })
    return serverError(e)
  }
}
