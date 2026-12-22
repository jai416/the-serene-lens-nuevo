import { analyzeSkinWithGroq } from "@/lib/groq"
import { consumeAiUsage } from "@/lib/ai-usage"
import { checkAndDeductUsage } from "@/lib/usage"
import { buildAnalysisCacheKey, getCachedAnalysis, setCachedAnalysis } from "@/lib/analysis-cache"
import { AnalysisRepository } from "@/lib/repositories"
import { logger, getCorrelationId } from "@/lib/logger"
import { getWeather, buildClimateContext } from "@/lib/weather"
import { buildObservations, parseObservations } from "@/lib/analysis-shape"

export class AnalysisError extends Error {
  constructor(
    message: string,
    public code: "VALIDATION" | "USAGE_LIMIT" | "COMPRESSION" | "AI_ERROR" | "DB_ERROR" | "UNKNOWN",
    public cause?: unknown
  ) {
    super(message)
    this.name = "AnalysisError"
  }
}

function mapAiError(e: unknown): AnalysisError {
  const msg = e instanceof Error ? e.message : String(e)
  if (msg.includes("429")) {
    return new AnalysisError("El servidor de IA está saturado. Espera 30 segundos y vuelve a intentar.", "AI_ERROR", e)
  }
  if (msg.includes("empty response") || msg.includes("invalid JSON")) {
    return new AnalysisError(
      "La foto no tiene suficiente definición. Asegúrate de tener buena luz y enfocar bien tu rostro.",
      "AI_ERROR",
      e
    )
  }
  if (msg.includes("timeout") || msg.includes("AbortError")) {
    return new AnalysisError(
      "La conexión tardó demasiado. Revisa tu internet o intenta con menos fotos.",
      "AI_ERROR",
      e
    )
  }
  if (msg.includes("blurry") || msg.includes("dark") || msg.includes("iluminación")) {
    return new AnalysisError(
      "La foto está oscura o borrosa. Busca buena luz natural y sostén el teléfono firme.",
      "VALIDATION",
      e
    )
  }
  return new AnalysisError("Error al procesar el análisis. Verifica tu conexión e intenta de nuevo.", "AI_ERROR", e)
}

function normalizeAnalysisResult(result: Record<string, unknown>) {
  const skinType =
    (result as { tipoDePiel?: string; skinType?: string })?.tipoDePiel ||
    (result as { skinType?: string })?.skinType ||
    null
  const observationsRaw = (result as { observations?: string | unknown[] })?.observations || []
  const observations =
    typeof observationsRaw === "string"
      ? [observationsRaw]
      : (observationsRaw as { detalle?: string }[]).map((o) => o.detalle || String(o))
  const recommendations =
    (result as { recomendaciones?: string[]; recommendations?: string[] })?.recomendaciones ||
    (result as { recomendaciones?: string[]; recommendations?: string[] })?.recommendations ||
    []
  const routineRaw = (
    result as { rutina?: { manana?: string[]; noche?: string[] }; routine?: { morning?: string[]; evening?: string[] } }
  )?.rutina
  const routine = routineRaw
    ? JSON.parse(
        JSON.stringify(routineRaw)
          .replace(/"manana"/g, '"morning"')
          .replace(/"noche"/g, '"evening"')
      )
    : (result as { routine?: { morning?: string[]; evening?: string[] } })?.routine || null
  return { skinType, observations, recommendations, routine }
}

/**
 * M3.5.21 — Materialización de un resultado YA obtenido (flujo normal y
 * camino de recuperación cuando existe job.result: NUNCA re-llama a la IA).
 * Normalización + SkinAnalysis + efectos secundarios (diario, referido,
 * insignias) idénticos al flujo normal.
 *
 * F3 — `opts.jobId` liga el `SkinAnalysis` al job (unique en BD): dos
 * materializaciones del MISMO job (carrera recuperación↔worker o crash
 * entre crear y vincular) no pueden crear dos filas — la segunda recibe
 * P2002 y el llamador reutiliza la fila ganadora.
 */
export async function materializeAnalysis(
  userId: string,
  body: Record<string, string>,
  result: Record<string, unknown>,
  opts?: { jobId?: string }
) {
  const { skinType, observations, recommendations, routine } = normalizeAnalysisResult(result)

  let analysis
  try {
    analysis = await AnalysisRepository.create({
      userId,
      clientId: body.clientId || null,
      ...(opts?.jobId ? { jobId: opts.jobId } : {}), // F3: solo en flujos con job
      skinType,
      concerns: body.concerns || null,
      observations: buildObservations(result, {
        skinType,
        observations,
        recommendations,
        routine
      }),
      recommendations: JSON.stringify(recommendations),
      routine: routine ? JSON.stringify(routine) : null
    })
  } catch (e) {
    throw new AnalysisError(
      "Error al guardar el resultado. El análisis se completó pero no se pudo registrar.",
      "DB_ERROR",
      e
    )
  }

  // Auto-save diary entry after analysis completes
  try {
    const { db } = await import("@/lib/db")

    const scoreFields = [
      String((result as Record<string, unknown>)?.texture || ""),
      String((result as Record<string, unknown>)?.pores || ""),
      String((result as Record<string, unknown>)?.shine || ""),
      String((result as Record<string, unknown>)?.uniformity || ""),
      String((result as Record<string, unknown>)?.apparentSensitivity || ""),
      String((result as Record<string, unknown>)?.apparentOil || "")
    ].filter(Boolean)

    const positiveValues = [
      "uniform",
      "barely visible",
      "low",
      "baja",
      "uniforme",
      "poco visibles",
      "poco visible",
      "leve",
      "bajo",
      "minimo",
      "mínimo"
    ]
    const normalCount = scoreFields.filter((f) => positiveValues.includes(f.toLowerCase())).length
    const severityValues = ["moderado", "moderate", "visible", "noticeable", "alto", "high", "severo", "severe"]
    const badCount = scoreFields.filter((f) => severityValues.includes(f.toLowerCase())).length
    const score = Math.round(((normalCount - badCount + scoreFields.length) / (scoreFields.length * 2)) * 100)

    const topObservations = observations.slice(0, 3).join(", ")
    const notes = `Análisis automático: tipo ${skinType || "desconocido"}, ${topObservations || "sin observaciones destacadas"}`

    const today = new Date()
    today.setHours(0, 0, 0, 0)

    await db.skinDiary.upsert({
      where: { userId_date: { userId, date: today } },
      update: { feeling: score, notes },
      create: { userId, date: today, feeling: score, notes }
    })
  } catch (e) {
    logger.error("Diary auto-save failed", {
      userId,
      skinType,
      error: e instanceof Error ? e.message : String(e),
      correlationId: getCorrelationId() || undefined
    })
  }

  // Check referral completion after first analysis
  try {
    const { checkAndCompleteReferral } = await import("./group.service")
    await checkAndCompleteReferral(userId)
  } catch (e) {
    logger.error("Referral check failed", {
      userId,
      error: e instanceof Error ? e.message : String(e),
      correlationId: getCorrelationId() || undefined
    })
  }

  // Check and award badges after analysis
  try {
    const { BadgeService } = await import("./badge.service")
    await BadgeService.checkAfterAnalysis(userId)
  } catch (e) {
    logger.error("Badge check failed", {
      userId,
      error: e instanceof Error ? e.message : String(e),
      correlationId: getCorrelationId() || undefined
    })
  }

  return analysis
}

/** M3.5.21 — Opciones del flujo por trabajos (job) de análisis. */
export interface ProcessAnalysisOptions {
  /** La cuota se descontó al CREAR el job: no descontar de nuevo. */
  skipDeduct?: boolean
  /** Persistir el resultado de la IA ANTES de materializar SkinAnalysis. */
  onResult?: (result: Record<string, unknown>) => Promise<void>
  /** Job dueño del cargo de cuota (para ligarlo en usageTracking). */
  jobId?: string
}

export const AnalysisService = {
  async processAnalysis(
    userId: string,
    files: File[],
    body: Record<string, string>,
    clientId?: string,
    opts?: ProcessAnalysisOptions
  ) {
    if (!opts?.skipDeduct) {
      const usage = await checkAndDeductUsage(userId, opts?.jobId ? { jobId: opts.jobId } : undefined)
      if (!usage.allowed) {
        throw new AnalysisError(usage.error || "Límite de análisis alcanzado", "USAGE_LIMIT")
      }
    }

    const oversized = files.find((f) => f.size > 10 * 1024 * 1024)
    if (oversized) throw new AnalysisError("Una imagen supera los 10MB", "VALIDATION")

    // Fetch analysis history for contextual AI + weather for real climate data
    let previousSkinType: string | null = null
    let previousObservations: string[] = []
    let historyContext = ""
    let climateContext = buildClimateContext(null, null, body.climate)
    // N3-FIX B: las MISMAS filas de la query take10 (sin consultas extra)
    // alimentan el fingerprint del historial de la key de caché v4.
    let historyRowsForCache: Array<{
      createdAt: Date
      skinType: string | null
      observations: string
      concerns: string | null
    }> = []
    try {
      const { db } = await import("@/lib/db")
      const user = await db.user.findUnique({
        where: { id: userId },
        select: { latitude: true, longitude: true }
      })

      // Fetch last 10 analyses for richer history context
      const pastAnalyses = await db.skinAnalysis.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: { skinType: true, observations: true, concerns: true, createdAt: true }
      })
      historyRowsForCache = pastAnalyses

      const latest = pastAnalyses[0]
      previousSkinType = latest?.skinType || null
      previousObservations = latest?.observations
        ? (() => {
            try {
              return JSON.parse(latest.observations)
            } catch {
              return []
            }
          })()
        : []

      // Build history summary from all past analyses
      if (pastAnalyses.length > 0) {
        const historyLines = pastAnalyses.slice(0, 5).map((a, i) => {
          const date = a.createdAt.toISOString().split("T")[0]
          const obs = parseObservations(a.observations)
          const topObs = obs.list.slice(0, 2).join(", ")
          return `[${date}] Tipo: ${a.skinType || "no determinado"}. ${a.concerns ? `Preocupaciones: ${a.concerns}.` : ""} ${topObs ? `Hallazgos: ${topObs}.` : ""}`
        })
        historyContext = `HISTORIAL DEL USUARIO:\n${historyLines.join("\n")}\n\nUsa este historial para dar seguimiento: si ves mejoras o empeoramientos, COMPARA y destaca los cambios. Menciona explícitamente "En tu último análisis vimos X, ahora notamos Y" y refiérete a patrones observados en el historial.`
      }

      if (user?.latitude != null && user?.longitude != null) {
        const weather = await getWeather(user.latitude, user.longitude)
        if (weather) {
          climateContext = `Clima actual: ${weather.temp}°C, ${weather.description}. Humedad: ${weather.humidity}%.`
        } else {
          climateContext = buildClimateContext(user.latitude, user.longitude, body.climate)
        }
      }
    } catch {
      // Context enrichment is optional — skip if DB or weather API fails
    }

    // Cache check — N3-FIX C/G: key v4 por equivalencia demostrable.
    // Todas las fotos (sin truncar) + usuario + clienta + contexto real del
    // prompt + historial (query take10) + flujo + versiones. Sin fotos
    // válidas → key null → MISS forzado (nunca una key reutilizable).
    const photosBase64 = await Promise.all(
      files.map(async (f) => Buffer.from(await f.arrayBuffer()).toString("base64"))
    )
    const cacheKey = buildAnalysisCacheKey({
      flow: "main",
      photosBase64,
      userId,
      clientId: body.clientId || null,
      age: body.age,
      concerns: body.concerns,
      climate: body.climate,
      routine: body.routine,
      historyRows: historyRowsForCache
    })
    const cached = cacheKey ? await getCachedAnalysis(cacheKey) : null
    if (cached) {
      const skinType = (cached as { skinType?: string })?.skinType || null
      const observations = (cached as { observations?: string[] })?.observations || []
      const recommendations = (cached as { recommendations?: string[] })?.recommendations || []
      const routine = (cached as { routine?: { morning?: string[]; evening?: string[] } })?.routine || null

      const analysis = await AnalysisRepository.create({
        userId,
        clientId: body.clientId || null,
        ...(opts?.jobId ? { jobId: opts.jobId } : {}), // F3: unicidad por job también en el camino de caché
        skinType,
        concerns: body.concerns || null,
        observations: buildObservations(cached as Record<string, unknown>, {
          skinType,
          observations,
          recommendations,
          routine
        }),
        recommendations: JSON.stringify(recommendations),
        routine: routine ? JSON.stringify(routine) : null
      })

      return { analysis, result: cached }
    }

    // Cap de gasto de IA (fix 9): se consume ANTES de llamar al proveedor.
    // El userId es el del job; si el cap salta, el worker lo clasifica como
    // VALIDATION (no reintentable) y el usuario ve un mensaje claro.
    const usage = await consumeAiUsage(userId)
    if (!usage.allowed) {
      throw new AnalysisError(
        usage.reason === "user_cap"
          ? "Has alcanzado tu límite diario de análisis de IA. Inténtalo mañana."
          : "El servicio está saturado. Inténtalo en unos minutos.",
        "VALIDATION"
      )
    }

    let result: Record<string, unknown>
    try {
      result = await analyzeSkinWithGroq(files, {
        age: body.age,
        concerns: body.concerns,
        gender: body.gender,
        climate: climateContext,
        routine: body.routine,
        previousSkinType: previousSkinType,
        previousObservations,
        history: historyContext
      })
      if (cacheKey) {
        await setCachedAnalysis(cacheKey, result).catch((e) => logger.error("Cache analysis failed", { error: e }))
      }
    } catch (e) {
      throw mapAiError(e)
    }

    // M3.5.21 §2: el resultado se PERSISTE (en el job) antes de materializar.
    // Fuera del catch de IA: sus errores NO se remapean (mantienen DB_ERROR
    // para que la clasificación del worker lo trate como reintentable).
    if (opts?.onResult) {
      try {
        await opts.onResult(result)
      } catch (e) {
        throw new AnalysisError("No se pudo persistir el resultado parcial en el job.", "DB_ERROR", e)
      }
    }

    const analysis = await materializeAnalysis(userId, body, result, { jobId: opts?.jobId })
    return { analysis, result }
  },

  /**
   * Análisis guest (sin registro): procesa las fotos y devuelve el resultado
   * SIN guardarlo en la base de datos. El límite (1/día por IP) lo controla la ruta.
   */
  async processGuestAnalysis(files: File[], body: Record<string, string>) {
    const oversized = files.find((f) => f.size > 10 * 1024 * 1024)
    if (oversized) throw new AnalysisError("Una imagen supera los 10MB", "VALIDATION")

    const climateContext = buildClimateContext(null, null, body.climate)

    // Cap de gasto de IA (fix 9): el guest no tiene userId ⇒ sólo computa en
    // la cubeta global.
    const usage = await consumeAiUsage(null)
    if (!usage.allowed) {
      throw new AnalysisError("El servicio está saturado. Inténtalo en unos minutos.", "VALIDATION")
    }

    let result: Record<string, unknown>
    try {
      result = await analyzeSkinWithGroq(files, {
        age: body.age,
        concerns: body.concerns,
        gender: body.gender,
        climate: climateContext,
        routine: body.routine
      })
    } catch (e) {
      throw mapAiError(e)
    }

    const { skinType, observations, recommendations, routine } = normalizeAnalysisResult(result)

    return {
      result: {
        ...result,
        skinType,
        observations,
        recommendations,
        routine
      }
    }
  }
}

/**
 * Saves an analysis and triggers evolution recalculation in the background.
 * Does not block the response — evolution is updated asynchronously.
 */
export async function saveAnalysisWithEvolution(
  userId: string,
  data: {
    skinType?: string | null
    concerns?: string | null
    observations: string
    recommendations: string
    routine?: string | null
  }
) {
  const analysis = await AnalysisRepository.create({
    userId,
    skinType: data.skinType || null,
    concerns: data.concerns || null,
    observations: data.observations,
    recommendations: data.recommendations,
    routine: data.routine || null
  })

  try {
    const { recalculateAndSaveEvolution } = await import("./evolution-calculator")
    recalculateAndSaveEvolution(userId).catch((e) => logger.error("Evolution calc failed", { error: e }))
  } catch {
    // evolution update is optional, don't block response
  }

  return analysis
}
