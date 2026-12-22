import { NextRequest } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { db } from "@/lib/db"
import { ok, error, unauthorized, serverError } from "@/lib/api-response"
import { handlePrismaError } from "@/lib/prisma-error"
import { validateCsrf } from "@/lib/csrf-middleware"
import { checkRateLimit } from "@/lib/rate-limit"
import { logger } from "@/lib/logger"
import { getClientIp } from "@/lib/client-ip"
import { getPlan } from "@/lib/pricing"
import { getTransferConfig } from "@/lib/transfer-payment"
import { z } from "zod"

/**
 * Cobro manual por Transfermóvil (Cuba).
 *
 * El cliente ya hizo la transferencia y deja aquí el ID que puso en el
 * comprobante. Se registra como `TransferPayment` en estado `pending` para que
 * el admin lo valide y active el plan (flujo ya existente:
 * validate-transfer → activate-transfer).
 *
 * - Requiere sesión (como el resto del flujo de pagos): sin cuenta no hay plan
 *   que activar, y evita que un tercero registre pagos a nombre de otra
 *   persona (enumeración de correos + spam de pagos pendientes).
 * - Si el ID coincide con el código que el sistema le dio al cliente
 *   (`TRF-YYYYMMDD-XXXXXX`), se reutiliza ese pago: no se duplica.
 * - Si el cliente puso otro ID, se crea un pago nuevo con ese ID para que el
 *   admin pueda casarlo con el extracto bancario.
 *
 * NO activa la suscripción aquí: la activación la hace un humano.
 * Reutiliza `TransferPayment` (sin tabla nueva, sin migración).
 */

const manualTransferSchema = z.object({
  referenceCode: z
    .string()
    .trim()
    .min(4, "El ID de la transferencia es demasiado corto")
    .max(64, "El ID de la transferencia es demasiado largo")
    .regex(/^[A-Za-z0-9-]+$/, "El ID sólo puede contener letras, números y guiones"),
  plan: z.string().trim().min(1, "Indica el plan que compraste").max(40),
  email: z.string().trim().email("Indica el correo con el que te registraste"),
  amountCUP: z.number().positive().optional()
})

export async function POST(req: NextRequest) {
  try {
    if (!validateCsrf(req)) return error("CSRF token inválido", 403)

    const session = await getServerSession(authOptions)
    if (!session?.user?.id || !session.user.email) {
      return unauthorized("Inicia sesión para registrar tu pago")
    }

    const ip = getClientIp(req)
    const rl = await checkRateLimit(`transfermovil-manual:${ip}`, 5, 10 * 60 * 1000)
    if (!rl.allowed) {
      return error("Demasiados envíos. Espera unos minutos y vuelve a intentarlo.", 429)
    }

    let body: unknown
    try {
      body = await req.json()
    } catch {
      return error("Cuerpo de solicitud inválido")
    }

    const parsed = manualTransferSchema.safeParse(body)
    if (!parsed.success) {
      return error(parsed.error.issues.map((i) => i.message).join(", "), 400)
    }

    const { referenceCode, plan, email, amountCUP } = parsed.data
    const normalizedCode = referenceCode.toUpperCase()

    // El correo debe ser el de la cuenta con sesión: no se registran pagos a
    // nombre de terceros.
    if (email.toLowerCase() !== session.user.email.toLowerCase()) {
      return error(
        "El correo no coincide con tu cuenta. Registra el pago con el correo con el que te registraste.",
        400
      )
    }

    const planDef = getPlan(plan)
    if (!planDef) return error("El plan indicado no existe", 400)

    // El cliente puede haber pagado con un ID propio o con el código del sistema.
    const existing = await db.transferPayment.findUnique({
      where: { referenceCode: normalizedCode }
    })

    if (existing) {
      if (existing.userId !== session.user.id) {
        // No se permite reclamar el pago de otra cuenta.
        return error("Ese código pertenece a otra cuenta. Revisa el ID que usaste.", 403)
      }
      if (existing.status !== "pending") {
        return ok({
          referenceCode: existing.referenceCode,
          plan: existing.plan,
          status: existing.status,
          alreadyRegistered: true,
          message: "Este pago ya estaba registrado y ya fue revisado por nuestro equipo."
        })
      }
      if (existing.plan !== plan) {
        return error(`Ese código es del plan ${existing.plan}, no de ${plan}. Revisa el plan que compraste.`, 400)
      }
      return ok({
        referenceCode: existing.referenceCode,
        plan: existing.plan,
        status: existing.status,
        alreadyRegistered: true,
        message: "Ya teníamos registrado este pago. Nuestro equipo lo está revisando."
      })
    }

    const config = getTransferConfig()
    const transfer = await db.transferPayment.create({
      data: {
        userId: session.user.id,
        plan,
        // `amount` guarda el importe en USD (convención del modelo); el importe
        // en CUP se deriva del plan (priceCUP) para casarlo con el banco.
        amount: planDef.priceUSD,
        referenceCode: normalizedCode,
        transferAccount: config.account || null,
        transferHolder: config.holder || null,
        status: "pending"
      },
      select: { id: true, referenceCode: true, plan: true, amount: true, status: true }
    })

    logger.info("Transfermóvil manual payment registered", {
      referenceCode: transfer.referenceCode,
      plan: transfer.plan,
      amountCUP: amountCUP ?? planDef.priceCUP
    })

    return ok({
      referenceCode: transfer.referenceCode,
      plan: transfer.plan,
      amountCUP: amountCUP ?? planDef.priceCUP,
      status: transfer.status,
      alreadyRegistered: false,
      message: "Pago recibido. Nuestro equipo lo valida contra el extracto y activa tu plan; te avisamos en la app (y por Telegram si la tienes vinculada)."
    })
  } catch (e) {
    const prismaRes = handlePrismaError(e)
    if (prismaRes) return prismaRes

    const errMsg = e instanceof Error ? e.message : String(e)
    logger.error("Transfermovil manual payment error", { error: errMsg })
    if (errMsg.includes("does not exist in the database") || errMsg.includes("relation")) {
      return error("El sistema de pagos no está listo. Contacta al soporte.", 503)
    }
    return error("Error al registrar el pago. Intenta de nuevo.", 500)
  }
}
