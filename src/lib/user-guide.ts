import { db } from "@/lib/db"
import { getPlan, PACK_EXPIRY_DAYS } from "@/lib/pricing"
import { getUsageInfo } from "@/lib/usage"
import type { GuideFailureCause, GuideTextKey, GuideUrgency } from "@/lib/guide-copy"

export type { GuideFailureCause, GuideTextKey, GuideUrgency } from "@/lib/guide-copy"

/**
 * GUÍA DE USUARIO — "enséñale al usuario el siguiente paso cuando está perdido".
 *
 * Problema medido en producción: usuarios registrados que se quedan atascados en
 * el flujo (sin análisis, con un análisis fallido, con un plan que no usan) y
 * nadie les dice qué hacer. Este módulo convierte el estado REAL del usuario en
 * 1–3 pasos accionables.
 *
 * Diseño (dos capas, separadas a propósito):
 *
 *   1. CAPA DE DECISIÓN (pura, sin BD, sin I/O) — `buildGuideSteps(state, now)`.
 *      Recibe un `GuideState` ya calculado y devuelve los pasos. Es 100%
 *      testeable y es la única fuente de verdad de las REGLAS.
 *
 *   2. CAPA DE DATOS (BD) — `getGuideState(userId)` y `getStuckUserGuides()`.
 *      Solo lee y traduce filas de BD al `GuideState`. No decide nada.
 *
 * La UI web usa las claves de traducción (`titleKey`, `descriptionKey`,
 * `actionLabelKey`); el bot de Telegram usa el diccionario `es` de las mismas
 * claves. Así no hay copy duplicado ni texto suelto.
 *
 * REGLA DE ORO: el paso PRINCIPAL es siempre el más pequeño que desbloquea al
 * usuario (primero lo que está roto, luego lo que falta, y solo después el
 * crecimiento). Los pasos secundarios son de urgencia baja y se pueden omitir.
 */

/** Un paso accionable. */
export interface GuideStep {
  /** Id semántico estable (tests, logs, deduplicación). */
  id: string
  titleKey: GuideTextKey
  descriptionKey: GuideTextKey
  actionLabelKey: GuideTextKey
  /** Ruta INTERNA de la app (siempre existente — ver `GUIDE_ROUTES`). */
  href: string
  urgency: GuideUrgency
  /** Datos reales del usuario para interpolar en la descripción. */
  params?: Record<string, string | number>
  /** Metadatos opcionales (p. ej. la causa del fallo). */
  meta?: { cause?: GuideFailureCause }
}

/** Hechos puros del usuario (sin `Date` fuera de los campos de fecha). */
export interface GuideState {
  userId: string
  plan: string
  /** Plan con análisis ilimitados (Premium/Pro/Pro+/Esteticista). */
  isUnlimited: boolean
  /** Límite mensual del plan (Infinity si es ilimitado). */
  monthlyLimit: number
  trialEndsAt: Date | null
  createdAt: Date
  lastActivityAt: Date | null
  analysisCount: number
  lastAnalysisAt: Date | null
  lastAnalysisId: string | null
  /** Último job fallido (si lo hubo) con su causa deducida. */
  lastFailure: { at: Date; cause: GuideFailureCause; delivered: boolean } | null
  /** Análisis que le quedan al usuario (0 si es ilimitado). */
  remainingAnalyses: number
  /** Ha usado alguna función premium (diario, comunidad, desafíos, packs…). */
  hasUsedProFeature: boolean
  /** Ha pagado alguna vez. */
  hasPaid: boolean
}

/** Facts crudos (lo que sale de la BD) antes de derivar el estado. */
interface GuideFacts {
  userId: string
  plan: string
  trialEndsAt: Date | null
  createdAt: Date
  lastActivityAt: Date | null
  analysisCount: number
  lastAnalysisAt: Date | null
  lastAnalysisId: string | null
  failure: { at: Date; cause: GuideFailureCause; delivered: boolean } | null
  isUnlimited: boolean
  monthlyLimit: number
  remainingAnalyses: number
  hasUsedProFeature: boolean
  hasPaid: boolean
}

export const DAY_MS = 24 * 60 * 60 * 1000

/** Máximo de pasos devueltos (1 principal + 2 secundarios). */
export const GUIDE_MAX_STEPS = 3
/** Días sin analizar a partir de los cuales la piel "cambió" → repetir. */
export const GUIDE_REPEAT_ANALYSIS_DAYS = 21
/** Ventana en la que un fallo sigue siendo "lo que hay que resolver". */
export const GUIDE_FAILURE_WINDOW_DAYS = 7
/** Días sin análisis que disparan el recordatorio por Telegram. */
export const GUIDE_STUCK_DAYS = 3

/**
 * Rutas internas usadas por la guía. Todas existen en el repo:
 *   /analysis, /pricing, /dashboard/history, /analysis/results/[id]
 * (ver las páginas bajo `src/app`). No se enlaza a ninguna ruta inventada.
 */
export const GUIDE_ROUTES = {
  analysis: "/analysis",
  pricing: "/pricing",
  history: "/dashboard/history",
  results: (analysisId: string) => `/analysis/results/${analysisId}`
} as const

export function daysSince(date: Date | null | undefined, now: Date): number | null {
  if (!date) return null
  return Math.floor((now.getTime() - new Date(date).getTime()) / DAY_MS)
}

/**
 * Deduce la causa PROBABLE de un fallo a partir del mensaje del job.
 * No pretende ser la causa real (eso no se guarda) sino la explicación más
 * útil para el usuario: qué puede hacer distinto al reintentar.
 */
export function classifyFailureCause(error: string | null | undefined): GuideFailureCause {
  const e = (error || "").toLowerCase()
  if (!e) return "unknown"
  if (
    e.includes("timeout") ||
    e.includes("timed out") ||
    e.includes("etimedout") ||
    e.includes("abort") ||
    e.includes("deadline") ||
    e.includes("504")
  ) {
    return "timeout"
  }
  if (
    e.includes("429") ||
    e.includes("rate limit") ||
    e.includes("ratelimit") ||
    e.includes("too many requests")
  ) {
    return "rateLimit"
  }
  if (
    e.includes("401") ||
    e.includes("403") ||
    e.includes("unauthorized") ||
    e.includes("forbidden") ||
    e.includes("api key") ||
    e.includes("apikey") ||
    e.includes("invalid key") ||
    e.includes("provider")
  ) {
    return "provider"
  }
  if (
    e.includes("image") ||
    e.includes("photo") ||
    e.includes("formato") ||
    e.includes("too dark") ||
    e.includes("blur") ||
    e.includes("quality")
  ) {
    return "badPhoto"
  }
  return "unknown"
}

function factsToState(facts: GuideFacts): GuideState {
  return {
    userId: facts.userId,
    plan: facts.plan,
    isUnlimited: facts.isUnlimited,
    monthlyLimit: facts.monthlyLimit,
    trialEndsAt: facts.trialEndsAt,
    createdAt: facts.createdAt,
    lastActivityAt: facts.lastActivityAt,
    analysisCount: facts.analysisCount,
    lastAnalysisAt: facts.lastAnalysisAt,
    lastAnalysisId: facts.lastAnalysisId,
    lastFailure: facts.failure,
    remainingAnalyses: facts.remainingAnalyses,
    hasUsedProFeature: facts.hasUsedProFeature,
    hasPaid: facts.hasPaid,
  }
}

/**
 * CAPA DE DECISIÓN (pura). Dado el estado real del usuario devuelve 0–3 pasos.
 *
 * El orden de las reglas ES la prioridad:
 *   1. Análisis fallido sin resolver  → reintentar (el usuario está roto).
 *   2. Nunca ha analizado              → primer análisis.
 *   3. Sin cuota                       → pack.
 *   4. Prueba Premium sin usar         → aprovechar la prueba.
 *   5. Plan pagado sin usar            → aprovechar lo pagado.
 *   6. Analyses pero nunca premium     → probarlo.
 *   7. Análisis viejo                  → la piel cambió, repetir.
 * Si ninguna regla aplica → 0 pasos (usuario activo: no molestar).
 */
export function buildGuideSteps(state: GuideState, now: Date = new Date()): GuideStep[] {
  const steps: GuideStep[] = []

  const trialActive = !!state.trialEndsAt && state.trialEndsAt.getTime() > now.getTime()
  const trialDaysLeft = trialActive
    ? Math.max(1, Math.ceil((state.trialEndsAt!.getTime() - now.getTime()) / DAY_MS))
    : 0

  const daysWithoutAnalysis = daysSince(state.lastAnalysisAt, now)
  const daysSinceRegistration = daysSince(state.createdAt, now) ?? 0

  // 1) Un fallo sin resolver es el atasco más visible: se arregla primero.
  const failure = state.lastFailure
  const failureIsUnresolved =
    !!failure &&
    !failure.delivered &&
    (daysSince(failure.at, now) ?? Infinity) <= GUIDE_FAILURE_WINDOW_DAYS &&
    (!state.lastAnalysisAt || failure.at.getTime() > state.lastAnalysisAt.getTime())

  if (failureIsUnresolved) {
    steps.push({
      id: "retry_failed_analysis",
      titleKey: "guide.step.retryAnalysis.title",
      descriptionKey: "guide.step.retryAnalysis.description",
      actionLabelKey: "guide.step.retryAnalysis.action",
      href: GUIDE_ROUTES.analysis,
      urgency: "high",
      meta: { cause: failure!.cause }
    })
  }

  // 2) Se agotó la cuota: sin análisis no hay producto (manda sobre el
  //    primer análisis: no se puede analizar si no queda cuota).
  if (steps.length === 0 && !state.isUnlimited && state.remainingAnalyses <= 0) {
    steps.push({
      id: "buy_pack",
      titleKey: "guide.step.buyPack.title",
      descriptionKey: "guide.step.buyPack.description",
      actionLabelKey: "guide.step.buyPack.action",
      href: GUIDE_ROUTES.pricing,
      urgency: "high"
    })
  }

  // 3) Nunca ha analizado: el primer análisis es lo que desbloquea todo.
  if (steps.length === 0 && state.analysisCount === 0) {
    steps.push({
      id: "first_analysis",
      titleKey: "guide.step.firstAnalysis.title",
      descriptionKey: "guide.step.firstAnalysis.description",
      actionLabelKey: "guide.step.firstAnalysis.action",
      href: GUIDE_ROUTES.analysis,
      urgency: "high",
      params: { days: daysSinceRegistration }
    })
  }

  // 4) Tiene una prueba Premium activa y no la ha usado → que la aprovecha
  //    (es lo único con fecha de caducidad: manda sobre el resto).
  if (steps.length === 0 && trialActive && state.analysisCount <= 1 && !state.hasUsedProFeature) {
    steps.push({
      id: "use_trial",
      titleKey: "guide.step.useTrial.title",
      descriptionKey: "guide.step.useTrial.description",
      actionLabelKey: "guide.step.useTrial.action",
      href: GUIDE_ROUTES.analysis,
      urgency: "medium",
      params: { days: trialDaysLeft }
    })
  }

  // 5) La piel cambia: si el último análisis es viejo, otro análisis cuenta
  //    (es gratis y desbloquea la comparación; el upgrade no desbloquea nada).
  if (
    steps.length === 0 &&
    !!state.lastAnalysisAt &&
    daysWithoutAnalysis !== null &&
    daysWithoutAnalysis >= GUIDE_REPEAT_ANALYSIS_DAYS
  ) {
    steps.push({
      id: "repeat_analysis",
      titleKey: "guide.step.repeatAnalysis.title",
      descriptionKey: "guide.step.repeatAnalysis.description",
      actionLabelKey: "guide.step.repeatAnalysis.action",
      href: GUIDE_ROUTES.analysis,
      urgency: "medium",
      params: { days: daysWithoutAnalysis }
    })
  }

  // 6) Plan pagado (ilimitado) y sin aprovecharlo.
  if (steps.length === 0 && state.isUnlimited && state.analysisCount <= 1 && !state.hasUsedProFeature) {
    steps.push({
      id: "use_unlimited",
      titleKey: "guide.step.useUnlimited.title",
      descriptionKey: "guide.step.useUnlimited.description",
      actionLabelKey: "guide.step.useUnlimited.action",
      href: GUIDE_ROUTES.analysis,
      urgency: "medium",
      params: { n: state.analysisCount }
    })
  }

  // 7) Tiene análisis pero nunca ha tocado nada premium (y no está en prueba).
  if (steps.length === 0 && state.analysisCount >= 1 && !state.hasUsedProFeature && !trialActive) {
    steps.push({
      id: "try_premium",
      titleKey: "guide.step.tryPremium.title",
      descriptionKey: "guide.step.tryPremium.description",
      actionLabelKey: "guide.step.tryPremium.action",
      href: GUIDE_ROUTES.pricing,
      urgency: "medium",
      params: { limit: Number.isFinite(state.monthlyLimit) ? state.monthlyLimit : 0 }
    })
  }

  // Secundarios: solo si el usuario ya tiene algo que mirar. Si no hay paso
  // principal (usuario activo) no se propone nada: no molestar.
  if (steps.length > 0 && state.analysisCount >= 1) {
    if (state.analysisCount >= 2) {
      steps.push({
        id: "track_evolution",
        titleKey: "guide.step.trackEvolution.title",
        descriptionKey: "guide.step.trackEvolution.description",
        actionLabelKey: "guide.step.trackEvolution.action",
        href: GUIDE_ROUTES.history,
        urgency: "low",
        params: { n: state.analysisCount }
      })
    }
    if (state.lastAnalysisId) {
      steps.push({
        id: "share_analysis",
        titleKey: "guide.step.shareAnalysis.title",
        descriptionKey: "guide.step.shareAnalysis.description",
        actionLabelKey: "guide.step.shareAnalysis.action",
        href: GUIDE_ROUTES.results(state.lastAnalysisId),
        urgency: "low"
      })
    }
  }

  return steps.slice(0, GUIDE_MAX_STEPS)
}

/**
 * Resumen serializable del estado (lo que devuelve la API).
 * `Date` → ISO string para que el JSON sea estable.
 */
export interface GuideStateSummary {
  plan: string
  isUnlimited: boolean
  analysisCount: number
  daysSinceLastAnalysis: number | null
  lastAnalysisAt: string | null
  trialEndsAt: string | null
  trialDaysLeft: number | null
  remainingAnalyses: number
  hasUsedProFeature: boolean
  hasPaid: boolean
  lastFailure: { cause: GuideFailureCause; at: string } | null
}

export function summarizeGuideState(state: GuideState, now: Date = new Date()): GuideStateSummary {
  const trialActive = !!state.trialEndsAt && state.trialEndsAt.getTime() > now.getTime()
  return {
    plan: state.plan,
    isUnlimited: state.isUnlimited,
    analysisCount: state.analysisCount,
    daysSinceLastAnalysis: daysSince(state.lastAnalysisAt, now),
    lastAnalysisAt: state.lastAnalysisAt ? state.lastAnalysisAt.toISOString() : null,
    trialEndsAt: state.trialEndsAt ? state.trialEndsAt.toISOString() : null,
    trialDaysLeft: trialActive
      ? Math.max(1, Math.ceil((state.trialEndsAt!.getTime() - now.getTime()) / DAY_MS))
      : null,
    remainingAnalyses: state.remainingAnalyses,
    hasUsedProFeature: state.hasUsedProFeature,
    hasPaid: state.hasPaid,
    lastFailure: state.lastFailure
      ? { cause: state.lastFailure.cause, at: state.lastFailure.at.toISOString() }
      : null
  }
}

export interface GuideResult {
  steps: GuideStep[]
  state: GuideStateSummary
  updatedAt: string
}

/**
 * Carga el estado real de UN usuario desde la BD.
 * Devuelve `null` si el usuario no existe.
 */
export async function getGuideState(userId: string): Promise<GuideState | null> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      plan: true,
      trialEndsAt: true,
      createdAt: true,
      updatedAt: true
    }
  })
  if (!user) return null

  const [analysisCount, lastAnalysis, failedJob, usage, diaryCount, checkInCount, postCount, challengeCount, paidCount] =
    await Promise.all([
      db.skinAnalysis.count({ where: { userId } }),
      db.skinAnalysis.findFirst({
        where: { userId },
        orderBy: { createdAt: "desc" },
        select: { id: true, createdAt: true }
      }),
      db.analysisJob.findFirst({
        where: { userId, status: "FAILED" },
        orderBy: { createdAt: "desc" },
        select: { id: true, error: true, createdAt: true, analysisId: true }
      }),
      getUsageInfo(userId),
      db.skinDiary.count({ where: { userId } }),
      db.dailyCheckIn.count({ where: { userId } }),
      db.communityPost.count({ where: { userId } }),
      db.userChallenge.count({ where: { userId } }),
      db.payment.count({ where: { userId, status: "completed" } })
    ])

  const plan = getPlan(user.plan)
  const isUnlimited = plan?.analysesPerMonth === -1
  const monthlyLimit = plan?.analysesPerMonth ?? 1

  const facts: GuideFacts = {
    userId: user.id,
    plan: user.plan,
    trialEndsAt: user.trialEndsAt,
    createdAt: user.createdAt,
    lastActivityAt: user.updatedAt,
    analysisCount,
    lastAnalysisAt: lastAnalysis?.createdAt ?? null,
    lastAnalysisId: lastAnalysis?.id ?? null,
    failure: failedJob
      ? {
          at: failedJob.createdAt,
          cause: classifyFailureCause(failedJob.error),
          // Un job con `analysisId` ya materializó su análisis: el usuario lo
          // recibió → no es un fallo pendiente de reintento.
          delivered: !!failedJob.analysisId
        }
      : null,
    isUnlimited,
    monthlyLimit,
    remainingAnalyses: isUnlimited ? 0 : Math.max(0, usage?.totalRemaining ?? 0),
    hasUsedProFeature:
      diaryCount + checkInCount + postCount + challengeCount + (usage?.packTotal ?? 0) > 0,
    hasPaid: paidCount > 0
  }

  return factsToState(facts)
}

/** Estado + pasos + resumen, listo para la API. */
export async function getGuide(userId: string, now: Date = new Date()): Promise<GuideResult | null> {
  const state = await getGuideState(userId)
  if (!state) return null
  return {
    steps: buildGuideSteps(state, now),
    state: summarizeGuideState(state, now),
    updatedAt: now.toISOString()
  }
}

export interface StuckUserGuide {
  userId: string
  chatId: string
  steps: GuideStep[]
  state: GuideState
}

/**
 * Usuarios REGISTRADOS y vinculados a Telegram que llevan `minDaysWithoutAnalysis`
 * sin analizar (o nunca han analizado). Es el público del recordatorio de
 * Telegram. Se cargan en lote (sin N+1): los recuentos agregados se piden
 * agrupados por `userId`.
 */
export async function getStuckUserGuides(options: {
  minDaysWithoutAnalysis?: number
  limit?: number
  now?: Date
}): Promise<StuckUserGuide[]> {
  const now = options.now ?? new Date()
  const minDays = options.minDaysWithoutAnalysis ?? GUIDE_STUCK_DAYS
  const limit = options.limit ?? 200
  const cutoff = new Date(now.getTime() - minDays * DAY_MS)

  const users = await db.user.findMany({
    where: { telegramId: { not: null } },
    select: {
      id: true,
      telegramId: true,
      plan: true,
      trialEndsAt: true,
      createdAt: true,
      updatedAt: true,
      analysisUsed: true
    },
    take: limit * 2
  })

  if (users.length === 0) return []

  const userIds = users.map((u) => u.id)
  const packCutoff = new Date(now.getTime() - PACK_EXPIRY_DAYS * DAY_MS)

  const [
    analysisGroups,
    failedJobs,
    packUsageRows,
    packTotalGroups,
    diaryGroups,
    checkInGroups,
    postGroups,
    challengeGroups,
    paidRows
  ] = await Promise.all([
    db.skinAnalysis.groupBy({
      by: ["userId"],
      where: { userId: { in: userIds } },
      _count: { _all: true },
      _max: { createdAt: true }
    }),
    db.analysisJob.findMany({
      where: { userId: { in: userIds }, status: "FAILED" },
      orderBy: { createdAt: "desc" },
      take: limit * 2,
      select: { userId: true, error: true, createdAt: true, analysisId: true }
    }),
    db.usageTracking.groupBy({
      by: ["userId"],
      where: { userId: { in: userIds }, type: "pack" },
      _count: { _all: true }
    }),
    // Mismo corte de expiración que `getUsageInfo` (PACK_EXPIRY_DAYS).
    db.purchasePack.groupBy({
      by: ["userId"],
      where: { userId: { in: userIds }, status: "completed", createdAt: { gte: packCutoff } },
      _sum: { analyses: true }
    }),
    db.skinDiary.groupBy({ by: ["userId"], where: { userId: { in: userIds } }, _count: { _all: true } }),
    db.dailyCheckIn.groupBy({ by: ["userId"], where: { userId: { in: userIds } }, _count: { _all: true } }),
    db.communityPost.groupBy({ by: ["userId"], where: { userId: { in: userIds } }, _count: { _all: true } }),
    db.userChallenge.groupBy({ by: ["userId"], where: { userId: { in: userIds } }, _count: { _all: true } }),
    db.payment.groupBy({
      by: ["userId"],
      where: { userId: { in: userIds }, status: "completed" },
      _count: { _all: true }
    })
  ])

  const analysisByUser = new Map(analysisGroups.map((g) => [g.userId, g]))
  const packUsageByUser = new Map(packUsageRows.map((g) => [g.userId, g._count._all]))
  const packTotalByUser = new Map(packTotalGroups.map((g) => [g.userId, g._sum.analyses ?? 0]))
  const diaryByUser = new Map(diaryGroups.map((g) => [g.userId, g._count._all]))
  const checkInByUser = new Map(checkInGroups.map((g) => [g.userId, g._count._all]))
  const postByUser = new Map(postGroups.map((g) => [g.userId, g._count._all]))
  const challengeByUser = new Map(challengeGroups.map((g) => [g.userId, g._count._all]))
  const paidByUser = new Map(paidRows.map((g) => [g.userId, g._count._all]))

  // Último job fallido por usuario (la lista viene ordenada de más nuevo a más viejo).
  const failureByUser = new Map<string, (typeof failedJobs)[number]>()
  for (const job of failedJobs) {
    if (!failureByUser.has(job.userId)) failureByUser.set(job.userId, job)
  }

  const result: StuckUserGuide[] = []

  for (const user of users) {
    const analysis = analysisByUser.get(user.id)
    const lastAnalysisAt = analysis?._max.createdAt ?? null
    // "Sin análisis desde hace N días" = el último análisis es anterior al corte
    // (o nunca hubo análisis y la cuenta es más antigua que el corte).
    const reference = lastAnalysisAt ?? user.createdAt
    if (reference.getTime() >= cutoff.getTime()) continue

    const plan = getPlan(user.plan)
    const isUnlimited = plan?.analysesPerMonth === -1
    const monthlyLimit = plan?.analysesPerMonth ?? 1

    const failedJob = failureByUser.get(user.id)
    const facts: GuideFacts = {
      userId: user.id,
      plan: user.plan,
      trialEndsAt: user.trialEndsAt,
      createdAt: user.createdAt,
      lastActivityAt: user.updatedAt,
      analysisCount: analysis?._count._all ?? 0,
      lastAnalysisAt,
      lastAnalysisId: null,
      failure: failedJob
        ? {
            at: failedJob.createdAt,
            cause: classifyFailureCause(failedJob.error),
            delivered: !!failedJob.analysisId
          }
        : null,
      isUnlimited,
      monthlyLimit,
      // Réplica de `getUsageInfo`: cuota mensual (contador `analysisUsed`) +
      // packs no expirados (total − usos). Con un pack vivo el usuario NO
      // debe recibir el paso "comprar pack" (sería un consejo falso).
      remainingAnalyses: isUnlimited
        ? 0
        : Math.max(0, monthlyLimit - user.analysisUsed) +
          Math.max(0, (packTotalByUser.get(user.id) ?? 0) - (packUsageByUser.get(user.id) ?? 0)),
      hasUsedProFeature:
        (diaryByUser.get(user.id) ?? 0) +
          (checkInByUser.get(user.id) ?? 0) +
          (postByUser.get(user.id) ?? 0) +
          (challengeByUser.get(user.id) ?? 0) +
          (packTotalByUser.get(user.id) ?? 0) >
        0,
      hasPaid: (paidByUser.get(user.id) ?? 0) > 0
    }

    const state = factsToState(facts)
    const steps = buildGuideSteps(state, now)
    if (steps.length === 0) continue

    result.push({
      userId: user.id,
      chatId: user.telegramId!,
      steps,
      state
    })

    if (result.length >= limit) break
  }

  return result
}
