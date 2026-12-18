import type { Prisma } from "@/generated/prisma/client"
import { claimPaymentCompletion } from "@/lib/payment-claims"
import { recordWebhookEvent } from "@/lib/webhook-log"

/**
 * Activación de un pago de TropiPay (compartida por el webhook y la
 * reconciliación manual de ADMIN).
 *
 * Concentra la parte que DEBE ser idéntica en ambos caminos:
 * - reclamo atómico de la transición `pending` → `completed` (una sola vez);
 * - activación del plan en el usuario (y fin de la prueba);
 * - alta de la `Subscription` con su periodo (30 días o 12 meses);
 * - traza en `WebhookEvent` (índice único ⇒ anti-replay / idempotencia).
 *
 * Si otra solicitud ya se adelantó, `claimPaymentCompletion` lanza
 * `AlreadyActivatedError` y la transacción se revierte completa.
 */
export interface TropipayActivatablePayment {
  id: string
  userId: string
  plan: string
}

export async function activateTropipayPayment(
  tx: Prisma.TransactionClient,
  input: {
    payment: TropipayActivatablePayment
    /** Clave única del evento (id de la referencia, o `manual:<id>`). */
    eventType: string
    /** Cuerpo del evento (acotado) para la traza. */
    payload?: string
  }
): Promise<{ periodEnd: Date }> {
  const now = new Date()
  const periodEnd = new Date(now)
  periodEnd.setMonth(periodEnd.getMonth() + (input.payment.plan.endsWith("_ANNUAL") ? 12 : 1))

  await claimPaymentCompletion(tx, input.payment.id)

  await tx.user.update({
    where: { id: input.payment.userId },
    data: { plan: input.payment.plan, trialEndsAt: null }
  })

  await tx.subscription.create({
    data: {
      userId: input.payment.userId,
      plan: input.payment.plan,
      provider: "tropipay",
      status: "active",
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd
    }
  })

  await recordWebhookEvent(tx, {
    provider: "tropipay",
    eventType: input.eventType,
    payload: input.payload ?? ""
  })

  return { periodEnd }
}
