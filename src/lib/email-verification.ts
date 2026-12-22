import { logger } from "@/lib/logger"
import { redisDel, redisGetStrict, redisSetStrict } from "@/lib/redis"

/**
 * Verificación de email por código de 6 dígitos.
 *
 * Estado actual: `src/lib/email.ts` es un stub (no envía emails reales),
 * así que mientras el envío no exista el código se MUESTRA en pantalla
 * (respuesta del registro) con el flag `EMAIL_VERIFICATION_SHOW_CODE`.
 * Cuando el email real esté activo, poner ese flag en `false` y el código
 * pasará a enviarse por email en lugar de devolverse al cliente.
 *
 * El código se guarda en Redis (`emailcode:{userId}`, TTL 10 min) porque el
 * schema de Prisma no tiene campos para el código y no se toca el schema.
 * Sin Redis configurado, la verificación responderá con error genérico
 * (fail-closed): aceptable mientras el email es stub.
 */

export const EMAIL_CODE_TTL_SECONDS = 600 // 10 minutos

/** Mientras el email sea stub, el código se muestra en pantalla (default true). */
export function showEmailCodeInResponse(): boolean {
  return process.env.EMAIL_VERIFICATION_SHOW_CODE !== "false"
}

function emailCodeKey(userId: string): string {
  return `emailcode:${userId}`
}

function randomCode(): string {
  // 6 dígitos: crypto cuando existe (Node), fallback determinista si no
  const buf = new Uint32Array(1)
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(buf)
    return String(buf[0] % 1_000_000).padStart(6, "0")
  }
  return String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0")
}

/**
 * Genera y guarda el código de verificación del email de un usuario.
 * Devuelve el código (para mostrarlo en pantalla mientras el email es stub).
 * Si Redis no está configurado devuelve null (no hay verificación posible).
 */
export async function issueEmailVerificationCode(userId: string): Promise<string | null> {
  try {
    const code = randomCode()
    await redisSetStrict(emailCodeKey(userId), code, EMAIL_CODE_TTL_SECONDS)
    return code
  } catch (e) {
    logger.warn("No se pudo emitir el código de verificación de email", {
      userId,
      error: e instanceof Error ? e.message : String(e)
    })
    return null
  }
}

/**
 * Verifica el código del email del usuario. Consume el código si es válido
 * (una sola vez). Devuelve { ok, reason? } con motivos explícitos.
 */
export async function verifyEmailCode(
  userId: string,
  code: string
): Promise<{ ok: boolean; reason?: "no_code" | "mismatch" }> {
  const clean = (code || "").trim()
  if (!/^\d{6}$/.test(clean)) return { ok: false, reason: "mismatch" }

  let stored: string | undefined
  try {
    stored = await redisGetStrict<string>(emailCodeKey(userId))
  } catch (e) {
    logger.warn("Verificación de email: Redis no disponible", {
      userId,
      error: e instanceof Error ? e.message : String(e)
    })
    return { ok: false, reason: "no_code" }
  }

  if (!stored) return { ok: false, reason: "no_code" }
  if (stored !== clean) return { ok: false, reason: "mismatch" }

  // Un solo uso: se consume aunque la marca de verificado falle después
  try {
    await redisDel(emailCodeKey(userId))
  } catch {}
  return { ok: true }
}
