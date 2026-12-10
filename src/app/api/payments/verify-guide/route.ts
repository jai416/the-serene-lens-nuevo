import { NextRequest } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { db } from "@/lib/db"
import { ok, error, unauthorized, forbidden, serverError } from "@/lib/api-response"
import { logger } from "@/lib/logger"
import { validateCsrf } from "@/lib/csrf-middleware"
import {
  AlreadyActivatedError,
  claimGuideCompletion,
  confirmPayPalOrder,
} from "@/lib/paypal-confirmation"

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

    const { paypalOrderId } = body as { paypalOrderId?: string }
    if (!paypalOrderId || typeof paypalOrderId !== "string") {
      return error("paypalOrderId requerido")
    }

    const purchase = await db.digitalProductPurchase.findFirst({
      where: { paypalOrderId: paypalOrderId },
      include: { digitalProduct: true },
    })

    if (!purchase) {
      return error("Compra no encontrada", 404)
    }

    if (purchase.userId !== session.user.id && session.user.role !== "ADMIN") {
      return forbidden("No autorizado")
    }

    if (purchase.status === "completed") {
      return ok({ alreadyCompleted: true, downloadUrl: purchase.downloadUrl })
    }

    // PHASE 2: mismo protocolo que /payments/verify — verificar, capturar si
    // APPROVED, exigir COMPLETED confirmado + importe/moneda del registro.
    const confirmation = await confirmPayPalOrder(paypalOrderId, {
      amount: purchase.amount,
      currency: purchase.currency,
    })

    logger.info("Guide purchase verify result", {
      paypalOrderId,
      outcome: confirmation.outcome,
      purchaseStatus: purchase.status,
    })

    if (confirmation.outcome === "paypal_error") {
      return error("No se pudo verificar el estado del pago")
    }
    if (confirmation.outcome === "pending") {
      return ok({ completed: false, status: confirmation.status })
    }
    if (confirmation.outcome === "mismatch") {
      return error("El pago confirmado por PayPal no coincide con el importe del pedido", 400)
    }

    const downloadUrl = purchase.digitalProduct?.fileUrl || ""

    try {
      await db.$transaction(async (tx) => {
        await claimGuideCompletion(tx, purchase.id, downloadUrl)
      })
    } catch (e) {
      if (e instanceof AlreadyActivatedError) {
        return ok({ alreadyCompleted: true, downloadUrl })
      }
      throw e
    }

    logger.info("Guide purchase completed", { guideId: purchase.digitalProductId, userId: session.user.id })

    return ok({ completed: true, downloadUrl })
  } catch (e) {
    logger.error("Guide verify error", { error: e instanceof Error ? e.message : "Unknown" })
    return serverError(e)
  }
}
