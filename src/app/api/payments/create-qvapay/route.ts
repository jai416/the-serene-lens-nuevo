import { NextRequest } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { db } from "@/lib/db"
import { ok, error, serverError, unauthorized } from "@/lib/api-response"
import { handlePrismaError } from "@/lib/prisma-error"
import { checkRateLimit } from "@/lib/rate-limit"
import { createQvaPayInvoice, isQvapayConfigured } from "@/lib/qvapay"
import { getPlan, getPack } from "@/lib/pricing"
import { getCUPRate } from "@/lib/cup-rate"
import { z } from "zod"
import { logger } from "@/lib/logger"
import { validateCsrf } from "@/lib/csrf-middleware"
import { getClientIp } from "@/lib/client-ip"
import { runExclusive } from "@/lib/payment-intent-lock"

const createQvapaySchema = z.object({
  plan: z.string().min(1)
})

/**
 * FASE B — Creación de pago por QvaPay (planes y packs).
 * Mismo patrón que `/api/payments/create` (PayPal): CSRF + sesión +
 * rate-limit + dedup de intención pendiente + fila `Payment` con
 * `provider: "qvapay"` y `qvapayId` (= transaction_uuid de QvaPay).
 *
 * FASE C (auditoría):
 * - Configuración validada ANTES de crear nada: credenciales y
 *   `NEXT_PUBLIC_APP_URL` con `https://` (si no, el webhook de QvaPay
 *   rechazaría la factura con un error opaco).
 * - Lock de intención por usuario+plan: dos creaciones simultáneas
 *   comparten UNA factura (sin facturas huérfanas cobrables).
 * La activación la hacen `webhook-qvapay` y `verify-qvapay` con reclamo
 * atómico; esta ruta solo crea la factura.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req)
    const { allowed } = await checkRateLimit(`payment:create-qvapay:${ip}`, 10, 60000)
    if (!allowed) return error("Demasiadas solicitudes. Intenta de nuevo en un minuto.", 429)

    if (!validateCsrf(req)) return error("CSRF token inválido", 403)

    const session = await getServerSession(authOptions)
    if (!session?.user) return unauthorized()

    if (!isQvapayConfigured()) {
      return error("Sistema de pagos no configurado. Contacta al soporte.", 503)
    }

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || ""
    if (!appUrl.startsWith("https://")) {
      // Sin URL pública https el webhook de QvaPay se rechazaría (400
      // WEBHOOK_NOT_ALLOWED) y el pago quedaría sin confirmación.
      return error("Configuración incompleta: NEXT_PUBLIC_APP_URL debe empezar por https://", 503)
    }

    let body: unknown
    try {
      body = await req.json()
    } catch {
      return error("Cuerpo de solicitud inválido")
    }

    const parsed = createQvapaySchema.safeParse(body)
    if (!parsed.success) {
      logger.warn("QvaPay create validation failed", { issues: parsed.error.issues })
      return error(parsed.error.issues.map((i) => i.message).join(", "), 400)
    }

    const planDef = getPlan(parsed.data.plan)
    const packDef = getPack(parsed.data.plan)
    if (!planDef && !packDef) {
      return error("Plan o pack inválido")
    }
    if (planDef && planDef.priceUSD === 0) {
      return error("Plan gratuito no requiere pago")
    }

    const isPack = !!packDef
    const amount = planDef?.priceUSD ?? packDef!.priceUSD
    let cupRate = 500
    try {
      cupRate = await getCUPRate()
    } catch {
      logger.warn("CUP rate fetch failed, using default 500")
    }

    logger.info("Creating QvaPay payment", { plan: parsed.data.plan, amount, userId: session.user.id, isPack })

    // Lock de intención: dedup + creación atómicos frente a llamadas
    // simultáneas (ambas comparten el MISMO resultado; cada request
    // construye su propia Response sobre ese dato compartido).
    const intentKey = `create-qvapay:${session.user.id}:${parsed.data.plan}`
    type IntentResult =
      | {
          kind: "ok"
          data: { url: string | null; id: string | null; provider: string; existing?: boolean; paymentId?: string }
        }
      | { kind: "conflict"; message: string }

    const result = await runExclusive<IntentResult>(intentKey, async () => {
      const existingIntent = await db.payment.findFirst({
        where: {
          userId: session.user.id,
          plan: parsed.data.plan,
          status: { in: ["pending_creation", "pending"] }
        }
      })
      if (existingIntent) {
        logger.info("Found existing pending payment", { paymentId: existingIntent.id, status: existingIntent.status })
        if (existingIntent.status === "pending_creation") {
          return {
            kind: "conflict",
            message: "Ya hay un pago en proceso para este plan. Espera unos segundos y vuelve a intentar."
          }
        }
        return {
          kind: "ok",
          data: {
            url: null,
            id: existingIntent.qvapayId ?? existingIntent.paypalOrderId,
            provider: existingIntent.provider,
            existing: true,
            paymentId: existingIntent.id
          }
        }
      }

      const payment = await db.payment.create({
        data: {
          userId: session.user.id,
          provider: "qvapay",
          plan: parsed.data.plan,
          status: "pending_creation",
          amount,
          amountUsd: amount,
          amountCup: amount * cupRate
        }
      })

      let invoice: { transactionUuid: string; url: string }
      try {
        invoice = await createQvaPayInvoice({
          amount,
          description: isPack ? `${packDef!.name} - The Serene Lens` : `Plan ${planDef!.name} - The Serene Lens`,
          remoteId: payment.id,
          webhookUrl: `${appUrl}/api/payments/webhook-qvapay`
        })
      } catch (e) {
        await db.payment.update({
          where: { id: payment.id },
          data: { status: "failed" }
        })
        throw e
      }

      logger.info("QvaPay invoice created", { transactionUuid: invoice.transactionUuid })

      await db.payment.update({
        where: { id: payment.id },
        data: {
          qvapayId: invoice.transactionUuid,
          status: "pending"
        }
      })

      return {
        kind: "ok",
        data: { url: invoice.url, id: invoice.transactionUuid, provider: "qvapay" }
      }
    })

    if (result.kind === "conflict") return error(result.message, 409)
    return ok(result.data)
  } catch (e) {
    const prismaRes = handlePrismaError(e)
    if (prismaRes) return prismaRes

    const errMsg = e instanceof Error ? e.message : String(e)
    logger.error("QvaPay create error", { error: errMsg })

    if (errMsg.includes("QvaPay credentials")) {
      return error("Sistema de pagos no configurado. Contacta al soporte.", 503)
    }
    if (errMsg.includes("fetch failed") || errMsg.includes("ETIMEDOUT") || errMsg.includes("AbortError")) {
      return error("El servicio de pagos no está disponible. Intenta de nuevo.", 503)
    }

    return serverError(e)
  }
}
