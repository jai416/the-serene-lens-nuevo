import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { db } from "@/lib/db"
import { AnalysisStream } from "@/lib/streaming"
import { unauthorized, serverError, error } from "@/lib/api-response"
import { validateCsrf } from "@/lib/csrf-middleware"
import { checkRateLimit } from "@/lib/rate-limit"
import { checkAndDeductUsage } from "@/lib/usage"
import { analyzeSkinWithGroq } from "@/lib/groq"
import { buildAnalysisCacheKey, getCachedAnalysis, setCachedAnalysis } from "@/lib/analysis-cache"
import { NextRequest } from "next/server"
import { logger } from "@/lib/logger"
import { getClientIp } from "@/lib/client-ip"

export async function POST(req: NextRequest) {
  try {
    if (!validateCsrf(req)) return error("CSRF token inválido", 403)
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) return unauthorized()

    const ip = getClientIp(req)
    const rl = await checkRateLimit(`analyze-stream:${session.user.id}:${ip}`, 5, 60 * 1000)
    if (!rl.allowed) {
      return error("Demasiadas solicitudes. Espera un minuto.")
    }

    const usage = await checkAndDeductUsage(session.user.id)
    if (!usage.allowed) return error(usage.error || "Límite alcanzado", 403)

    const stream = new AnalysisStream()
    const webStream = stream.createStream()

    stream.sendProgress("validating", "Validando datos de entrada...")

    const formData = await req.formData()
    const files = formData.getAll("photos") as File[]
    const concerns = formData.get("concerns") as string || ""

    if (files.length === 0) {
      stream.sendError("No se recibieron fotos")
      return new Response(webStream, {
        headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" },
      })
    }

    // Cache check — N3-FIX C/H: namespace independiente (`flow:stream`) con
    // TODAS las fotos y usuario/clientId hasheados. El prompt de Stream es
    // `analyzeSkinWithGroq(files)` SIN contexto → age/concerns/climate/
    // routine/history NO se pasan al builder (además el builder los
    // enmascara para flow=stream): ningún cambio en ellos puede producir
    // misses artificiales, y Main jamás consume estas entradas.
    const photosBase64 = await Promise.all(
      files.map(async (f) => Buffer.from(await f.arrayBuffer()).toString("base64"))
    )
    const cacheKey = buildAnalysisCacheKey({
      flow: "stream",
      photosBase64,
      userId: session.user.id,
      clientId: null, // Stream no trabaja por clienta (sin clientId en su contrato)
    })
    const cached = cacheKey ? await getCachedAnalysis(cacheKey) : null
    if (cached) {
      stream.sendProgress("saving", "Usando análisis en caché...")
      const analysis = await db.skinAnalysis.create({
        data: {
          userId: session.user.id,
          skinType: (cached.skinType as string) || null,
          concerns: concerns || null,
          observations: JSON.stringify(cached.observations || []),
          recommendations: JSON.stringify(cached.recommendations || []),
          routine: cached.routine ? JSON.stringify(cached.routine) : null,
        },
      })
      const { recalculateAndSaveEvolution } = await import("@/lib/services/evolution-calculator")
      recalculateAndSaveEvolution(session.user.id).catch((e) => logger.error("Evolution calc failed", { error: e }))
      stream.sendComplete({ analysisId: analysis.id, result: cached })
      return new Response(webStream, {
        headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" },
      })
    }

    stream.sendProgress("compressing", "Comprimiendo imágenes...")

    stream.sendProgress("analyzing-texture", "Analizando textura de la piel...")

    const result = await analyzeSkinWithGroq(files)
    if (cacheKey) {
      await setCachedAnalysis(cacheKey, result).catch((e) => logger.error("Cache analysis failed", { error: e }))
    }

    stream.sendProgress("saving", "Guardando resultados...")

    const analysis = await db.skinAnalysis.create({
      data: {
        userId: session.user.id,
        skinType: (result.skinType as string) || null,
        concerns: concerns || null,
        observations: JSON.stringify(result.observations || []),
        recommendations: JSON.stringify(result.recommendations || []),
        routine: result.routine ? JSON.stringify(result.routine) : null,
      },
    })

    const { recalculateAndSaveEvolution } = await import("@/lib/services/evolution-calculator")
    recalculateAndSaveEvolution(session.user.id).catch((e) => logger.error("Evolution calc failed", { error: e }))

    stream.sendComplete({ analysisId: analysis.id, result })

    return new Response(webStream, {
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" },
    })
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e)
    if (msg.includes("ETIMEDOUT") || msg.includes("fetch failed")) {
      return error("El servicio de análisis IA está temporalmente no disponible.", 503)
    }
    return serverError(e)
  }
}
