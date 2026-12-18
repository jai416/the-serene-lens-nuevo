import { NextRequest } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { db } from "@/lib/db"
import { ok, error, unauthorized } from "@/lib/api-response"
import { logger } from "@/lib/logger"
import { validateCsrf } from "@/lib/csrf-middleware"
import { checkRateLimit } from "@/lib/rate-limit"
import { getClientIp } from "@/lib/client-ip"

/**
 * TropiPay — confirmación del pago desde la página de éxito.
 *
 * El redirect de TropiPay vuelve a `{APP_URL}/pricing/success?provider=tropipay&token={paymentId}`
 * (el `token` es el **id del pago local**, no un id de orden de PayPal).
 *
 * A diferencia de PayPal/QvaPay, el SDK `sertropipay` **no expone** ninguna consulta del estado de
 * una payment card ⇒ esta ruta **no puede confirmar el pago por sí misma**. Es de **solo lectura**:
 * informa si el webhook ya activó el plan (`completed`) o si sigue pendiente (`pending`).
 *
 * 🔒 NUNCA activa un plan aquí: la activación ocurre exclusivamente en el webhook firmado
 * (`/api/payments/webhook-tropipay`), con verificación de estado e importe exactos. Esta ruta
 * existe para que la página de éxito **no muestre un falso error** ni un falso éxito.
 */
export async function POST(req: NextRequest) {
  try {
    if (!validateCsrf(req)) return error("CSRF token inválido", 403)

    const session = await getServerSession(authOptions)
    if (!session?.user) return unauthorized()

    // Rate-limit por usuario+IP: es una ruta de la página de éxito (se puede
    // recargar en bucle) y no debe abusarse.
    const ip = getClientIp(req)
    const rl = await checkRateLimit(`payments:verify-tropipay:${session.user.id}:${ip}`, 10, 60000)
    if (!rl.allowed) {
      return error("Demasiadas solicitudes. Intenta de nuevo en un minuto.", 429)
    }

    let body: unknown
    try {
      body = await req.json()
    } catch {
      return error("Cuerpo inválido")
    }

    const { paymentId } = body as { paymentId?: string }
    if (!paymentId || typeof paymentId !== "string") {
      return error("paymentId requerido")
    }

    const payment = await db.payment.findUnique({
      where: { id: paymentId },
      include: { user: true }
    })

    // Sólo pagos de TropiPay: esta ruta no sirve para los demás proveedores.
    if (!payment || payment.provider !== "tropipay") {
      return error("Pago no encontrado", 404)
    }

    if (payment.userId !== session.user.id && session.user.role !== "ADMIN") {
      return error("No autorizado", 403)
    }

    if (payment.status === "completed") {
      logger.info("TropiPay payment already completed", {
        paymentId: payment.id,
        plan: payment.plan
      })
      return ok({ completed: true, alreadyCompleted: true, plan: payment.plan })
    }

    // El webhook todavía no ha activado el pago: se informa del estado real
    // (nunca "confirmado" sin confirmación del servidor).
    logger.info("TropiPay payment still pending", {
      paymentId: payment.id,
      status: payment.status
    })
    return ok({ completed: false, status: payment.status, plan: payment.plan })
  } catch (e) {
    logger.error("TropiPay verify error", { error: e instanceof Error ? e.message : "Unknown" })
    return error("No se pudo verificar el pago")
  }
}
