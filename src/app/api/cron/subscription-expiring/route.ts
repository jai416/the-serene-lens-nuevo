import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { logger } from "@/lib/logger"
import { verifyCronSecret } from "@/lib/cron-auth"
import { createWebNotification } from "@/lib/notifications"
import { EXPIRY_WARNING_DAYS, expiryMessage, expiryTitle, isExpiringSoon } from "@/lib/subscription-expiry"

/**
 * M3.5.23 · Cron de aviso de vencimiento de suscripción.
 *
 * Crea una notificación web (campana del dashboard) 3 días antes de que
 * termine el período pagado de una suscripción ACTIVA.
 *
 * - No hay renovación automática (ver /terms): el aviso informa, no promete
 *   un cobro.
 * - Deduplicación: el título incluye plan + fecha de fin, así que el mismo
 *   período genera siempre el mismo título ⇒ no se duplica la notificación
 *   aunque el cron se ejecute varias veces (o se reintente).
 * - Solo suscripciones `active`: en las `cancelled` el usuario ya sabe que
 *   termina el acceso y el aviso solo generaría ruido.
 *
 * Se expone en GET y POST: los cron jobs de Render llaman por GET y los
 * crons internos del repo por POST.
 */
export async function POST(req: NextRequest) {
  return run(req)
}

export async function GET(req: NextRequest) {
  return run(req)
}

async function run(req: NextRequest) {
  if (!verifyCronSecret(req)) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 })
  }

  try {
    const now = new Date()
    const horizon = new Date(now.getTime() + EXPIRY_WARNING_DAYS * 24 * 60 * 60 * 1000)

    const subscriptions = await db.subscription.findMany({
      where: {
        status: "active",
        currentPeriodEnd: { gte: now, lte: horizon }
      },
      select: {
        id: true,
        userId: true,
        plan: true,
        currentPeriodEnd: true
      }
    })

    let notified = 0
    let skipped = 0

    for (const sub of subscriptions) {
      if (!sub.currentPeriodEnd || !isExpiringSoon(sub.currentPeriodEnd, now)) {
        skipped++
        continue
      }

      const title = expiryTitle(sub.plan, sub.currentPeriodEnd)
      const message = expiryMessage(sub.plan, sub.currentPeriodEnd)

      const existing = await db.notification.findFirst({
        where: { userId: sub.userId, title }
      })
      if (existing) {
        skipped++
        continue
      }

      try {
        await createWebNotification(sub.userId, title, message, "/pricing")
        notified++
      } catch (e) {
        // Un fallo puntual de una notificación no debe abortar el lote.
        logger.error("No se pudo crear la notificación de vencimiento", {
          subscriptionId: sub.id,
          errorType: e instanceof Error ? e.name : "UnknownError"
        })
        skipped++
      }
    }

    logger.info("Avisos de vencimiento procesados", {
      scanned: subscriptions.length,
      notified,
      skipped
    })

    return NextResponse.json({ ok: true, scanned: subscriptions.length, notified, skipped })
  } catch (e) {
    logger.error("Cron de vencimiento falló", {
      errorType: e instanceof Error ? e.name : "UnknownError"
    })
    return NextResponse.json({ error: "Error al procesar vencimientos" }, { status: 500 })
  }
}
