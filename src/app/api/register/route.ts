import { NextRequest } from "next/server"
import { registerUser } from "@/lib/auth"
import { checkRateLimit } from "@/lib/rate-limit"
import { registerSchema } from "@/lib/validations"
import { error, ok, serverError } from "@/lib/api-response"
import { validateCsrf } from "@/lib/csrf-middleware"
import { logger } from "@/lib/logger"
import { createWelcomeNotification } from "@/lib/notifications"
import { verifyTurnstileToken } from "@/lib/turnstile"
import { getClientIp } from "@/lib/client-ip"
import { issueEmailVerificationCode, showEmailCodeInResponse } from "@/lib/email-verification"

export async function POST(req: NextRequest) {
  try {
    if (!validateCsrf(req)) return error("CSRF token inválido", 403)
    const ip = getClientIp(req)
    const rl = await checkRateLimit(`register:${ip}`, 10, 24 * 60 * 60 * 1000)
    if (!rl.allowed) {
      return error("Demasiados registros desde esta dirección. Intenta de nuevo más tarde.", 429)
    }

    const body = await req.json()

    // Anti-abuso (fix 8): CAPTCHA de Cloudflare Turnstile verificada en el
    // servidor. Si no hay TURNSTILE_SECRET_KEY el check se salta (`skipped`)
    // y el registro sigue igual que hasta ahora; al configurarla en Render
    // se exige token válido (fail-closed ante red/parseo).
    const turnstileToken = typeof body.turnstileToken === "string" ? body.turnstileToken : ""
    const turn = await verifyTurnstileToken(turnstileToken, ip)
    if (!turn.ok) {
      logger.warn("Turnstile verification failed on register", { reason: turn.reason })
      return error("Verificación anti-abuso fallida. Inténtalo de nuevo.", 400)
    }

    const parsed = registerSchema.safeParse(body)
    if (!parsed.success) {
      return error(parsed.error.issues.map((i) => i.message).join(", "), 400)
    }

    const { name, email, password, username, estheticianCode, biometricConsent } = parsed.data

    const result = await registerUser(email, password, name, username, estheticianCode, biometricConsent)
    if (result.error) {
      return error(result.error, 400)
    }

    if (result.user?.id) {
      createWelcomeNotification(result.user.id, name || username || "").catch((e) =>
        logger.error("Welcome notif failed", { error: e })
      )
    }

    // Verificación de email: mientras el envío de email sea un stub, el código
    // de 6 dígitos se muestra en pantalla (EMAIL_VERIFICATION_SHOW_CODE).
    // Cuando el email real esté activo, poner el flag en "false" y el código
    // pasará a enviarse por email en lugar de devolverse al cliente.
    let emailCode: string | null = null
    if (result.user?.id && showEmailCodeInResponse()) {
      emailCode = await issueEmailVerificationCode(result.user.id)
      if (!emailCode) {
        logger.warn("Email verification code could not be issued (Redis unavailable?)", {
          userId: result.user.id
        })
      }
    }

    return ok({ userId: result.user?.id, emailCode })
  } catch (e) {
    return serverError(e)
  }
}
