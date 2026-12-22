import { NextRequest } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { db } from "@/lib/db"
import { ok, error, unauthorized } from "@/lib/api-response"
import { handlePrismaError } from "@/lib/prisma-error"
import { checkRateLimit } from "@/lib/rate-limit"
import { getClientIp } from "@/lib/client-ip"
import { validateCsrf } from "@/lib/csrf-middleware"
import { logger } from "@/lib/logger"
import { z } from "zod"
import { getPlan } from "@/lib/pricing"
import { priceForMethod } from "@/lib/pricing-fx"
import { createTropipayPaymentLink, isTropipayConfigured } from "@/lib/tropipay"

const createTropipaySchema = z.object({
  plan: z.string().min(1)
})

/**
 * TropiPay (tarjeta) — crea el "payment card" (paylink) y devuelve la URL de
 * pago.
 *
 * Mismo patrón que `create-qvapay`: CSRF + sesión + rate-limit + fila `Payment`
 * en `pending` (provider `tropipay`) + reclamation atómico de la activación en
 * el webhook.
 *
 * El importe se cobra en EUR (TropiPay liquida en euros) ⇒ se calcula con
 * `priceForMethod(plan, "eur")`; el precio en USD queda en `amountUsd` para
 * poder mostrar ambos en el panel de administración.
 *
 * La referencia que viaja a TropiPay es el id de nuestro `Payment`: así el
 * webhook sabe exactamente qué pedido activar sin depender de un campo externo.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req)
    const { allowed } = await checkRateLimit(`payment:create-tropipay:${ip}`, 10, 60000)
    if (!allowed) return error("Demasiadas solicitudes. Intenta de nuevo en un minuto.", 429)

    if (!validateCsrf(req)) return error("CSRF token inválido", 403)

    const session = await getServerSession(authOptions)
    if (!session?.user?.id) return unauthorized()

    if (!isTropipayConfigured()) {
      return error("El pago con tarjeta no está disponible en este momento.", 503)
    }

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || ""
    if (!appUrl.startsWith("https://")) {
      return error("Configuración incompleta: NEXT_PUBLIC_APP_URL debe empezar por https://", 503)
    }

    let body: unknown
    try {
      body = await req.json()
    } catch {
      return error("Cuerpo de solicitud inválido")
    }

    const parsed = createTropipaySchema.safeParse(body)
    if (!parsed.success) {
      logger.warn("TropiPay create validation failed", { issues: parsed.error.issues })
      return error(parsed.error.issues.map((i) => i.message).join(", "), 400)
    }

    const id = parsed.data.plan
    const planDef = getPlan(id)
    // TropiPay queda para planes: la activación con packs tiene su propio
    // camino (packs de análisis) y aquí no se ativaría del todo.
    if (!planDef) return error("Este producto no se puede comprar con tarjeta")
    if (planDef.priceUSD === 0) return error("El plan gratuito no requiere pago")

    const price = priceForMethod(id, "eur")
    if (!price || !price.cents) return error("Plan o pack inválido")

    // Un pago pendiente equivalente se reutiliza: evita proliferation de
    // paylinks cobrables para el mismo plan.
    const existing = await db.payment.findFirst({
      where: {
        userId: session.user.id,
        provider: "tropipay",
        plan: id,
        status: "pending"
      },
      orderBy: { createdAt: "desc" }
    })

    const usdAmount = planDef.priceUSD

    const payment =
      existing ??
      (await db.payment.create({
        data: {
          userId: session.user.id,
          provider: "tropipay",
          plan: id,
          amount: price.amount,
          amountUsd: usdAmount,
          currency: "EUR",
          status: "pending"
        }
      }))

    let link
    try {
      link = await createTropipayPaymentLink({
        reference: payment.id,
        concept: `The Serene Lens - ${planDef.name}`,
        description: `Acceso a The Serene Lens (${planDef.name})`,
        amountCents: price.cents,
        currency: "EUR",
        urlSuccess: `${appUrl}/pricing/success?provider=tropipay&token=${payment.id}`,
        urlFailed: `${appUrl}/pricing?provider=tropipay`,
        urlNotification: `${appUrl}/api/payments/webhook-tropipay`,
        paymentMethods: ["EXT", "TPP"]
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      logger.error("TropiPay create failed", { errorType: typeof e, error: msg })
      return error("No se pudo generar el enlace de pago. Intenta de nuevo.", 502)
    }

    if (link.id) {
      await db.payment
        .update({ where: { id: payment.id }, data: { remoteId: link.id } })
        .catch((e) => logger.warn("Could not store TropiPay card id", { errorType: typeof e }))
    }

    return ok({
      url: link.shortUrl,
      qrImage: link.qrImage,
      reference: payment.id,
      amount: price.amount,
      currency: "EUR"
    })
  } catch (e) {
    const prismaRes = handlePrismaError(e)
    if (prismaRes) return prismaRes
    const errMsg = e instanceof Error ? e.message : String(e)
    logger.error("TropiPay create error", { errorType: typeof e, error: errMsg })
    return error("Error al procesar el pago. Intenta de nuevo.", 500)
  }
}
