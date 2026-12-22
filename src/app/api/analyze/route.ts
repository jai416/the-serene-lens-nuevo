import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { ok, error, unauthorized } from "@/lib/api-response"
import { validateCsrf } from "@/lib/csrf-middleware"
import { checkRateLimit } from "@/lib/rate-limit"
import { isRedisConfigured } from "@/lib/redis"
import { AnalysisService, AnalysisError } from "@/lib/services/analysis.service"
import { analysisQueue, IdempotencyConflictError } from "@/lib/queue"
import { db } from "@/lib/db"
import { logger } from "@/lib/logger"
import { analysisBodySchema } from "@/lib/validations"
import { getClientIp, getSubnetKey } from "@/lib/client-ip"
import { basePlan, isEstheticianPlan } from "@/lib/pricing"
import { isValidIdempotencyKey } from "@/lib/analysis-jobs"
import { validateServiceKey, type ServiceKeyIdentity } from "@/lib/service-key"

export async function POST(req: NextRequest) {
  const startTime = Date.now()
  try {
    // 1. AUTH — sesión (web), ServiceKey (G3) o x-api-key heredado (Telegram)
    const session = await getServerSession(authOptions)
    const apiKey = req.headers.get("x-api-key")
    const authHeader = req.headers.get("authorization")
    const bearerToken = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null
    const hasSession = Boolean(session?.user)
    const hasServiceKey = bearerToken !== null
    const hasLegacyKey = apiKey !== null

    let userId: string
    let userPlan: string = "FREE"
    let userRole: string = "USER"
    let serviceIdentity: ServiceKeyIdentity | null = null

    // §3B/D — credenciales incompatibles: rechazo EXPLÍCITO, sin fallback silencioso
    if (hasServiceKey && hasSession) return error("Credenciales ambiguas", 400)
    if (hasServiceKey && hasLegacyKey) return error("Credenciales ambiguas", 400)

    if (hasServiceKey) {
      // Rama ServiceKey (G3): la identidad proviene SOLO del registro persistido;
      // el cliente no puede elegir userId (ni por header ni por body: allowlist).
      try {
        serviceIdentity = await validateServiceKey(bearerToken)
      } catch {
        serviceIdentity = null // fail-closed: un error interno jamás autentica
      }
      // inválida / malformada / revocada / expirada → misma respuesta genérica
      if (!serviceIdentity) return error("No autorizado", 401)
      // scope analyze:write (CSV persistido): comparación exacta, sin atajos
      if (!serviceIdentity.scopes.includes("analyze:write")) return error("Permisos insuficientes", 403)
      const user = await db.user.findUnique({
        where: { id: serviceIdentity.userId },
        select: { id: true, plan: true, role: true }
      })
      if (!user) return unauthorized() // cascada FK: no esperado
      userId = user.id
      userPlan = user.plan
      userRole = user.role
    } else if (session?.user) {
      if (!validateCsrf(req)) return error("CSRF token inválido", 403)
      const user = await db.user.findUnique({
        where: { id: session.user.id },
        select: { id: true, plan: true, role: true }
      })
      if (!user) return unauthorized()
      userId = user.id
      userPlan = user.plan
      userRole = user.role
    } else if (apiKey === process.env.TELEGRAM_BOT_SECRET_TOKEN) {
      // Rama heredada del bot (antes G3): acepta JSON y multipart; un cuerpo no
      // parseable es un 400 claro, nunca un 500 (defecto corregido con
      // autorización del dueño; inventario de consumidores: ninguno en el repo).
      let telegramId: unknown
      try {
        if ((req.headers.get("content-type") || "").includes("multipart/form-data")) {
          const legacyForm = await req.clone().formData()
          telegramId = legacyForm.get("telegramId")
        } else {
          telegramId = (await req.clone().json())?.telegramId
        }
      } catch {
        return error("Cuerpo inválido", 400)
      }
      if (!telegramId) return error("telegramId requerido para autenticación por API key", 401)

      const user = await db.user.findFirst({
        where: { telegramId: String(telegramId) },
        select: { id: true, plan: true, role: true }
      })
      if (!user) return error("Usuario de Telegram no encontrado", 404)
      userId = user.id
      userPlan = user.plan
      userRole = user.role
    } else {
      // GUEST — 1 análisis gratis sin registro (1 por IP cada 24h)
      if (!validateCsrf(req)) return error("CSRF token inválido", 403)

      // Primero se valida TODO; el intento diario solo se consume con datos válidos
      // (un body no-multipart es un 400 claro, nunca un 500).
      let guestFormData: FormData
      try {
        guestFormData = await req.formData()
      } catch {
        return error("Formato de petición inválido: se espera multipart/form-data", 400)
      }
      const guestPhotos = guestFormData.getAll("photos") as File[]
      if (!guestPhotos || guestPhotos.length === 0) return error("Se requieren fotos")

      // FASE A — consentimiento explícito de tratamiento de fotos por IA
      // (checkbox del paso "Consentimiento"; versión aceptada:2026-12).
      if (guestFormData.get("consentAccepted") !== "true") {
        return error("Debes aceptar el consentimiento de tratamiento de fotos por IA para analizar", 400)
      }

      const guestBody: Record<string, string> = {}
      for (const key of ["age", "gender", "climate", "concerns", "routine", "language"]) {
        const val = guestFormData.get(key)
        if (val) guestBody[key] = val as string
      }
      const guestParsed = analysisBodySchema.safeParse(guestBody)
      if (!guestParsed.success) {
        return error("Datos inválidos: " + guestParsed.error.issues.map((i) => i.message).join(", "))
      }

      const ip = getClientIp(req)
      const guestKey = `analyze:guest:${ip}`
      logger.info("Guest rate limit check", { guestKey, redisConfigured: isRedisConfigured() })
      const rl = await checkRateLimit(guestKey, 1, 24 * 60 * 60 * 1000)
      logger.info("Guest rate limit result", { guestKey, allowed: rl.allowed, remaining: rl.remaining })
      if (!rl.allowed) {
        return error("Ya usaste tu análisis gratis de hoy. Crea una cuenta gratis y ten 3 análisis al mes.", 429)
      }

      // Segunda capa (fix 7): cubeta por SUBRED para que VPN + emails
      // temporales no farmeen el análisis gratis cambiando de IP.
      // 10/día por subred es alto para no penalizar CGNAT compartido
      // (habitual en Cuba), pero corta el farmeo masivo.
      const GUEST_SUBNET_DAILY_LIMIT = 10
      const subnetKey = `analyze:guest-subnet:${getSubnetKey(ip)}`
      const rlSubnet = await checkRateLimit(subnetKey, GUEST_SUBNET_DAILY_LIMIT, 24 * 60 * 60 * 1000)
      if (!rlSubnet.allowed) {
        return error("Demasiados análisis anónimos desde tu red hoy. Crea una cuenta gratis para seguir.", 429)
      }

      try {
        const { result } = await AnalysisService.processGuestAnalysis(guestPhotos, guestBody)
        logger.info("Guest analysis completed", { ip, duration: Date.now() - startTime })
        return ok({ guest: true, result })
      } catch (e) {
        // Se devuelve el intento si la IA falló (no era culpa del usuario)
        const { clearRateLimit } = await import("@/lib/rate-limit")
        await clearRateLimit(guestKey).catch(() => {})
        throw e
      }
    }

    // 2. ESTHETICIAN — bypass de límites diarios
    const isEsthetician = userRole === "ESTHETICIAN" || isEstheticianPlan(userPlan)

    // ── Lectura única del FormData (M3.5.21: todo pasa por trabajo) ──
    // Un cuerpo no-multipart (p. ej. JSON) no debe caer al 500 genérico: es un
    // 400 del cliente (mismo patrón que la rama guest y la rama legacy).
    let formData: FormData
    try {
      formData = await req.formData()
    } catch {
      return error("Formato de petición inválido: se espera multipart/form-data", 400)
    }
    const photos = formData.getAll("photos") as File[]
    if (!photos || photos.length === 0) return error("Se requieren fotos")

    // FASE A — consentimiento explícito exigido al servidor (defensa en
    // profundidad: el UI ya lo exige en el paso "Consentimiento").
    if (formData.get("consentAccepted") !== "true") {
      return error("Debes aceptar el consentimiento de tratamiento de fotos por IA para analizar", 400)
    }

    // GDPR — constancia del consentimiento: si el usuario no lo registró en el
    // alta (p. ej. se registró con Google), se guarda la fecha la primera vez
    // que acepta antes de analizar. No bloquea: el paso "Consentimiento" ya es
    // obligatorio para poder analizar.
    try {
      await db.user.updateMany({
        where: { id: userId, biometricConsentAt: null },
        data: { biometricConsentAt: new Date() }
      })
    } catch (e) {
      logger.warn("Could not stamp biometric consent", { userId, errorType: e instanceof Error ? e.name : "unknown" })
    }

    const body: Record<string, string> = {}
    for (const key of ["concerns", "age", "gender", "climate", "routine", "language", "clientId"]) {
      const val = formData.get(key)
      if (val) body[key] = val as string
    }

    const parsed = analysisBodySchema.safeParse(body)
    if (!parsed.success) {
      return error("Datos inválidos: " + parsed.error.issues.map((i) => i.message).join(", "), 400)
    }

    // ── Idempotency-Key: validada por el servidor (nunca confiada a ciegas) ──
    const idemHeader = req.headers.get("idempotency-key")
    const idemField = formData.get("idempotencyKey")
    const rawKey = (idemHeader ?? (typeof idemField === "string" ? idemField : null))?.trim() || null
    if (rawKey && !isValidIdempotencyKey(rawKey)) return error("Idempotency-Key inválida", 400)

    // ── clientId: validación de PROPIETARIO (jamás un id de otra esteticista) ──
    if (body.clientId) {
      const client = await db.client.findUnique({ where: { id: body.clientId }, select: { estheticianId: true } })
      if (!client || client.estheticianId !== userId)
        return error("La clienta indicada no pertenece a este usuario", 400)
    }

    // 3. LÍMITE DIARIO (sólo plan FREE): SkinAnalysis de hoy + trabajos
    //    activos de hoy → la cola no permite saltarse el límite. Los planes
    //    ilimitados NO se limitan aquí (su cuota real es la mensual, en
    //    usage.ts) y Esteticista tiene su propio bypass.
    if (!isEsthetician && basePlan(userPlan) === "FREE") {
      const todayStart = new Date()
      todayStart.setHours(0, 0, 0, 0)

      const [todayCount, activeJobs] = await Promise.all([
        db.skinAnalysis.count({ where: { userId, createdAt: { gte: todayStart } } }),
        db.analysisJob.count({
          where: { userId, status: { in: ["PENDING", "PROCESSING"] }, createdAt: { gte: todayStart } }
        })
      ])

      if (todayCount + activeJobs >= 3) {
        return error("Has alcanzado tus 3 análisis del plan gratuito. Se reinician el día 1 del próximo mes.", 429)
      }
    }

    // 4. RATE LIMIT por sesión+IP (anti-abuso)
    const ip = getClientIp(req)
    const rl = await checkRateLimit(`analyze:${userId}:${ip}`, 5, 60 * 1000)
    if (!rl.allowed) {
      return error("Demasiadas solicitudes. Espera un minuto antes de intentar de nuevo.")
    }

    // 5. TRABAJO PERSISTENTE E IDEMPOTENTE (M3.5.21) → respuesta inmediata202
    //    El cliente NO debe reintentar sin conservar la Idempotency-Key: la
    //    repetición devuelve el MISMO jobId (sin segunda llamada de IA).
    logger.info("Analysis job requested", {
      userId,
      photoCount: photos.length,
      hasKey: Boolean(rawKey),
      // FASE A — auditoría ligera del consentimiento (versión aceptada en el
      // UI; sin sistema nuevo, igual que la clave de idempotencia)
      consentVersion: "2026-12",
      // auditoría ligera (sin sistema nuevo): solo metadatos de la clave, NUNCA el header ni el secreto
      ...(serviceIdentity ? { serviceKeyId: serviceIdentity.keyId, serviceKeyPrefix: serviceIdentity.keyPrefix } : {})
    })
    const job = await analysisQueue.add(userId, photos, body, {
      idempotencyKey: rawKey,
      clientId: body.clientId || null
    })
    logger.info("Analysis job accepted", { jobId: job.jobId, position: job.position, deduped: job.deduped })

    return NextResponse.json(
      {
        success: true,
        status: "PENDING",
        message: "Tu análisis está en proceso. No necesitas reintentar: esta página lo recuperará automáticamente.",
        jobId: job.jobId,
        position: job.position,
        deduped: job.deduped
      },
      { status: 202 }
    )
  } catch (e) {
    const duration = Date.now() - startTime
    if (e instanceof IdempotencyConflictError) {
      return error(e.message, 409)
    }
    if (e instanceof AnalysisError) {
      const statusMap: Record<string, number> = {
        VALIDATION: 400,
        USAGE_LIMIT: 403,
        COMPRESSION: 400,
        AI_ERROR: 502,
        DB_ERROR: 500,
        UNKNOWN: 500
      }
      const status = statusMap[e.code] || 500
      logger.error("Analysis failed", { duration, code: e.code, message: e.message })
      return error(e.message, status)
    }
    logger.error("Analysis failed", { duration, error: e })
    const msg = e instanceof Error ? e.message : String(e)
    if (msg.includes("ETIMEDOUT") || msg.includes("fetch failed") || msg.includes("timeout")) {
      return error(
        "El servicio de análisis IA está temporalmente no disponible. Intenta de nuevo en unos minutos.",
        503
      )
    }
    return error("Error al analizar las imágenes. Intenta de nuevo.", 500)
  }
}
