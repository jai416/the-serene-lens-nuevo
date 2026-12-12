import { NextRequest } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { db } from "@/lib/db"
import { ok, error, unauthorized, serverError, notFound } from "@/lib/api-response"
import { validateCsrf } from "@/lib/csrf-middleware"
import { checkRateLimit } from "@/lib/rate-limit"
import { getClientIp } from "@/lib/client-ip"
import { logger } from "@/lib/logger"
import { cancelPayPalSubscription, isPayPalSubscriptionId } from "@/lib/paypal"

/**
 * Cancelación de suscripción.
 *
 * Semántica (la misma que promete /terms §5 y §11):
 * - El acceso continúa hasta el final del período YA pagado (`currentPeriodEnd`).
 * - No se genera reembolso del período pagado.
 * - No se renueva ni se cobra nada más: la fila `Subscription` queda en
 *   `status: "cancelled"` y el cron `cleanup-trials` deja de contar renewal.
 *
 * Sobre la llamada a PayPal: en este proyecto el cobro es de pago ÚNICO
 * (`intent: CAPTURE`), no una suscripción recurrente de PayPal. Por eso
 * `Subscription.paypalSubscriptionId` guarda un ORDER id (17 caracteres
 * alfanuméricos, p. ej. `5X1234567890ABCDE`), no un id de suscripción
 * (`I-...`). Cancelar un order id contra `/v1/billing/subscriptions/{id}/cancel`
 * devolvería 404 y sería una falsa promesa.
 *
 * Por tanto:
 * - Si el id ES una suscripción real de PayPal (`I-...`) → se llama a la
 *   API de suscripciones y, si falla, NO se marca nada como cancelado
 *   (fallo cerrado: nunca anunciamos una cancelación que no ocurrió).
 * - Si es un pago único (order id) → no hay nada recurrente que cancelar en
 *   PayPal; la cancelación es local y así se le explica al usuario.
 */
export async function POST(req: NextRequest) {
  try {
    if (!validateCsrf(req)) return error("CSRF token inválido", 403)

    const session = await getServerSession(authOptions)
    if (!session?.user?.id) return unauthorized()

    const ip = getClientIp(req)
    const { allowed } = await checkRateLimit(`subscription:cancel:${session.user.id}:${ip}`, 5, 60 * 1000)
    if (!allowed) return error("Demasiadas solicitudes. Intenta de nuevo en un minuto.", 429)

    const userId = session.user.id

    // Suscripción activa del usuario (la más reciente).
    const subscription = await db.subscription.findFirst({
      where: { userId, status: "active" },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        plan: true,
        provider: true,
        status: true,
        paypalSubscriptionId: true,
        qvapayInvoiceId: true,
        currentPeriodEnd: true
      }
    })

    if (!subscription) {
      return notFound("No tienes una suscripción activa para cancelar")
    }

    // Si ya está cancelada, la operación es idempotente (no rompe nada).
    if (subscription.status === "cancelled") {
      return ok({
        cancelled: true,
        alreadyCancelled: true,
        plan: subscription.plan,
        provider: subscription.provider,
        accessUntil: subscription.currentPeriodEnd,
        paypalCancelled: false
      })
    }

    // Si el proveedor tiene una suscripción RECURRENTE real, la cancelamos en
    // PayPal. Cualquier fallo ⇒ no se toca la base de datos (fallo cerrado).
    let paypalCancelled = false
    if (subscription.provider === "paypal" && isPayPalSubscriptionId(subscription.paypalSubscriptionId)) {
      try {
        await cancelPayPalSubscription(subscription.paypalSubscriptionId as string)
        paypalCancelled = true
        logger.info("PayPal subscription cancelled via API", { subscriptionId: subscription.id })
      } catch (e) {
        logger.error("PayPal cancel failed, keeping subscription active", {
          subscriptionId: subscription.id,
          error: e instanceof Error ? e.message : String(e)
        })
        return error("No se pudo cancelar la suscripción en PayPal. Intenta de nuevo en unos minutos.", 502)
      }
    } else {
      logger.info("Local cancellation (one-time PayPal order, no recurring subscription)", {
        subscriptionId: subscription.id,
        provider: subscription.provider
      })
    }

    // Cancelación local: la fila queda `cancelled` conservando `currentPeriodEnd`
    // para que el acceso siga vigente hasta el final del período pagado.
    const updated = await db.subscription.updateMany({
      where: { id: subscription.id, userId, status: "active" },
      data: { status: "cancelled" }
    })

    if (updated.count === 0) {
      // Otra petición ganó la carrera: es idempotente y no es un error.
      const current = await db.subscription.findUnique({
        where: { id: subscription.id },
        select: { status: true, currentPeriodEnd: true }
      })
      return ok({
        cancelled: current?.status === "cancelled",
        alreadyCancelled: true,
        plan: subscription.plan,
        provider: subscription.provider,
        accessUntil: current?.currentPeriodEnd ?? subscription.currentPeriodEnd,
        paypalCancelled
      })
    }

    logger.info("Subscription cancelled", {
      subscriptionId: subscription.id,
      userId,
      provider: subscription.provider,
      accessUntil: subscription.currentPeriodEnd
    })

    return ok({
      cancelled: true,
      alreadyCancelled: false,
      plan: subscription.plan,
      provider: subscription.provider,
      accessUntil: subscription.currentPeriodEnd,
      paypalCancelled,
      message:
        "Suscripción cancelada. Conservas el acceso hasta el final del período pagado y no se realizará ningún cargo adicional."
    })
  } catch (e) {
    return serverError(e)
  }
}
