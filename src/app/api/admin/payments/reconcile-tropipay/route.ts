import { NextRequest } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { db } from "@/lib/db"
import { ok, error, unauthorized, forbidden, notFound, serverError } from "@/lib/api-response"
import { checkRateLimit } from "@/lib/rate-limit"
import { getClientIp } from "@/lib/client-ip"
import { validateCsrf } from "@/lib/csrf-middleware"
import { logger } from "@/lib/logger"
import { z } from "zod"
import { AlreadyActivatedError } from "@/lib/payment-claims"
import { DuplicateWebhookError } from "@/lib/webhook-log"
import { activateTropipayPayment } from "@/lib/tropipay-activation"

const reconcileSchema = z
  .object({
    /** Id del pago local (`Payment.id`) — es la `reference` que enviamos a TropiPay. */
    paymentId: z.string().min(1).optional(),
    /** Id de la payment card de TropiPay (`remoteId`), por si el admin copió ese. */
    reference: z.string().min(1).optional(),
    /** Confirmación explícita del admin: el pago se recibió en el panel de TropiPay. */
    confirmed: z.literal(true),
    /** Nota opcional para la auditoría. */
    note: z.string().max(500).optional()
  })
  .refine((v) => Boolean(v.paymentId || v.reference), {
    message: "Indica el paymentId o la reference del pago"
  })

/**
 * Reconciliación manual de pagos de TropiPay ("botón de emergencia").
 *
 * TropiPay **no expone consulta de estado** de una payment card ⇒ si el
 * webhook se pierde, el pago queda huérfano y no hay forma automática de
 * activarlo. Esta ruta permite al ADMIN forzar la activación tras comprobar
 * **manualmente en el panel de TropiPay** que el dinero entró.
 *
 * Salvaguardas:
 * - Sólo ADMIN (sesión) + CSRF + rate-limit.
 * - Exige `confirmed: true` explícito (no se activa por accidente).
 * - Reclamo atómico (`claimPaymentCompletion`) ⇒ nunca activa dos veces.
 * - Queda traza en `WebhookEvent` y en `AuditLog`.
 * - No mueve dinero: sólo marca el pago como cobrado en nuestro sistema.
 */
export async function POST(req: NextRequest) {
  try {
    if (!validateCsrf(req)) return error("CSRF token inválido", 403)

    const session = await getServerSession(authOptions)
    if (!session?.user) return unauthorized()
    if (session.user.role !== "ADMIN") return forbidden("Solo un administrador puede reconciliar pagos")

    const ip = getClientIp(req)
    const { allowed } = await checkRateLimit(`admin:payments:reconcile:${session.user.id}`, 10, 60000)
    if (!allowed) return error("Demasiadas solicitudes", 429)

    let body: unknown
    try {
      body = await req.json()
    } catch {
      return error("Cuerpo inválido")
    }

    const parsed = reconcileSchema.safeParse(body)
    if (!parsed.success) {
      return error(parsed.error.issues.map((i) => i.message).join(", "), 400)
    }

    const { paymentId, reference, confirmed, note } = parsed.data

    const payment = paymentId
      ? await db.payment.findUnique({ where: { id: paymentId } })
      : await db.payment.findFirst({ where: { provider: "tropipay", remoteId: reference } })

    if (!payment) return notFound("Pago no encontrado")
    if (payment.provider !== "tropipay") {
      return error("El pago no pertenece a TropiPay", 400)
    }
    if (payment.status === "completed") {
      return ok({ reconciled: true, alreadyCompleted: true, paymentId: payment.id, plan: payment.plan })
    }

    try {
      const result = await db.$transaction(async (tx) => {
        const activated = await activateTropipayPayment(tx, {
          payment: { id: payment.id, userId: payment.userId, plan: payment.plan },
          eventType: `manual-reconcile:${payment.id}`,
          payload: JSON.stringify({
            source: "admin-reconcile",
            adminId: session.user.id,
            note: note || null,
            confirmedAt: new Date().toISOString()
          })
        })

        await tx.auditLog.create({
          data: {
            userId: session.user.id,
            action: "payment.reconcile.tropipay",
            targetId: payment.id,
            targetType: "Payment",
            details: JSON.stringify({
              plan: payment.plan,
              amount: payment.amount,
              currency: payment.currency,
              note: note || null
            }),
            ip,
            userAgent: req.headers.get("user-agent") || undefined
          }
        })

        return activated
      })

      logger.info("TropiPay payment reconciled by admin", {
        paymentId: payment.id,
        plan: payment.plan,
        adminId: session.user.id
      })

      return ok({
        reconciled: true,
        paymentId: payment.id,
        plan: payment.plan,
        periodEnd: result.periodEnd,
        confirmed
      })
    } catch (e) {
      if (e instanceof AlreadyActivatedError || e instanceof DuplicateWebhookError) {
        return ok({ reconciled: true, alreadyCompleted: true, paymentId: payment.id, plan: payment.plan })
      }
      throw e
    }
  } catch (e) {
    const errMsg = e instanceof Error ? e.message : String(e)
    logger.error("TropiPay reconcile error", { errorType: typeof e, error: errMsg })
    return serverError(e)
  }
}
