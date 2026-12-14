import { Prisma } from "@/generated/prisma/client"
import type { Prisma as PrismaTypes } from "@/generated/prisma/client"

/**
 * Registro anti-replay de eventos de webhook (auditoría de seguridad S4).
 *
 * La tabla `WebhookEvent` tiene un índice ÚNICO por `(provider, eventType)`:
 * si PayPal o QvaPay reenvían la misma entrega, el INSERT falla con P2002 en
 * lugar de crear un segundo log. Este módulo traduce ese P2002 a un error de
 * dominio (`DuplicateWebhookError`) para que las rutas respondan
 * `200 { duplicate: true }` — idempotencia — en vez de un 409 "Ya existe un
 * registro con esos datos" (que el usuario vería como error de pago).
 *
 * La activación del plan la blinda además el reclamo atómico
 * (`claimPaymentCompletion` / `claimGuideCompletion`): sólo una transacción
 * gana la transición pending → completed.
 */
export class DuplicateWebhookError extends Error {
  constructor(provider?: string, eventType?: string) {
    super(
      provider && eventType
        ? `Evento de webhook ya registrado: ${provider}/${eventType}`
        : "Evento de webhook ya registrado"
    )
    this.name = "DuplicateWebhookError"
  }
}

/** ¿El error es una violación de índice único de Prisma (P2002)? */
export function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002"
}

/**
 * Inserta el evento en `WebhookEvent` dentro de la transacción del llamante.
 *
 * - Si el evento ya existe (reenvío) ⇒ lanza `DuplicateWebhookError`, lo que
 *   revierte la transacción completa (no se duplica ni el log ni la
 *   activación) y permite a la ruta responder `duplicate: true`.
 * - Cualquier otro error se propaga sin tocar.
 */
export async function recordWebhookEvent(
  tx: PrismaTypes.TransactionClient,
  input: { provider: string; eventType: string; payload: string }
): Promise<void> {
  try {
    await tx.webhookEvent.create({
      data: {
        provider: input.provider,
        eventType: input.eventType,
        payload: input.payload,
        processedAt: new Date()
      }
    })
  } catch (e) {
    if (isUniqueViolation(e)) {
      throw new DuplicateWebhookError(input.provider, input.eventType)
    }
    throw e
  }
}
