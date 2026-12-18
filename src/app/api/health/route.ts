import { NextResponse, type NextRequest } from "next/server"
import { db } from "@/lib/db"
import { analysisQueue } from "@/lib/queue"
import { logger } from "@/lib/logger"
import { checkPayPalDeep } from "@/lib/paypal-health"

export const dynamic = "force-dynamic"

export async function GET(req?: NextRequest) {
  const checks: Record<string, { status: string; latencyMs?: number; detail?: string }> = {}
  let overallStatus = "ok"
  const start = Date.now()
  // Chequeo profundo opt-in: hace llamadas REALES a PayPal (token + sonda).
  // Por defecto el health sigue siendo barato y sin red externa.
  const deep = req?.nextUrl?.searchParams?.get("deep") === "1"

  try {
    const dbStart = Date.now()
    await db.$queryRaw`SELECT 1`
    checks.database = { status: "ok", latencyMs: Date.now() - dbStart }
  } catch {
    checks.database = { status: "error" }
    overallStatus = "degraded"
  }

  try {
    const userCount = await db.user.count()
    checks.users = { status: "ok", latencyMs: userCount }
  } catch {
    checks.users = { status: "error" }
  }

  // Groq key check
  try {
    const groqKey = process.env.GROQ_API_KEY
    checks.groq = {
      status: groqKey ? "ok" : "degraded",
      detail: groqKey ? "1 clave configurada" : "No configurada"
    }
    if (!groqKey) overallStatus = "degraded"
  } catch {
    checks.groq = { status: "error", detail: "No se pudo verificar" }
    overallStatus = "degraded"
  }

  // PayPal config check (PHASE 2): solo diagnóstico — presencia de variables
  // y clasificación sandbox/live de la URL. NUNCA se imprimen valores.
  try {
    const missing: string[] = []
    if (!process.env.PAYPAL_CLIENT_ID) missing.push("PAYPAL_CLIENT_ID")
    if (!process.env.PAYPAL_CLIENT_SECRET) missing.push("PAYPAL_CLIENT_SECRET")

    const apiUrl = process.env.PAYPAL_API_URL
    const environment = !apiUrl ? "live (URL por defecto)" : apiUrl.includes("sandbox") ? "sandbox" : "live"

    if (missing.length > 0) {
      checks.paypal = {
        status: "degraded",
        detail: `Faltan: ${missing.join(", ")} · entorno: ${environment}`
      }
      overallStatus = "degraded"
    } else {
      checks.paypal = { status: "ok", detail: `Configurado · entorno: ${environment}` }
    }
  } catch {
    checks.paypal = { status: "error", detail: "No se pudo verificar" }
    overallStatus = "degraded"
  }

  // Chequeo PROFUNDO de PayPal (?deep=1): token request real + sonda a la API
  // de órdenes. Responde "¿este servidor llega a PayPal y las credenciales
  // sirven?" — sin imprimir token, client id ni secret.
  if (deep) {
    try {
      const result = await checkPayPalDeep()
      const ok = result.reachable && result.credentials_valid && result.api_reachable && result.api_authorized
      checks.paypalDeep = {
        status: ok ? "ok" : "degraded",
        latencyMs: result.latencyMs,
        detail:
          `reachable=${result.reachable} · credentials_valid=${result.credentials_valid}` +
          ` · api_reachable=${result.api_reachable} · api_authorized=${result.api_authorized}` +
          ` · entorno: ${result.environment}` +
          (result.error ? ` · error: ${result.error}` : "")
      }
      if (!ok) overallStatus = "degraded"
    } catch {
      checks.paypalDeep = { status: "error", detail: "No se pudo verificar" }
      overallStatus = "degraded"
    }
  }

  // QvaPay config check (FASE B/C): presencia de credenciales + estado del
  // flag de checkout. SIN valores. "disabled" es el estado ESPERADO mientras
  // la cuenta comercial esté pendiente → NO degrada el health global.
  try {
    const missing: string[] = []
    if (!process.env.QVAPAY_APP_ID) missing.push("QVAPAY_APP_ID")
    if (!process.env.QVAPAY_APP_SECRET) missing.push("QVAPAY_APP_SECRET")
    const checkout =
      process.env.NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED === "true" ? "checkout: activo" : "checkout: inactivo"

    checks.qvapay =
      missing.length > 0
        ? { status: "disabled", detail: `No configurado (${missing.join(", ")}) · ${checkout}` }
        : { status: "ok", detail: `Configurado · ${checkout}` }
  } catch {
    checks.qvapay = { status: "error", detail: "No se pudo verificar" }
  }

  // TropiPay (tarjeta, EUR): presencia de credenciales + entorno del servidor
  // (el SDK apunta a DESARROLLO por defecto) + estado del checkout.
  // SIN valores. "disabled" es el estado esperado mientras no se configuren
  // credenciales → NO degrada el health global.
  try {
    const missing: string[] = []
    if (!process.env.TROPIPAY_CLIENT_ID) missing.push("TROPIPAY_CLIENT_ID")
    if (!process.env.TROPIPAY_CLIENT_SECRET) missing.push("TROPIPAY_CLIENT_SECRET")
    if (!process.env.TROPIPAY_WEBHOOK_SECRET) missing.push("TROPIPAY_WEBHOOK_SECRET")
    const server = process.env.TROPIPAY_SERVER || "https://tropipay-dev.herokuapp.com"
    const environment = server.includes("tropipay-dev") ? "desarrollo" : "producción"
    const checkout = process.env.NEXT_PUBLIC_TROPIPAY_ENABLED === "true" ? "checkout: activo" : "checkout: inactivo"

    checks.tropipay =
      missing.length > 0
        ? {
            status: "disabled",
            detail: `No configurado (${missing.join(", ")}) · entorno: ${environment} · ${checkout}`
          }
        : {
            status: "ok",
            detail: `Configurado · entorno: ${environment} · webhook: firmado · ${checkout}`
          }
  } catch {
    checks.tropipay = { status: "error", detail: "No se pudo verificar" }
  }

  // Cache check
  try {
    const cacheCount = await db.cache.count()
    const expiredCount = await db.cache.count({ where: { expiresAt: { lt: new Date() } } })
    checks.cache = {
      status: "ok",
      detail: `${cacheCount} entradas (${expiredCount} expiradas)`
    }
  } catch {
    checks.cache = { status: "degraded", detail: "No disponible" }
  }

  // Rate limit check
  try {
    const rateLimitCount = await db.rateLimit.count()
    checks.rateLimit = { status: "ok", detail: `${rateLimitCount} entradas` }
  } catch {
    checks.rateLimit = { status: "degraded", detail: "No disponible" }
  }

  // Feature flags check
  try {
    const flagsCount = await db.appConfig.count({ where: { key: { startsWith: "feature:" } } })
    checks.featureFlags = { status: "ok", detail: `${flagsCount} flags configurados` }
  } catch {
    checks.featureFlags = { status: "degraded", detail: "No disponible" }
  }

  const queueStats = await analysisQueue.getStats()
  checks.queue = {
    status: queueStats.failed > 0 ? "degraded" : "ok",
    latencyMs: queueStats.pending,
    detail: `${queueStats.pending} pendientes, ${queueStats.processing} procesando, ${queueStats.failed} fallidos`
  }

  const memUsage = process.memoryUsage()
  const heapUsedMB = Math.round(memUsage.heapUsed / 1024 / 1024)
  const heapTotalMB = Math.round(memUsage.heapTotal / 1024 / 1024)
  checks.memory = {
    status: heapUsedMB > 500 ? "degraded" : "ok",
    latencyMs: heapUsedMB,
    detail: `${heapUsedMB}MB / ${heapTotalMB}MB`
  }
  if (heapUsedMB > 400) {
    logger.warn(`[MEMORY WARNING] ${heapUsedMB}MB used — near Render free tier limit`)
  }

  const response = {
    status: overallStatus,
    version: process.env.npm_package_version || "3.0.0",
    // Momento real del build. Antes era la constante "2026-07-04-final" ⇒ el
    // healthcheck informaba siempre de la misma fecha y era IMPOSIBLE saber
    // si un deploy había entrado en producción (fue justo lo que escondió
    // los 5 despliegues fallidos seguidos). Se deriva del arranque del
    // proceso (≈ hora del deploy) y Render añade `RENDER_GIT_COMMIT`.
    buildTime: new Date(Date.now() - Math.round(process.uptime() * 1000)).toISOString(),
    buildCommit: process.env.RENDER_GIT_COMMIT || null,
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    totalLatencyMs: Date.now() - start,
    checks,
    queue: queueStats,
    memory: {
      heapUsedMB,
      heapTotalMB,
      rssMB: Math.round(memUsage.rss / 1024 / 1024)
    }
  }

  return NextResponse.json(response, {
    status: overallStatus === "ok" ? 200 : 503,
    headers: {
      "Cache-Control": "no-cache, no-store, must-revalidate"
    }
  })
}
