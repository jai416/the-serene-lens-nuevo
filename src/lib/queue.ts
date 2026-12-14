import { db } from "@/lib/db"
import { logger } from "@/lib/logger"
import { AnalysisService, AnalysisError, materializeAnalysis } from "@/lib/services/analysis.service"
import { checkAndDeductUsage, refundJobUsage } from "@/lib/usage"
import {
  classifyAiError,
  decideJobForRequest,
  decideLeaseRecovery,
  isRefundEligible,
  photosHashOf,
  operationFingerprint,
  fingerprintOfJob,
  safeJobError,
  isValidIdempotencyKey,
  MAX_ATTEMPTS,
  LEASE_MS,
  HEARTBEAT_MS,
  CONCURRENT_IN_FLIGHT
} from "@/lib/analysis-jobs"

/**
 * M3.5.21 — Cola de análisis persistente (alternativa C sobre lo existente).
 *
 * Garantías:
 *  - El job se PERSISTE antes de llamar al proveedor (y la cuota se liga al job).
 *  - El resultado de la IA se persiste en el job ANTES de materializar
 *    SkinAnalysis; si existe `job.result`, la reanudación NUNCA re-llama a la IA.
 *  - Reclamo atómico (UPDATE condicional PENDING→PROCESSING con lease):
 *    dos workers jamás procesan el mismo job.
 *  - Recuperación por LEASE + heartbeat (nunca solo por antigüedad); con la IA
 *    iniciada → terminal UNCERTAIN (sin reintento ciego); sin iniciar → REQUEUE
 *    ACOTADO (F5: cada requeue consume un intento → tope MAX_ATTEMPTS).
 *  - Idempotencia: unique(userId,idempotencyKey) + advisory lock
 *    TRANSACCIONAL BLOQUEANTE con lock_timeout acotado (F2) — la dedupe se
 *    decide BAJO el lock con el fingerprint completo de la operación (F1).
 *  - Create + cargo de cuota en la MISMA transacción (F2): sin ventana de
 *    job gratis ni cargo huérfano.
 *  - Materialización idempotente por unique(SkinAnalysis.jobId) (F3).
 *  - Reembolso idempotente de cuota en fallos terminales sin entrega (F6:
 *    el resultado refleja el efecto real en BD).
 *
 * Limitación de exactamente-una-vez (documentada): si el proveedor procesó y el
 * worker murió antes de guardar, no reintentamos su llamada (evita duplicar el
 * coste); esa ejecución queda UNCERTAIN y la cuota del usuario se reembolsa.
 */

export const POLL_INTERVAL_MS = 3000

/** F2 — tope de espera por contención de lock (SET LOCAL lock_timeout).
 *  Por DEBAJO del timeout de transacción interactiva de Prisma (5s): así
 *  dispara 55P03 (reintentable) antes que el P2028 del cliente. */
const LOCK_TIMEOUT_MS = 3000
/** F2 — reintentos de creación ante contención (espera corta y acotada). */
const LOCK_TIMEOUT_RETRIES = 2

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class IdempotencyConflictError extends Error {
  code = "IDEMPOTENCY_CONFLICT"
  constructor(public reason?: "same-key-different-photos" | "same-key-different-payload") {
    super(
      reason === "same-key-different-payload"
        ? "La clave idempotente ya se usó con datos distintos para este usuario"
        : "La clave idempotente ya se usó con fotos distintas para este usuario"
    )
    this.name = "IdempotencyConflictError"
  }
}

export interface AddJobOptions {
  idempotencyKey?: string | null
  clientId?: string | null
}

export interface AddJobResult {
  jobId: string
  position: number
  status: string
  deduped: boolean
}

class AnalysisQueue {
  private active = new Set<Promise<void>>()
  private interval: ReturnType<typeof setInterval> | null = null

  private async positionOf(job: { createdAt: Date }): Promise<number> {
    const pendingBefore = await db.analysisJob.count({
      where: { status: { in: ["PENDING", "PROCESSING"] }, createdAt: { lt: job.createdAt } }
    })
    return pendingBefore + 1
  }

  /**
   * Crea (o recupera) el job de una operación lógica. Bajo advisory lock
   * TRANSACCIONAL BLOQUEANTE (F2) + unique de BD (las carreras caen en P2002
   * → job existente). El cargo de cuota ocurre DENTRO de la MISMA
   * transacción: create+cuota se confirman juntos o se revierten juntos.
   */
  async add(
    userId: string,
    files: File[],
    body: Record<string, string>,
    opts: AddJobOptions = {}
  ): Promise<AddJobResult> {
    const photosBase64 = await Promise.all(
      files.map(async (f) => Buffer.from(await f.arrayBuffer()).toString("base64"))
    )
    const photosHash = photosHashOf(photosBase64)
    if (
      opts.idempotencyKey !== undefined &&
      opts.idempotencyKey !== null &&
      !isValidIdempotencyKey(opts.idempotencyKey)
    ) {
      throw new Error("Idempotency-Key inválida")
    }
    const key = opts.idempotencyKey ?? null
    // F1 — huella completa de la operación: fotos + clientId + contexto que
    // afecta al resultado de la IA (reglas de canonicalización en analysis-jobs).
    const incomingFingerprint = operationFingerprint({
      photosHash,
      clientId: opts.clientId ?? (body.clientId as string | undefined) ?? null,
      body
    })

    type Outcome =
      | { kind: "EXISTING"; jobId: string }
      | { kind: "CREATED"; jobId: string; usage: { allowed: boolean; error?: string } }
    let outcome: Outcome
    let attempt = 0
    for (;;) {
      try {
        outcome = await db.$transaction(async (tx) => {
          // F2 — lock BLOQUEANTE por usuario con espera ACOTADA:
          //  - operación concurrente equivalente → la segunda espera el commit
          //    de la primera y ENTONCES ve su job → dedupe real (el try-lock
          //    anterior ignoraba el resultado y no ofrecía exclusión alguna).
          //  - lock_timeout limita la espera; un solo lock por transacción y
          //    transacción corta → sin deadlocks ni espera ilimitada.
          // GATE3-FIX I-1 (revisado en la auditoría de seguridad): `SET LOCAL`
          // NO admite parámetros (el template tag daba 08P01) y su alternativa
          // con literal exigía `$executeRawUnsafe`. Se usa `set_config(..., true)`,
          // que SÍ admite bind y con `is_local = true` es el equivalente
          // exacto de `SET LOCAL` (ámbito transaccional). Cero concatenación:
          // el valor viaja como parámetro $1.
          await tx.$queryRaw`SELECT set_config('lock_timeout', ${`${LOCK_TIMEOUT_MS}ms`}, true)::text`
          // GATE3-FIX I-2: pg_advisory_xact_lock devuelve void (incompatible
          // con la deserialización de $queryRaw) → cast ::text. Misma clave,
          // mismo ámbito transaccional, mismo bloqueo.
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`anlz:${userId}`})::bigint)::text`

          const existing = key
            ? await tx.analysisJob.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey: key } } })
            : null

          // Candidatos en vuelo con las MISMAS fotos → se comparan por la
          // huella COMPLETA (clienta + contexto), no solo el hash de fotos.
          const inflight = await tx.analysisJob.findMany({
            where: { userId, photosHash, status: { in: ["PENDING", "PROCESSING"] } },
            orderBy: { createdAt: "desc" },
            take: 5,
            select: { id: true, photosHash: true, clientId: true, body: true }
          })
          const equivalent = inflight.find((r) => {
            const fp = fingerprintOfJob(r)
            return fp !== null && fp === incomingFingerprint
          })

          const decision = decideJobForRequest({
            incomingPhotosHash: photosHash,
            incomingFingerprint,
            incomingKey: key,
            sameKeyJob: existing ? { photosHash: existing.photosHash, fingerprint: fingerprintOfJob(existing) } : null,
            inFlightEquivalent: Boolean(equivalent)
          })
          if (decision.action === "CONFLICT") throw new IdempotencyConflictError(decision.reason)
          if (decision.action === "RETURN_EXISTING") {
            const j = existing ?? equivalent!
            return { kind: "EXISTING" as const, jobId: j.id }
          }
          const job = await tx.analysisJob.create({
            data: {
              userId,
              status: "PENDING",
              photos: JSON.stringify(photosBase64),
              photosHash,
              idempotencyKey: key,
              clientId: opts.clientId ?? null,
              body: JSON.stringify(body)
            }
          })

          // F2 — cargo ATÓMICO con el job: un crash aquí revierte ambos lados
          // (sin job gratis esperando en cola, sin cargo de un job inexistente).
          const usage = await checkAndDeductUsage(userId, { jobId: job.id }, tx)
          if (!usage.allowed) {
            // Sin fila de cargo: la bandera impide reembolsos futuros
            await tx.analysisJob.update({
              where: { id: job.id },
              data: { status: "FAILED", error: `USAGE_LIMIT: ${usage.error}`, quotaRefundedAt: new Date() }
            })
          }
          return { kind: "CREATED" as const, jobId: job.id, usage }
        })
        break
      } catch (e) {
        const err = e as { code?: string; message?: string }
        // F2 — contención con timeout:55P03 (PG) o P2028 (tx de Prisma
        // superó su tope) → espera corta y reintentar (transacción abortada,
        // sin efectos: reintentar es seguro).
        const lockBusy =
          err?.code === "55P03" ||
          err?.code === "P2028" ||
          /lock_not_available|lock timeout|55P03|interactive transaction timed out/i.test(err?.message ?? "")
        if (lockBusy && attempt < LOCK_TIMEOUT_RETRIES) {
          attempt++
          logger.warn("Analysis lock contention: reintentando creación", { userId, attempt })
          await sleep(50 * attempt)
          continue
        }
        if (err?.code === "P2002" && key) {
          const existing = await db.analysisJob.findUnique({
            where: { userId_idempotencyKey: { userId, idempotencyKey: key } }
          })
          if (existing) {
            outcome = { kind: "EXISTING", jobId: existing.id }
            break
          }
        }
        throw e
      }
    }

    if (outcome.kind === "EXISTING") {
      const j = await db.analysisJob.findUnique({ where: { id: outcome.jobId } })
      logger.info("Analysis job deduped", { jobId: outcome.jobId, userId, status: j?.status })
      return {
        jobId: outcome.jobId,
        position: j ? await this.positionOf(j) : 0,
        status: j?.status ?? "PENDING",
        deduped: true
      }
    }

    if (!outcome.usage.allowed) {
      // El job FAILED quedó confirmado en la transacción (sin cargo)
      throw new AnalysisError(outcome.usage.error || "Límite de análisis alcanzado", "USAGE_LIMIT")
    }
    const job = await db.analysisJob.findUnique({ where: { id: outcome.jobId } })
    logger.info("Analysis job queued", { jobId: outcome.jobId, userId, position: job ? await this.positionOf(job) : 0 })
    return { jobId: outcome.jobId, position: job ? await this.positionOf(job) : 0, status: "PENDING", deduped: false }
  }

  /**
   * Estado con AUTORIZACIÓN: null si el job no existe O no pertenece al
   * usuario (la ruta responde el MISMO404 en ambos casos → sin enumeración).
   * Nunca expone `photos`.
   */
  async getStatus(
    jobId: string,
    userId: string
  ): Promise<{
    status: string
    position: number
    result?: unknown
    analysisId?: string | null
    error?: string | null
    createdAt?: Date
  } | null> {
    const job = await db.analysisJob.findUnique({ where: { id: jobId } })
    if (!job || job.userId !== userId) return null
    return {
      status: job.status,
      position: await this.positionOf(job),
      result: job.result ? JSON.parse(job.result) : undefined,
      analysisId: job.analysisId,
      error: safeJobError(job.error), // F9: texto interno NUNCA al cliente
      createdAt: job.createdAt
    }
  }

  /** Trabajo reciente del usuario para restaurar la UI tras recargar (solo propio). */
  async getActive(userId: string): Promise<{
    jobId: string
    status: string
    analysisId: string | null
    error: string | null
    createdAt: Date
  } | null> {
    const since = new Date(Date.now() - 30 * 60 * 1000)
    const job = await db.analysisJob.findFirst({
      where: { userId, createdAt: { gte: since }, status: { in: ["PENDING", "PROCESSING", "COMPLETED", "FAILED"] } },
      orderBy: { createdAt: "desc" },
      select: { id: true, status: true, analysisId: true, error: true, createdAt: true }
    })
    if (!job) return null
    return {
      jobId: job.id,
      status: job.status,
      analysisId: job.analysisId,
      error: safeJobError(job.error),
      createdAt: job.createdAt
    }
  }

  // ── Recuperación por LEASE (nunca solo por antigüedad) ──────────────────
  private async recoverStale(): Promise<void> {
    const now = new Date()
    const stale = await db.analysisJob.findMany({
      where: { status: "PROCESSING", leaseUntil: { lt: now } },
      take: 20,
      orderBy: { leaseUntil: "asc" }
    })
    for (const job of stale) {
      const action = decideLeaseRecovery(
        { status: job.status, attempts: job.attempts, aiStartedAt: job.aiStartedAt, leaseUntil: job.leaseUntil },
        now
      )
      if (action === "NONE") continue
      // Condicionales al lease leído: si un heartbeat lo extendió, count=0 y no tocamos nada
      const base = { id: job.id, status: "PROCESSING", leaseUntil: job.leaseUntil }
      if (action === "REQUEUE") {
        // F5 — recuperación ACOTADA: cada REQUEUE consume un intento; con
        // MAX_ATTEMPTS(3) recuperaciones pre-IA el job cae a terminal
        // FAIL_ATTEMPTS (motivo RECOVERY_LIMIT) + reembolso → jamás bucle
        // infinito por crash-loop de deploys, y las fotos no se retienen.
        const nextAttempts = job.attempts + 1
        const r = await db.analysisJob.updateMany({
          where: base,
          data: { status: "PENDING", attempts: nextAttempts, leaseUntil: null, aiStartedAt: null }
        })
        if (r.count === 1)
          logger.warn("Reaper: job REQUEUE (la IA no llegó a iniciarse)", { jobId: job.id, attempts: nextAttempts })
        continue
      }
      const reason =
        action === "FAIL_UNCERTAIN"
          ? "UNCERTAIN_DELIVERY: el worker murió con la IA iniciada; sin reintento ciego para no duplicar coste"
          : job.aiStartedAt
            ? `MAX_ATTEMPTS: lease expirado con ${job.attempts} intentos`
            : `RECOVERY_LIMIT: ${job.attempts} reinicios sin llegar a ejecutar la IA (crash-loop); cerrado para no retener fotos`
      const r = await db.analysisJob.updateMany({
        where: base,
        data: { status: "FAILED", error: reason, leaseUntil: null }
      })
      if (r.count === 1) {
        logger.warn("Reaper: job terminal", { jobId: job.id, action })
        await this.tryRefund(job.id, job.userId)
      }
    }
  }

  /** Barrido de reembolsos pendientes (los fallos de infraestructura se recuperan). */
  private async sweepRefunds(): Promise<void> {
    const rows = await db.analysisJob.findMany({
      // N2: los FAILED con `result` sin materializar NO se reembolsan aquí —
      // tienen prioridad de RECUPERACIÓN (el cron los materializa y entrega).
      where: { status: "FAILED", quotaRefundedAt: null, analysisId: null, result: null },
      take: 20,
      select: { id: true, userId: true, status: true, quotaRefundedAt: true, analysisId: true, result: true }
    })
    for (const job of rows) {
      if (!isRefundEligible(job)) continue // re-validación (defensa en profundidad)
      await this.tryRefund(job.id, job.userId)
    }
  }

  private async tryRefund(jobId: string, userId: string): Promise<void> {
    try {
      const r = await refundJobUsage({ id: jobId, userId })
      if (r.refunded) logger.info("Cuota reembolsada por fallo terminal", { jobId })
    } catch (e) {
      logger.error("Reembolso fallido (se reintentará en el siguiente barrido)", {
        jobId,
        error: e instanceof Error ? e.message : String(e)
      })
    }
  }

  // ── Ejecución ───────────────────────────────────────────────────────────
  private async runJob(job: {
    id: string
    userId: string
    photos: string
    body: string | null
    result: string | null
    attempts: number
    analysisId: string | null
  }): Promise<void> {
    const heartbeat = setInterval(() => {
      db.analysisJob
        .updateMany({
          where: { id: job.id, status: "PROCESSING" },
          data: { leaseUntil: new Date(Date.now() + LEASE_MS) }
        })
        .catch(() => {
          /* si la BD no responde, el lease vencerá y el reaper decidirá */
        })
    }, HEARTBEAT_MS)

    try {
      // A) Recuperación: resultado YA persistido → materializar SIN IA
      if (job.result && !job.analysisId) {
        await this.materializeFromJob({ id: job.id, userId: job.userId, body: job.body, result: job.result })
        return
      }

      // Marca de inicio de IA (define la semántica de incertidumbre del reaper)
      const started = await db.analysisJob.updateMany({
        where: { id: job.id, status: "PROCESSING", aiStartedAt: null },
        data: { aiStartedAt: new Date() }
      })
      if (started.count !== 1) return // otro proceso lo reclamó/o ya no estaba PROCESSING

      const photos: string[] = JSON.parse(job.photos)
      const files = photos.map(
        (b64, i) => new File([Buffer.from(b64, "base64")], `photo_${i}.jpg`, { type: "image/jpeg" })
      )
      const body: Record<string, string> = job.body ? JSON.parse(job.body) : {}

      const { analysis } = await AnalysisService.processAnalysis(job.userId, files, body, undefined, {
        skipDeduct: true, // la cuota se descontó al crear el job
        jobId: job.id,
        onResult: async (r) => {
          // §2: el resultado se persiste ANTES de materializar SkinAnalysis
          const w = await db.analysisJob.updateMany({
            where: { id: job.id, status: "PROCESSING", result: null },
            data: { result: JSON.stringify(r) }
          })
          if (w.count !== 1) throw new AnalysisError("El resultado no pudo guardarse en el job.", "DB_ERROR")
        }
      })

      const done = await db.analysisJob.updateMany({
        where: { id: job.id, status: "PROCESSING" },
        data: { status: "COMPLETED", analysisId: analysis.id, error: null, leaseUntil: null }
      })
      if (done.count === 0) {
        // F7 — el reaper pudo barrer el job durante la ejecución: fijamos el
        // analysisId y lo llevamos a COMPLETED (estado entregado coherente),
        // siempre SIN pisar un vínculo ya fijado (condicional analysisId null).
        const linked = await db.analysisJob.updateMany({
          where: { id: job.id, analysisId: null },
          data: { status: "COMPLETED", analysisId: analysis.id, error: null, leaseUntil: null }
        })
        if (linked.count === 0) logger.warn("Job completado; vínculo ya fijado por otro proceso", { jobId: job.id })
        else logger.warn("Job completado tras interacción con el reaper", { jobId: job.id })
      }
      logger.info("Queue job completed", { jobId: job.id, userId: job.userId })
    } catch (e) {
      await this.handleJobError(job, e)
    } finally {
      clearInterval(heartbeat)
    }
  }

  /**
   * Materializa desde job.result: NUNCA vuelve a llamar a la IA.
   *
   * F3 — idempotente y a prueba de carreras:
   *  1) job ya vinculado → nada que hacer.
   *  2) existe `SkinAnalysis` con este `jobId` (crash entre crear y vincular)
   *     → se reutiliza ESA fila (sin crear otra).
   *  3) crear → ante P2002 (carrera concurrente) → se reutiliza la fila
   *     ganadora; `unique(SkinAnalysis.jobId)` es la garantía de BD.
   *  4) vincular con UPDATE condicional (`analysisId: null`): jamás se pisa
   *     un vínculo existente y el job queda COMPLETED (entregado).
   *
   * F4 — pública para el cron de limpieza: los jobs antiguos con resultado
   * persistido se RESUELVEN entregándolos aquí (sin IA) en vez de borrarlos.
   */
  async materializeFromJob(job: { id: string; userId: string; body: string | null; result: string }): Promise<void> {
    const raw = JSON.parse(job.result)
    const body: Record<string, string> = job.body ? JSON.parse(job.body) : {}

    const linked = await db.analysisJob.findUnique({ where: { id: job.id }, select: { analysisId: true } })
    if (linked?.analysisId) {
      // Idempotente: ya materializado y vinculado → nada que hacer
      return
    }

    const existing = await db.skinAnalysis.findFirst({ where: { jobId: job.id }, select: { id: true } })
    let analysisId: string | null = existing?.id ?? null

    if (!analysisId) {
      try {
        const analysis = await materializeAnalysis(job.userId, body, raw, { jobId: job.id })
        analysisId = analysis.id
      } catch (e) {
        const err = e as { code?: string; cause?: { code?: string } }
        const uniqueViolation = err?.code === "P2002" || err?.cause?.code === "P2002"
        if (!uniqueViolation) throw e
        const winner = await db.skinAnalysis.findFirst({ where: { jobId: job.id }, select: { id: true } })
        if (!winner) throw e
        analysisId = winner.id
        logger.warn("Materialización concurrente resuelta por unique(jobId)", { jobId: job.id })
      }
    }

    const done = await db.analysisJob.updateMany({
      where: { id: job.id, analysisId: null },
      data: { status: "COMPLETED", analysisId, error: null, leaseUntil: null }
    })
    if (done.count === 0) {
      const cur = await db.analysisJob.findUnique({ where: { id: job.id }, select: { status: true, analysisId: true } })
      if (!cur) {
        logger.warn("Job materializado: la fila del job ya no existe", { jobId: job.id })
      } else if (cur.analysisId === analysisId && cur.status === "COMPLETED") {
        // Otro proceso materializó y vinculó lo mismo → nada que hacer
      } else if (cur.analysisId && cur.analysisId !== analysisId) {
        // Imposible con unique(jobId); si ocurriera: no pisar, solo trazar
        logger.warn("Job ya vinculado a otro análisis; se conserva el vínculo existente", { jobId: job.id })
      } else {
        // Estado no vinculable de primeras (p. ej. FAILED del reaper):
        // lo llevamos a COMPLETED — el resultado SÍ se entregó.
        await db.analysisJob.updateMany({
          where: { id: job.id, analysisId: null },
          data: { status: "COMPLETED", analysisId, error: null, leaseUntil: null }
        })
        logger.warn("Job materializado tras interacción con el reaper", { jobId: job.id })
      }
    }
    logger.info("Queue job materialized from persisted result (sin llamada IA)", { jobId: job.id, userId: job.userId })
  }

  private async handleJobError(job: { id: string; userId: string }, e: unknown): Promise<void> {
    const cls = classifyAiError(e)
    const msg = e instanceof Error ? e.message : String(e)
    const current = await db.analysisJob.findUnique({ where: { id: job.id }, select: { attempts: true, result: true } })
    const attempts = current?.attempts ?? 0

    if (cls === "RETRYABLE") {
      const nextAttempts = attempts + 1
      const failed = nextAttempts >= MAX_ATTEMPTS
      const r = await db.analysisJob.updateMany({
        where: { id: job.id, status: "PROCESSING" },
        data: {
          status: failed ? "FAILED" : "PENDING",
          attempts: nextAttempts,
          error: failed ? `${msg} (tras ${nextAttempts} intentos)` : null,
          leaseUntil: null,
          aiStartedAt: null
        }
      })
      if (r.count === 0) return
      if (failed) {
        logger.error("Queue job FAILED tras agotar intentos", { jobId: job.id, attempts: nextAttempts, error: msg })
        await this.tryRefund(job.id, job.userId)
      } else {
        logger.warn("Queue job reencolado (error reintentable)", {
          jobId: job.id,
          attempts: nextAttempts,
          error: msg,
          resultPersisted: Boolean(current?.result)
        })
      }
      return
    }

    // UNCERTAIN (sin reintento ciego) o PERMANENT → terminal
    const prefix = cls === "UNCERTAIN" ? "UNCERTAIN_DELIVERY" : "PERMANENT_ERROR"
    const r = await db.analysisJob.updateMany({
      where: { id: job.id, status: "PROCESSING" },
      data: { status: "FAILED", error: `${prefix}: ${msg}`, leaseUntil: null }
    })
    if (r.count === 1) {
      logger.error("Queue job FAILED terminal", { jobId: job.id, class: cls, error: msg })
      await this.tryRefund(job.id, job.userId)
    }
  }

  private async claimAvailable(): Promise<void> {
    while (this.active.size < CONCURRENT_IN_FLIGHT) {
      const job = await db.analysisJob.findFirst({
        where: { status: "PENDING" },
        orderBy: [{ priority: "desc" }, { createdAt: "asc" }]
      })
      if (!job) return
      // Reclamo atómico: solo1 worker gana (UPDATE condicional con lease)
      const claimed = await db.analysisJob.updateMany({
        where: { id: job.id, status: "PENDING" },
        data: { status: "PROCESSING", leaseUntil: new Date(Date.now() + LEASE_MS) }
      })
      if (claimed.count !== 1) continue
      const p = this.runJob(job)
        .catch((e) =>
          logger.error("Queue worker crash", { jobId: job.id, error: e instanceof Error ? e.message : String(e) })
        )
        .finally(() => this.active.delete(p))
      this.active.add(p)
    }
  }

  private async tick(): Promise<void> {
    try {
      await this.sweepRefunds()
      await this.recoverStale()
      await this.claimAvailable()
    } catch (e) {
      logger.error("Queue tick failed", { error: e instanceof Error ? e.message : String(e) })
    }
  }

  startPolling(): void {
    if (this.interval) return
    this.interval = setInterval(() => {
      void this.tick()
    }, POLL_INTERVAL_MS)
    void this.tick()
    logger.info("Analysis queue polling started", { intervalMs: POLL_INTERVAL_MS })
  }

  stopPolling(): void {
    if (this.interval) {
      clearInterval(this.interval)
      this.interval = null
    }
  }

  async getStats() {
    const [pending, processing, completed, failed] = await Promise.all([
      db.analysisJob.count({ where: { status: "PENDING" } }),
      db.analysisJob.count({ where: { status: "PROCESSING" } }),
      db.analysisJob.count({ where: { status: "COMPLETED" } }),
      db.analysisJob.count({ where: { status: "FAILED" } })
    ])
    return { pending, processing, completed, failed, inFlight: this.active.size }
  }
}

export const analysisQueue = new AnalysisQueue()

if (process.env.NODE_ENV === "production") {
  analysisQueue.startPolling()
}
