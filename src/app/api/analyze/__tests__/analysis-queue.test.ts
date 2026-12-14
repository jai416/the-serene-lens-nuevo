import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * M3.5.21 — Integración de la cola de análisis con DB/servicio MOCKEADOS.
 * La IA NUNCA se ejecuta (AnalysisService simulado). Sin red, sin gastos.
 */

const m = vi.hoisted(() => {
  const analysisJob = {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    count: vi.fn()
  }
  const skinAnalysis = { findFirst: vi.fn(), create: vi.fn() }
  const tx = { $queryRaw: vi.fn(), analysisJob } // I-1: lock_timeout vía set_config (parametrizado)
  return {
    analysisJob,
    skinAnalysis,
    tx,
    $transaction: vi.fn(),
    processAnalysis: vi.fn(),
    materializeAnalysis: vi.fn(),
    checkAndDeductUsage: vi.fn(),
    refundJobUsage: vi.fn(),
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
  }
})

vi.mock("@/lib/db", () => ({
  db: {
    analysisJob: m.analysisJob,
    skinAnalysis: m.skinAnalysis,
    // delega en m.$transaction para poder simular fallos (55P03) por test
    $transaction: (cb: (tx: unknown) => Promise<unknown>) => m.$transaction(cb)
  }
}))
vi.mock("@/lib/services/analysis.service", () => ({
  AnalysisService: { processAnalysis: m.processAnalysis },
  materializeAnalysis: m.materializeAnalysis,
  AnalysisError: class AnalysisError extends Error {
    code: string
    constructor(msg: string, code: string) {
      super(msg)
      this.code = code
      this.name = "AnalysisError"
    }
  }
}))
vi.mock("@/lib/usage", () => ({
  checkAndDeductUsage: m.checkAndDeductUsage,
  refundJobUsage: m.refundJobUsage
}))
vi.mock("@/lib/logger", () => ({ logger: m.logger, getCorrelationId: () => "test" }))

import { analysisQueue, IdempotencyConflictError } from "@/lib/queue"
import { photosHashOf } from "@/lib/analysis-jobs"

const KEY = "550e8400-e29b-41d4-a716-446655440000"
const files = () => [new File(["contenido-de-prueba"], "photo.jpg", { type: "image/jpeg" })]
// el hash se calcula sobre el BASE64 del contenido (igual que lo hace add())
const B64 = Buffer.from("contenido-de-prueba").toString("base64")
const H = photosHashOf([B64])

function jobRow(over: Record<string, unknown> = {}) {
  return {
    id: "j1",
    userId: "u1",
    status: "PENDING",
    attempts: 0,
    photos: JSON.stringify(["x"]),
    photosHash: H,
    idempotencyKey: null,
    clientId: null,
    body: null,
    result: null,
    analysisId: null,
    leaseUntil: null,
    aiStartedAt: null,
    quotaRefundedAt: null,
    createdAt: new Date(),
    priority: 0,
    ...over
  }
}

beforeEach(() => {
  vi.resetAllMocks() // limpia también mockResolvedValue (evita contaminación entre tests)
  m.analysisJob.updateMany.mockResolvedValue({ count: 1 })
  m.analysisJob.count.mockResolvedValue(0)
  m.skinAnalysis.findFirst.mockResolvedValue(null) // aún no materializado
  m.checkAndDeductUsage.mockResolvedValue({ allowed: true })
  m.refundJobUsage.mockResolvedValue({ refunded: true })
  m.materializeAnalysis.mockResolvedValue({ id: "an9" })
  m.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(m.tx))
})

// ── add(): idempotencia, dedupe, conflictos, cuota ────────────────────────

describe("queue.add — idempotencia y concurrencia", () => {
  it("misma clave+usuario → MISMO job: sin crear ni descontar cuota (y con advisory lock)", async () => {
    m.analysisJob.findUnique.mockResolvedValue({ ...jobRow({ status: "PENDING" }) })
    m.analysisJob.findMany.mockResolvedValue([])
    const r = await analysisQueue.add("u1", files(), {}, { idempotencyKey: KEY })
    expect(r.jobId).toBe("j1")
    expect(r.deduped).toBe(true)
    expect(m.analysisJob.create).not.toHaveBeenCalled()
    expect(m.checkAndDeductUsage).not.toHaveBeenCalled() // el job ya existía: nada que cobrar
    expect(m.tx.$queryRaw).toHaveBeenCalled() // lock transaccional (se libera al commit)
  })

  it("misma clave con fotos DISTINTAS → CONFLICT (nunca asociar la clave a otras fotos)", async () => {
    m.analysisJob.findUnique.mockResolvedValue({ ...jobRow({ photosHash: photosHashOf(["otras"]) }) })
    m.analysisJob.findMany.mockResolvedValue([])
    await expect(analysisQueue.add("u1", files(), {}, { idempotencyKey: KEY })).rejects.toThrow(/fotos distintas/)
    expect(m.analysisJob.create).not.toHaveBeenCalled()
  })

  it("misma clave con datos DISTINTOS → CONFLICT (F1: payload cambió bajo la misma clave)", async () => {
    m.analysisJob.findUnique.mockResolvedValue({
      ...jobRow({ status: "COMPLETED", body: JSON.stringify({ concerns: "acne" }) })
    })
    m.analysisJob.findMany.mockResolvedValue([])
    await expect(analysisQueue.add("u1", files(), { concerns: "arrugas" }, { idempotencyKey: KEY })).rejects.toThrow(
      /datos distintos/
    )
    expect(m.analysisJob.create).not.toHaveBeenCalled()
    expect(m.checkAndDeductUsage).not.toHaveBeenCalled()
  })

  it("clave distinta + MISMA operación en vuelo → reutiliza el job (duplicado sin doble IA)", async () => {
    m.analysisJob.findMany.mockResolvedValue([
      { id: "j1", photosHash: H, clientId: null, body: "{}", status: "PROCESSING" }
    ])
    const r = await analysisQueue.add("u1", files(), {}, { idempotencyKey: "otra-clave-distinta-1234" })
    expect(r.jobId).toBe("j1")
    expect(r.deduped).toBe(true)
    expect(m.analysisJob.create).not.toHaveBeenCalled()
    expect(m.checkAndDeductUsage).not.toHaveBeenCalled()
  })

  it("F1 — mismas fotos + OTRA clienta en vuelo → job NUEVO (jamás reuso hacia la clienta equivocada)", async () => {
    // escenario H1 de la revisión: Job A → clienta1/HASH-X; Job B → clienta2/HASH-X
    m.analysisJob.findMany.mockResolvedValue([
      { id: "jA", photosHash: H, clientId: "c1", body: JSON.stringify({ concerns: "acne" }) }
    ])
    m.analysisJob.create.mockResolvedValue({ id: "jB" })
    const r = await analysisQueue.add("u1", files(), { concerns: "acne" }, { clientId: "c2" })
    expect(r).toMatchObject({ jobId: "jB", deduped: false })
    expect(m.analysisJob.create).toHaveBeenCalledTimes(1)
    const created = m.analysisJob.create.mock.calls[0][0].data
    expect(created.clientId).toBe("c2") // job propio de la clienta2
    expect(m.checkAndDeductUsage).toHaveBeenCalledTimes(1) // cargo del job NUEVO (el otro sigue intacto)
  })

  it("F1 — mismas fotos + contexto DIFERENTE en vuelo → job nuevo (contexto equivocado jamás se reusa)", async () => {
    m.analysisJob.findMany.mockResolvedValue([
      { id: "jA", photosHash: H, clientId: null, body: JSON.stringify({ concerns: "acne" }) }
    ])
    m.analysisJob.create.mockResolvedValue({ id: "jB" })
    const r = await analysisQueue.add("u1", files(), { concerns: "arrugas en ojos" }, {})
    expect(r).toMatchObject({ jobId: "jB", deduped: false })
    expect(m.analysisJob.create).toHaveBeenCalledTimes(1)
  })

  it("contenido distinto → job nuevo CON cuota ligada al jobId (dedupe/propiedad correctos)", async () => {
    m.analysisJob.findUnique
      .mockResolvedValueOnce(null) // lookup por clave (en tx)
      .mockResolvedValueOnce({ ...jobRow({ id: "j9" }) }) // lookup posterior para posición
    m.analysisJob.findMany.mockResolvedValue([])
    m.analysisJob.create.mockResolvedValue({ id: "j9" })
    const r = await analysisQueue.add("u1", files(), { clientId: "c1" }, { idempotencyKey: KEY, clientId: "c1" })
    expect(r).toMatchObject({ jobId: "j9", deduped: false, status: "PENDING" })
    const created = m.analysisJob.create.mock.calls[0][0].data
    expect(created).toMatchObject({ userId: "u1", status: "PENDING", idempotencyKey: KEY, clientId: "c1" })
    expect(created.photosHash).toBe(H)
    // F2: el cargo ocurre DENTRO de la transacción del job (3er arg = tx)
    expect(m.checkAndDeductUsage).toHaveBeenCalledWith("u1", { jobId: "j9" }, m.tx)
  })

  it("carrera unique (P2002) → devuelve el job ganador, sin doble creación", async () => {
    m.analysisJob.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...jobRow({ id: "jGanador" }) })
    m.analysisJob.findMany.mockResolvedValue([])
    m.analysisJob.create.mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }))
    const r = await analysisQueue.add("u1", files(), {}, { idempotencyKey: KEY })
    expect(r.jobId).toBe("jGanador")
    expect(r.deduped).toBe(true)
    expect(m.checkAndDeductUsage).not.toHaveBeenCalled()
  })

  it("cuota rechazada → job terminal FAILED con bandera y SIN cargo (fallo antes de la IA)", async () => {
    m.analysisJob.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...jobRow({ id: "j8" }) })
    m.analysisJob.findMany.mockResolvedValue([])
    m.analysisJob.create.mockResolvedValue({ id: "j8" })
    m.checkAndDeductUsage.mockResolvedValue({ allowed: false, error: "Has alcanzado tu límite" })
    await expect(analysisQueue.add("u1", files(), {}, { idempotencyKey: KEY })).rejects.toThrow(/límite/)
    const upd = m.analysisJob.update.mock.calls[0][0].data
    expect(upd.status).toBe("FAILED")
    expect(upd.error).toContain("USAGE_LIMIT")
    expect(upd.quotaRefundedAt).toBeDefined() // evita reembolsos futuros (nada se cobró)
    expect(m.analysisJob.update.mock.calls[0][0].where).toMatchObject({ id: "j8" })
    expect(m.processAnalysis).not.toHaveBeenCalled() // jamás llegó a la IA
  })

  it("Idempotency-Key malformada → rechazada sin tocar la BD", async () => {
    await expect(analysisQueue.add("u1", files(), {}, { idempotencyKey: "corta" })).rejects.toThrow(/inválida/)
    expect(m.analysisJob.create).not.toHaveBeenCalled()
    expect(m.tx.$queryRaw).not.toHaveBeenCalled()
  })

  // ── F2 — concurrencia: lock bloqueante y contención ────────────────────

  it("F2 — lock BLOQUEANTE + lock_timeout: espera acotada, no try-lock ignorado", async () => {
    m.analysisJob.findUnique.mockResolvedValue(null)
    m.analysisJob.findMany.mockResolvedValue([])
    m.analysisJob.create.mockResolvedValue({ id: "jLock" })
    await analysisQueue.add("u1", files(), {}, {})
    const raws = m.tx.$queryRaw.mock.calls.map((c) => String(c[0]?.join?.("") ?? c[0]))
    expect(raws.some((q) => q.includes("pg_advisory_xact_lock"))).toBe(true) // bloqueante (I-2: ::text)
    expect(raws.some((q) => q.includes("pg_try_advisory_xact_lock"))).toBe(false) // jamás try-lock
    // I-1 (auditoría de seguridad): lock_timeout se fija con
    // set_config('lock_timeout', $1, true) — equivalente parametrizado de
    // SET LOCAL — y NUNCA con $executeRawUnsafe (literal concatenado).
    expect(raws.some((q) => q.includes("set_config") && q.includes("lock_timeout"))).toBe(true)
    expect(raws.some((q) => q.includes("SET LOCAL"))).toBe(false)
  })

  it("F2 — contención real (55P03) → reintento acotado y creación única", async () => {
    m.$transaction.mockImplementationOnce(() =>
      Promise.reject(Object.assign(new Error("lock timeout exceeded"), { code: "55P03" }))
    )
    m.analysisJob.findUnique.mockResolvedValue(null)
    m.analysisJob.findMany.mockResolvedValue([])
    m.analysisJob.create.mockResolvedValue({ id: "jRetry" })
    const r = await analysisQueue.add("u1", files(), {}, { idempotencyKey: KEY })
    expect(r.jobId).toBe("jRetry")
    expect(m.$transaction).toHaveBeenCalledTimes(2) // primer intento +1 reintento
    expect(m.analysisJob.create).toHaveBeenCalledTimes(1)
    expect(m.checkAndDeductUsage).toHaveBeenCalledTimes(1) // UN solo cargo
  })

  it("F2 — peticiones idénticas con claves distintas → UN job y UN cargo (dedupe bajo lock)", async () => {
    //1ª petición: crea y cobra (dentro de su transacción)
    m.analysisJob.findUnique.mockResolvedValue(null)
    m.analysisJob.findMany.mockResolvedValue([])
    m.analysisJob.create.mockResolvedValue({ id: "j1" })
    await analysisQueue.add("u1", files(), {}, { idempotencyKey: KEY })
    //2ª (equivalente, esperó el lock): ve el job en vuelo con la MISMA huella
    m.analysisJob.findMany.mockResolvedValue([{ id: "j1", photosHash: H, clientId: null, body: "{}" }])
    const r2 = await analysisQueue.add("u1", files(), {}, { idempotencyKey: "otra-clave-distinta-1234" })
    expect(r2).toMatchObject({ jobId: "j1", deduped: true })
    expect(m.analysisJob.create).toHaveBeenCalledTimes(1)
    expect(m.checkAndDeductUsage).toHaveBeenCalledTimes(1) // UN solo cargo en total
  })
})

// ── runJob: ejecución, recuperación sin IA y errores ──────────────────────

describe("queue.runJob — ejecución y recuperación", () => {
  it("resultado YA persistido → materializa SIN volver a llamar a la IA", async () => {
    m.materializeAnalysis.mockResolvedValue({ id: "an9" })
    await (analysisQueue as any).runJob(jobRow({ status: "PROCESSING", result: '{"skinType":"Mixta"}' }))
    expect(m.materializeAnalysis).toHaveBeenCalledTimes(1)
    expect(m.materializeAnalysis).toHaveBeenCalledWith(
      "u1",
      {},
      { skinType: "Mixta" },
      expect.objectContaining({ jobId: "j1" })
    )
    expect(m.processAnalysis).not.toHaveBeenCalled() // ← SIN IA
    const done = m.analysisJob.updateMany.mock.calls.map((c) => c[0].data).find((d: any) => d.status === "COMPLETED")
    expect(done.analysisId).toBe("an9")
  })

  it("fallo de materialización tras IA: resultado PERSISTIDO primero y reencolado (reintento seguro)", async () => {
    m.processAnalysis.mockImplementationOnce(async (_u, _f, _b, _c, opts: any) => {
      // el worker entrega el hook: se persiste ANTES de materializar
      await opts.onResult({ skinType: "Mixta" })
      throw new Error("Error al guardar el resultado. El análisis se completó pero no se pudo registrar. DB_ERROR")
    })
    await (analysisQueue as any).runJob(jobRow({ status: "PROCESSING" }))
    //1) el resultado se persistió ANTES del fallo de materialización…
    const resultWrites = m.analysisJob.updateMany.mock.calls
      .map((c) => c[0].data)
      .filter((d: any) => typeof d.result === "string")
    expect(resultWrites.length).toBeGreaterThanOrEqual(1)
    //2) RETRYABLE → reencolado (PENDING) con intento, sin reembolso todavía
    const requeue = m.analysisJob.updateMany.mock.calls.map((c) => c[0].data).find((d: any) => d.status === "PENDING")
    expect(requeue.attempts).toBe(1)
    expect(m.refundJobUsage).not.toHaveBeenCalled()
    expect(m.materializeAnalysis).not.toHaveBeenCalled()

    //3) REANUDACIÓN: con job.result ya persistido → materializa SIN IA
    await (analysisQueue as any).runJob(jobRow({ status: "PROCESSING", attempts: 1, result: '{"skinType":"Mixta"}' }))
    expect(m.processAnalysis).toHaveBeenCalledTimes(1) // la IA NO se repite
    expect(m.materializeAnalysis).toHaveBeenCalledTimes(1)
  })

  it("error UNCERTAIN (timeout de IA) → terminal sin reintento ciego + reembolso", async () => {
    m.processAnalysis.mockRejectedValueOnce(new Error("La conexión con NVIDIA tardó demasiado. TIMEOUT"))
    await (analysisQueue as any).runJob(jobRow({ status: "PROCESSING" }))
    const term = m.analysisJob.updateMany.mock.calls.map((c) => c[0].data).find((d: any) => d.status === "FAILED")
    expect(term.error).toContain("UNCERTAIN_DELIVERY")
    expect(m.refundJobUsage).toHaveBeenCalled() // cuota del usuario devuelta
    expect(m.processAnalysis).toHaveBeenCalledTimes(1) // y NO reintentado
  })

  it("error PERMANENT (validación) → terminal con prefijo, sin retry", async () => {
    m.processAnalysis.mockRejectedValueOnce(new Error("Datos inválidos VALIDATION en la foto"))
    await (analysisQueue as any).runJob(jobRow({ status: "PROCESSING" }))
    const term = m.analysisJob.updateMany.mock.calls.map((c) => c[0].data).find((d: any) => d.status === "FAILED")
    expect(term.error).toContain("PERMANENT_ERROR")
    expect(m.processAnalysis).toHaveBeenCalledTimes(1)
  })

  it("camino normal: materializa y completa con el analysisId", async () => {
    m.processAnalysis.mockResolvedValueOnce({ analysis: { id: "an1" }, result: {} })
    await (analysisQueue as any).runJob(jobRow({ status: "PROCESSING" }))
    expect(m.processAnalysis).toHaveBeenCalledWith(
      "u1",
      expect.any(Array),
      {},
      undefined,
      expect.objectContaining({ skipDeduct: true, jobId: "j1" })
    )
    const done = m.analysisJob.updateMany.mock.calls.map((c) => c[0].data).find((d: any) => d.status === "COMPLETED")
    expect(done.analysisId).toBe("an1")
  })
})

// ── F3 — Materialización idempotente (unique SkinAnalysis.jobId) ─────────

describe("queue.materializeFromJob — idempotencia y carreras", () => {
  const persisted = { id: "j1", userId: "u1", body: "{}", result: '{"skinType":"Mixta"}' }

  it("F3 — crash entre crear SkinAnalysis y vincular → reutiliza la fila existente (sin2ª fila, sin IA)", async () => {
    m.analysisJob.findUnique.mockResolvedValue({ analysisId: null }) // select: sin vincular
    m.skinAnalysis.findFirst.mockResolvedValue({ id: "anYaCreado" }) // la fila YA existe
    await (analysisQueue as any).materializeFromJob(persisted)
    expect(m.skinAnalysis.findFirst).toHaveBeenCalledWith({ where: { jobId: "j1" }, select: { id: true } })
    expect(m.materializeAnalysis).not.toHaveBeenCalled() // jamás re-llama a la IA ni crea otra fila
    const link = m.analysisJob.updateMany.mock.calls[0][0]
    expect(link.where).toMatchObject({ id: "j1", analysisId: null }) // vinculación CONDICIONAL
    expect(link.data).toMatchObject({ status: "COMPLETED", analysisId: "anYaCreado" })
  })

  it("F3 — materialización concurrente: P2002 (unique jobId) → reutiliza la fila ganadora", async () => {
    m.analysisJob.findUnique.mockResolvedValue({ analysisId: null })
    m.skinAnalysis.findFirst
      .mockResolvedValueOnce(null) // pre-chequeo: aún no existe
      .mockResolvedValueOnce({ id: "anGanador" }) // tras el P2002: la del otro proceso
    m.materializeAnalysis.mockRejectedValueOnce(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }))
    await (analysisQueue as any).materializeFromJob(persisted)
    expect(m.materializeAnalysis).toHaveBeenCalledTimes(1)
    expect(m.analysisJob.updateMany.mock.calls[0][0].data.analysisId).toBe("anGanador") // se vincula la del ganador
    expect(m.analysisJob.updateMany.mock.calls[0][0].data.status).toBe("COMPLETED")
  })

  it("F3 — materialización concurrente vía cause.code (AnalysisError envuelve P2002)", async () => {
    m.analysisJob.findUnique.mockResolvedValue({ analysisId: null })
    m.skinAnalysis.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "anGanador2" })
    m.materializeAnalysis.mockRejectedValueOnce(
      Object.assign(new Error("Error al guardar el resultado. DB_ERROR"), { cause: { code: "P2002" } })
    )
    await (analysisQueue as any).materializeFromJob(persisted)
    expect(m.analysisJob.updateMany.mock.calls[0][0].data.analysisId).toBe("anGanador2")
  })

  it("F3 — job YA vinculado → no toca nada (idempotente ante repetición)", async () => {
    m.analysisJob.findUnique.mockResolvedValue({ analysisId: "anPrevio" })
    await (analysisQueue as any).materializeFromJob(persisted)
    expect(m.skinAnalysis.findFirst).not.toHaveBeenCalled()
    expect(m.materializeAnalysis).not.toHaveBeenCalled()
    expect(m.analysisJob.updateMany).not.toHaveBeenCalled()
  })

  it("F3 — error distinto de P2002 → propaga (el job queda reintentable, sin vincular a ciegas)", async () => {
    m.analysisJob.findUnique.mockResolvedValue({ analysisId: null })
    m.skinAnalysis.findFirst.mockResolvedValue(null)
    m.materializeAnalysis.mockRejectedValueOnce(new Error("connection pool agotado"))
    await expect((analysisQueue as any).materializeFromJob(persisted)).rejects.toThrow(/pool/)
    expect(m.analysisJob.updateMany).not.toHaveBeenCalled()
  })
})

// ── F7 — Carrera worker rezagado vs recuperación del reaper ──────────────

describe("queue.runJob — worker rezagado tras la recuperación", () => {
  /** Solo el claim de inicio de IA gana; todo lo demás (onResult, estados) no matchea. */
  const claimOnly = () =>
    m.analysisJob.updateMany.mockImplementation(async (args: any) =>
      args?.data?.aiStartedAt ? { count: 1 } : { count: 0 }
    )

  it("F7 — el reaper ya puso FAILED: el worker viejo NO pisa estados, NO reembolsa ni materializa", async () => {
    claimOnly()
    m.processAnalysis.mockImplementationOnce(async (_u, _f, _b, _c, opts: any) => {
      await opts.onResult({ skinType: "Mixta" }) // el where (PROCESSING) ya no matchea → DB_ERROR
      throw new Error("no debe llegar")
    })
    await (analysisQueue as any).runJob(jobRow({ status: "PROCESSING" }))
    // todos los writes del worker fueron CONDICIONALES a status PROCESSING
    expect(m.analysisJob.updateMany.mock.calls.every((c) => c[0].where.status === "PROCESSING")).toBe(true)
    expect(m.refundJobUsage).not.toHaveBeenCalled() // el reaper ya reembolsó: jamás doble
    expect(m.materializeAnalysis).not.toHaveBeenCalled() // jamás materializa con estado ajeno
    expect(m.processAnalysis).toHaveBeenCalledTimes(1) // la IA previa no se repite
  })

  it("F7 — heartbeat jamás resucita un job recuperado (condicionado a status PROCESSING)", async () => {
    claimOnly()
    m.processAnalysis.mockImplementationOnce(async () => {
      throw new Error("timeout de red TRANSPORT_TIMEOUT")
    })
    await (analysisQueue as any).runJob(jobRow({ status: "PROCESSING" }))
    // UNCERTAIN → intento de FAILED condicional a PROCESSING (count0 → sin efecto)
    const writes = m.analysisJob.updateMany.mock.calls.map((c) => c[0])
    expect(writes.some((w: any) => w.data?.status === "FAILED" && w.where.status === "PROCESSING")).toBe(true)
    expect(m.refundJobUsage).not.toHaveBeenCalled() // count0: el reaper ya resolvió
  })
})

// ── Reaper por lease (reinicio del proceso) ───────────────────────────────

describe("queue.recoverStale — lease, no antigüedad", () => {
  beforeEach(() => {
    m.analysisJob.findMany.mockReset()
    m.analysisJob.updateMany.mockResolvedValue({ count: 1 })
  })

  it("reinicio con trabajo abandonado ANTES de la IA → REQUEUE; con IA iniciada → UNCERTAIN + reembolso", async () => {
    m.analysisJob.findMany.mockResolvedValue([
      {
        id: "jSinIA",
        userId: "u1",
        status: "PROCESSING",
        attempts: 0,
        aiStartedAt: null,
        leaseUntil: new Date(Date.now() - 60000)
      },
      {
        id: "jConIA",
        userId: "u1",
        status: "PROCESSING",
        attempts: 1,
        aiStartedAt: new Date(Date.now() - 300000),
        leaseUntil: new Date(Date.now() - 60000)
      },
      {
        id: "jAgotado",
        userId: "u1",
        status: "PROCESSING",
        attempts: 3,
        aiStartedAt: null,
        leaseUntil: new Date(Date.now() - 60000)
      }
    ])
    await (analysisQueue as any).recoverStale()
    // la query SOLO mira leases vencidos (los activos jamás se tocan)
    expect(m.analysisJob.findMany.mock.calls[0][0].where).toMatchObject({ status: "PROCESSING" })
    expect(m.analysisJob.findMany.mock.calls[0][0].where.leaseUntil.lt).toBeInstanceOf(Date)
    const datas = m.analysisJob.updateMany.mock.calls.map((c) => c[0].data)
    expect(datas.find((d: any) => d.status === "PENDING")).toBeDefined() // REQUEUE seguro (sin IA)
    const failed = datas.filter((d: any) => d.status === "FAILED")
    expect(failed.length).toBe(2) // UNCERTAIN + intentos agotados
    expect(failed.some((d: any) => String(d.error).includes("UNCERTAIN_DELIVERY"))).toBe(true)
    expect(m.refundJobUsage).toHaveBeenCalledTimes(2) // solo en terminales, nunca en el REQUEUE
  })

  it("sin leases vencidos → nada se toca", async () => {
    m.analysisJob.findMany.mockResolvedValue([])
    await (analysisQueue as any).recoverStale()
    expect(m.analysisJob.updateMany).not.toHaveBeenCalled()
    expect(m.refundJobUsage).not.toHaveBeenCalled()
  })

  it("sweepRefunds: reembolsa solo elegibles y una vez por bandera", async () => {
    m.analysisJob.findMany.mockResolvedValueOnce([
      { id: "jElegible", userId: "u1", status: "FAILED", quotaRefundedAt: null, analysisId: null, result: null },
      { id: "jMaterializado", userId: "u1", status: "FAILED", quotaRefundedAt: null, analysisId: "an1", result: "{}" },
      // N2: resultado pendiente de materializar → prioridad de recuperación
      {
        id: "jConResultado",
        userId: "u1",
        status: "FAILED",
        quotaRefundedAt: null,
        analysisId: null,
        result: '{"skinType":"Mixta"}'
      }
    ])
    m.refundJobUsage.mockResolvedValue({ refunded: true })
    await (analysisQueue as any).sweepRefunds()
    expect(m.refundJobUsage).toHaveBeenCalledTimes(1)
    expect(m.refundJobUsage).toHaveBeenCalledWith({ id: "jElegible", userId: "u1" })
    // N2: la propia query excluye los jobs con resultado pendiente
    expect(m.analysisJob.findMany.mock.calls[0][0].where).toMatchObject({ result: null })
  })

  it("F5 — REQUEUE consume intentos: con MAX_ATTEMPTS cae a RECOVERY_LIMIT (sin bucle infinito)", async () => {
    const vencido = new Date(Date.now() - 60000)
    m.analysisJob.findMany.mockResolvedValue([
      { id: "jA", userId: "u1", status: "PROCESSING", attempts: 0, aiStartedAt: null, leaseUntil: vencido },
      { id: "jB", userId: "u1", status: "PROCESSING", attempts: 1, aiStartedAt: null, leaseUntil: vencido },
      { id: "jC", userId: "u1", status: "PROCESSING", attempts: 2, aiStartedAt: null, leaseUntil: vencido },
      { id: "jD", userId: "u1", status: "PROCESSING", attempts: 3, aiStartedAt: null, leaseUntil: vencido }
    ])
    await (analysisQueue as any).recoverStale()
    const calls = m.analysisJob.updateMany.mock.calls.map((c) => ({ where: c[0].where, data: c[0].data }))
    const requeues = calls.filter((c) => c.data.status === "PENDING")
    expect(requeues.length).toBe(3) // attempts0,1,2 → reencolados
    expect(requeues.map((c) => c.data.attempts)).toEqual([1, 2, 3]) // F5: cada REQUEUE consume1 intento
    const terminal = calls.find((c) => c.data.status === "FAILED")
    expect(terminal?.data.error).toContain("RECOVERY_LIMIT") // motivo terminal claro (crash-loop)
    expect(terminal?.where).toMatchObject({ id: "jD", status: "PROCESSING" })
    expect(m.refundJobUsage).toHaveBeenCalledTimes(1) // solo el terminal se reembolsa
  })

  it("F5 — REQUEUE resetea aiStartedAt y lease (el próximo claim parte limpio)", async () => {
    const vencido = new Date(Date.now() - 60000)
    m.analysisJob.findMany.mockResolvedValue([
      { id: "jA", userId: "u1", status: "PROCESSING", attempts: 0, aiStartedAt: null, leaseUntil: vencido }
    ])
    await (analysisQueue as any).recoverStale()
    const rq = m.analysisJob.updateMany.mock.calls[0][0]
    expect(rq.where).toMatchObject({ id: "jA", status: "PROCESSING", leaseUntil: vencido }) // condicional al lease leído
    expect(rq.data).toMatchObject({ status: "PENDING", attempts: 1, leaseUntil: null, aiStartedAt: null })
    expect(m.refundJobUsage).not.toHaveBeenCalled()
  })
})

// ── Autorización de lectura (propiedad) ───────────────────────────────────

describe("queue.getStatus/getActive — propiedad y no exposición", () => {
  it("dueño → resultado SIN fotos ni datos ajenos", async () => {
    m.analysisJob.findUnique.mockResolvedValue({
      ...jobRow({ status: "COMPLETED", analysisId: "an1", result: '{"skinType":"Mixta"}' })
    })
    m.analysisJob.count.mockResolvedValue(0)
    const r = await analysisQueue.getStatus("j1", "u1")
    expect(r).toMatchObject({ status: "COMPLETED", analysisId: "an1" })
    expect(r!.result).toEqual({ skinType: "Mixta" })
    expect(Object.keys(r!)).not.toContain("photos") // nunca expone fotos
  })

  it("usuario ajeno o job inexistente → null (la ruta responde el MISMO404)", async () => {
    m.analysisJob.findUnique.mockResolvedValue({ ...jobRow({ userId: "otro" }) })
    expect(await analysisQueue.getStatus("j1", "u1")).toBeNull()
    m.analysisJob.findUnique.mockResolvedValue(null)
    expect(await analysisQueue.getStatus("noexiste", "u1")).toBeNull()
  })

  it("getActive → solo trabajos propios recientes (restauración de UI)", async () => {
    m.analysisJob.findFirst.mockResolvedValue({
      id: "j7",
      status: "PROCESSING",
      analysisId: null,
      error: null,
      createdAt: new Date()
    })
    const r = await analysisQueue.getActive("u1")
    expect(r).toMatchObject({ jobId: "j7", status: "PROCESSING" })
    expect(m.analysisJob.findFirst.mock.calls[0][0].where.userId).toBe("u1") // alcance por usuario
    m.analysisJob.findFirst.mockResolvedValue(null)
    expect(await analysisQueue.getActive("u1")).toBeNull()
  })

  it("F9 — queue-status: error interno del proveedor NUNCA se expone (mensaje seguro + sin secretos)", async () => {
    m.analysisJob.findUnique.mockResolvedValue({
      ...jobRow({ status: "FAILED", error: "Groq: Invalid API key gsk_SECRETO123" })
    })
    m.analysisJob.count.mockResolvedValue(0)
    const r = await analysisQueue.getStatus("j1", "u1")
    expect(r?.error).toBe("El análisis falló. Puedes intentarlo de nuevo.")
    expect(JSON.stringify(r)).not.toContain("gsk_SECRETO123")
    expect(JSON.stringify(r)).not.toContain("Groq")
  })

  it("F9 — getActive también sanea el error (la UI de restauración no filtra texto crudo)", async () => {
    m.analysisJob.findFirst.mockResolvedValue({
      id: "j7",
      status: "FAILED",
      analysisId: null,
      error: "UNCERTAIN_DELIVERY: worker murió con NVIDIA_API_KEY=nvapi-xxx",
      createdAt: new Date()
    })
    const r = await analysisQueue.getActive("u1")
    expect(r?.error).toContain("interrumpió")
    expect(r?.error).not.toContain("NVIDIA")
    expect(r?.error).not.toContain("nvapi")
  })
})
