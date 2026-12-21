/**
 * Cap de gasto de IA (fix 9 del hardening de pagos/abuso).
 *
 * El análisis de piel es el recurso caro (vision + LLM). Sin este cap, un
 * abuso (cuentas descartables o farmeo de guest) consume el presupuesto de
 * API directamente. El cap es DIARIO (ventana de 24 h) y tiene DOS niveles:
 *
 *  1. Por usuario: `AI_USER_DAILY_LIMIT` (def. 200) — cubetas
 *     `ai:usage:user:{userId}:{diaUtc}`.
 *  2. Global: `AI_GLOBAL_DAILY_LIMIT` (def. 800) — cubeta
 *     `ai:usage:global:{diaUtc}`. Al llegar al 80 % (`AI_GLOBAL_WARN_RATIO`)
 *     se avisa UNA vez al día por Telegram a los ADMIN (dedup
 *     `ai:alert:{diaUtc}`).
 *
 * Se consume ANTES de llamar a la IA (fail-closed): también cuentan los
 * intentos que luego fallan (los errores de red del proveedor son parte del
 * gasto). El guest (`userId = null`) sólo computa en la cubeta global.
 *
 * Nota sobre reintentos del worker: cada reintento consume 1 del cap; es
 * aceptable porque un reintento ES otra llamada real al proveedor.
 */
import { checkRateLimit } from "@/lib/rate-limit"
import { logger } from "@/lib/logger"

const DAY_MS = 24 * 60 * 60 * 1000

export const AI_USER_DAILY_LIMIT = 200
export const AI_GLOBAL_DAILY_LIMIT = 800
export const AI_GLOBAL_WARN_RATIO = 0.8

// Se leen en cada llamada (no en el import) para que las variables de
// entorno sean cambiables por despliegue y testeables.
function getUserDailyLimit(): number {
  const n = Number(process.env.AI_USER_DAILY_LIMIT)
  return Number.isFinite(n) && n > 0 ? n : AI_USER_DAILY_LIMIT
}
function getGlobalDailyLimit(): number {
  const n = Number(process.env.AI_GLOBAL_DAILY_LIMIT)
  return Number.isFinite(n) && n > 0 ? n : AI_GLOBAL_DAILY_LIMIT
}
function getWarnRatio(): number {
  const n = Number(process.env.AI_GLOBAL_WARN_RATIO)
  return Number.isFinite(n) && n > 0 && n < 1 ? n : AI_GLOBAL_WARN_RATIO
}

/** Clave de día UTC (los límites se reinician a medianoche UTC). */
function utcDayKey(): string {
  return new Date().toISOString().slice(0, 10)
}

export interface AiUsageCheck {
  allowed: boolean
  reason?: "user_cap" | "global_cap"
  globalUsed?: number
  globalRemaining?: number
}

/**
 * Consume 1 unidad de gasto de IA (una llamada real al proveedor) y devuelve
 * si está permitida. `userId = null` para flujos guest.
 */
export async function consumeAiUsage(userId: string | null): Promise<AiUsageCheck> {
  const day = utcDayKey()

  const userLimit = getUserDailyLimit()
  const globalLimit = getGlobalDailyLimit()

  // 1) Cap por usuario
  if (userId) {
    const userRl = await checkRateLimit(`ai:usage:user:${userId}:${day}`, userLimit, DAY_MS)
    if (!userRl.allowed) {
      logger.warn("AI usage user cap reached", { userId, limit: userLimit })
      return { allowed: false, reason: "user_cap" }
    }
  }

  // 2) Cap global (también para guest)
  const globalKey = `ai:usage:global:${day}`
  const globalRl = await checkRateLimit(globalKey, globalLimit, DAY_MS)
  const globalUsed = globalLimit - globalRl.remaining
  if (!globalRl.allowed) {
    await maybeAlertGlobalCap(day, globalUsed)
    logger.warn("AI usage global cap reached", { used: globalUsed, limit: globalLimit })
    return { allowed: false, reason: "global_cap", globalUsed, globalRemaining: 0 }
  }

  // Aviso proactivo cuando se cruza el umbral (p. ej. 80 %)
  if (globalUsed >= Math.floor(globalLimit * getWarnRatio())) {
    await maybeAlertGlobalCap(day, globalUsed)
  }

  return { allowed: true, globalUsed, globalRemaining: globalRl.remaining }
}

let alertInFlight = false

/**
 * Aviso a los ADMIN por Telegram, con dedup: una sola alerta por día
 * (`ai:alert:{día}` con límite 1 + flag en proceso para no acumular).
 */
async function maybeAlertGlobalCap(day: string, used: number): Promise<void> {
  if (alertInFlight) return
  alertInFlight = true
  try {
    const { db } = await import("@/lib/db")
    const { sendTelegramMessage } = await import("@/lib/telegram")
    const { checkRateLimit } = await import("@/lib/rate-limit")

    const rl = await checkRateLimit(`ai:alert:${day}`, 1, DAY_MS)
    if (!rl.allowed) return

    const admins = await db.telegramAuth.findMany({ where: { role: "ADMIN" } })
    const msg =
      `⚠️ Gasto de IA al ${Math.round((used / AI_GLOBAL_DAILY_LIMIT) * 100)}% del cap diario ` +
      `(${used}/${AI_GLOBAL_DAILY_LIMIT}). Revisa /admin si sigue subiendo.`
    for (const admin of admins) {
      try {
        await sendTelegramMessage(admin.chatId, msg)
      } catch {
        // No bloquea el análisis por un fallo de alerta
      }
    }
  } catch (e) {
    logger.error("AI usage alert failed", { error: e instanceof Error ? e.message : String(e) })
  } finally {
    alertInFlight = false
  }
}
