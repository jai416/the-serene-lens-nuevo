import type { Prisma } from "@/generated/prisma/client"

/**
 * Reclamos atómicos de activación de pago (PHASE 2 / FASE B).
 *
 * Compartidos por el flujo PayPal (`paypal-confirmation.ts`) y el flujo
 * QvaPay (`webhook-qvapay`, `verify-qvapay`): solo UNA solicitud gana la
 * transición pending → completed; la que pierde recibe
 * `AlreadyActivatedError` y su transacción se revierte completa (sin
 * packs/suscripciones/webhookEvent duplicados).
 */
export class AlreadyActivatedError extends Error {
  constructor() {
    super("La activación ya fue realizada por otra solicitud")
    this.name = "AlreadyActivatedError"
  }
}

/**
 * Reclama la transición pending → completed del pago de forma atómica.
 */
export async function claimPaymentCompletion(tx: Prisma.TransactionClient, paymentId: string): Promise<void> {
  const claimed = await tx.payment.updateMany({
    where: { id: paymentId, status: { not: "completed" } },
    data: { status: "completed", confirmedAt: new Date() },
  })
  if (claimed.count === 0) throw new AlreadyActivatedError()
}

/** Igual que `claimPaymentCompletion` para las compras de guías. */
export async function claimGuideCompletion(
  tx: Prisma.TransactionClient,
  purchaseId: string,
  downloadUrl: string
): Promise<void> {
  const claimed = await tx.digitalProductPurchase.updateMany({
    where: { id: purchaseId, status: { not: "completed" } },
    data: { status: "completed", downloadUrl },
  })
  if (claimed.count === 0) throw new AlreadyActivatedError()
}
