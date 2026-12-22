import { NextRequest } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { db } from "@/lib/db"
import { ok, error, unauthorized, serverError } from "@/lib/api-response"
import { verifyEmailCode } from "@/lib/email-verification"
import { checkRateLimit } from "@/lib/rate-limit"
import { validateCsrf } from "@/lib/csrf-middleware"
import { logger } from "@/lib/logger"

export async function POST(req: NextRequest) {
  try {
    if (!validateCsrf(req)) return error("CSRF token inválido", 403)

    const session = await getServerSession(authOptions)
    if (!session?.user?.id) return unauthorized()

    const rl = await checkRateLimit(`verify-email:${session.user.id}`, 10, 60000)
    if (!rl.allowed) return error("Demasiadas solicitudes. Espera un momento.", 429)

    let body: unknown
    try {
      body = await req.json()
    } catch {
      return error("Cuerpo inválido")
    }
    const code = typeof (body as { code?: unknown })?.code === "string" ? (body as { code: string }).code : ""
    if (!code) return error("Código requerido")

    // El motivo exacto (sin código vs. código incorrecto) no se revela al
    // cliente: sólo "código inválido o expirado" para no dar pistas.
    const result = await verifyEmailCode(session.user.id, code)
    if (!result.ok) {
      logger.warn("Email verification failed", { userId: session.user.id, reason: result.reason })
      return error("Código inválido o expirado. Solicita uno nuevo registrándote de nuevo o contacta con soporte.", 400)
    }

    await db.user.update({
      where: { id: session.user.id },
      data: { emailVerified: new Date() }
    })

    logger.info("Email verified", { userId: session.user.id })
    return ok({ verified: true })
  } catch (e) {
    return serverError(e)
  }
}
