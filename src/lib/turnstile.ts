import { logger } from "@/lib/logger"

/**
 * Verificación server-side de Cloudflare Turnstile para el registro.
 *
 * - Configurada (`TURNSTILE_SECRET_KEY` presente): exige un token válido
 *   (`cf-turnstile-response` del widget en el formulario). Fail-closed ante
 *   cualquier error de red o de parseo ⇒ sin token válido, no se crea cuenta.
 * - NO configurada: se salta la verificación (`skipped`) para que el registro
 *   siga funcionando hasta que el usuario ponga las variables en Render.
 *
 * Referencia: https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
 */
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"

export function isTurnstileConfigured(): boolean {
  return !!process.env.TURNSTILE_SECRET_KEY
}

export interface TurnstileResult {
  ok: boolean
  /** true cuando no hay `TURNSTILE_SECRET_KEY` (registro sin CAPTCHA, igual que hoy). */
  skipped: boolean
  reason?: "missing_token" | "invalid_token" | "network_error"
}

export async function verifyTurnstileToken(token: string, ip?: string): Promise<TurnstileResult> {
  const secret = process.env.TURNSTILE_SECRET_KEY
  if (!secret) return { ok: true, skipped: true }

  if (!token) return { ok: false, skipped: false, reason: "missing_token" }

  try {
    const body = new URLSearchParams({ secret, response: token })
    if (ip) body.set("remoteip", ip)

    const res = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      body,
      signal: AbortSignal.timeout(10_000)
    })
    if (!res.ok) {
      logger.warn("Turnstile siteverify HTTP error", { status: res.status })
      return { ok: false, skipped: false, reason: "network_error" }
    }
    const data = (await res.json()) as { success?: boolean; "error-codes"?: string[] }
    if (data.success) return { ok: true, skipped: false }
    logger.warn("Turnstile verification failed", { codes: data["error-codes"] })
    return { ok: false, skipped: false, reason: "invalid_token" }
  } catch (e) {
    logger.warn("Turnstile verification error", {
      error: e instanceof Error ? e.message : String(e)
    })
    return { ok: false, skipped: false, reason: "network_error" }
  }
}
