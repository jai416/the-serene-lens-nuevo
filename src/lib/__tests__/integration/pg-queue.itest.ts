import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest"
import {
  assertStagingEnv, getPrisma, id, idN, track, cleanupTracked,
  newExtraClient, closeExtraClients, createBarrier, waitFor, sleep, RUN_ID,
} from "./pg-harness"

/**
 * GATE3 · PG-A — Durable queue sobre PostgreSQL REAL (staging5433).
 * IA simulada (groq), clima simulado, servicios laterales a no-op.
 * La persistencia se verifica SIEMPRE consultando PostgreSQL.
 */

vi.mock("@/lib/groq", () => ({
  analyzeSkinWithGroq: vi.fn(async () => ({
    skinType: "Mixta", observations: [{ zona: "Frente", detalle: "ok", severidad: "Leve" }],
    recommendations: ["Protector solar"], routine: { morning: ["Lavar"], evening: ["Sérum"] },
    resumenGeneral: "resultado simulado", confidence: "Alta",
    texture: "Leve", pores: "Leve", shine: "Bajo", uniformity: "Uniforme",
    apparentSensitivity: "Bajo", apparentOil: "Bajo",
  })),
}))
vi.mock("@/lib/weather", () => ({ getWeather: vi.fn(async () => null), buildClimateContext: () => "Clima: test" }))
vi.mock("@/lib/services/badge.service", () => ({ BadgeService: { checkAfterAnalysis: vi.fn(async () => {}) } }))
vi.mock("@/lib/services/group.service", () => ({ checkAndCompleteReferral: vi.fn(async () => {}) }))
vi.mock("@/lib/analysis-cache", async (orig) => ({
  ...(await orig() as Record<string, unknown>),
  setCachedAnalysis: vi.fn(async () => {}), // escritura de caché fuera del alcance de PG-A
}))
// A5 inyecta fallos en el CARGO manteniendo el resto real (delegación)
vi.mock("@/lib/usage", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>
  const real = actual.checkAndDeductUsage as (...a: unknown[]) => Promise<unknown>
  return { ...actual, checkAndDeductUsage: vi.fn((...a: unknown[]) => real(...a)) }
})

import { AnalysisService } from "@/lib/services/analysis.service"
import { logger } from "@/lib/logger"
import { checkAndDeductUsage } from "@/lib/usage"

type AnyDb = { $queryRaw: (t: TemplateStringsArray, ...v: unknown[]) => Promise<unknown>; [k: string]: never }
const db = { current: null as AnyDb | null }
let queue: { add: (...a: never[]) => Promise<Record<string, unknown>>; [k: string]: (...a: never[]) => Promise<unknown> }
let processSpy: ReturnType<typeof vi.spyOn>
const origProcess = AnalysisService.processAnalysis.bind(AnalysisService)

const files = () => [new File(["fijo-" + RUN_ID], "photo.jpg", { type: "image/jpeg" })]
const newKey = () => `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`

async function makeUser(plan = "FREE"): Promise<string> {
  const uid = idN("u")
  await (db.current as AnyDb).user.create({ data: { id: uid, email: `${uid}@it.local`, plan } } as never)
  track("user", uid)
  return uid
}

async function makeJob(userId: string, over: Record<string, unknown> = {}): Promise<string> {
  const jid = idN("job")
  await (db.current as AnyDb).analysisJob.create({
    data: {
      id: jid, userId, status: "PENDING", photos: JSON.stringify(["Zm90b3M="]),
      photosHash: `h_${RUN_ID}_${Math.random().toString(36).slice(2)}`, body: "{}", ...over,
    },
  } as never)
  track("analysisJob", jid)
  return jid
}

beforeAll(async () => {
  assertStagingEnv()
  db.current = await getPrisma()
  queue = (await import("@/lib/queue")).analysisQueue as never
  processSpy = vi.spyOn(AnalysisService, "processAnalysis")
  processSpy.mockImplementation((...a: never[]) => (origProcess as never as (...b: never[]) => unknown)(...a) as never)
})

afterAll(async () => {
  processSpy.mockRestore()
  await cleanupTracked(db.current as AnyDb)
  await closeExtraClients()
})

beforeEach(() => {
  vi.mocked(checkAndDeductUsage).mockClear()
  processSpy.mockImplementation((...a: never[]) => (origProcess as never as (...b: never[]) => unknown)(...a) as never)
})

describe("PG-A · durable queue sobre PostgreSQL real", () => {
  it("A1 — dos workers concurrentes NO reclaman el mismo job (cada job procesado exactamente 1 vez)", async () => {
    const u = await makeUser()
    const j1 = await makeJob(u)
    const j2 = await makeJob(u)
    const barrier = createBarrier(2)
    const seen: string[] = []
    processSpy.mockImplementation((...a: never[]) => {
      const opts = a[4] as { jobId?: string } | undefined
      seen.push(String(opts?.jobId))
      void barrier.wait()
      return origProcess(...(a as never[])) as never
    })
    const q = queue as unknown as { claimAvailable: () => Promise<void> }
    await Promise.all([q.claimAvailable(), q.claimAvailable()])
    await waitFor(async () => {
      const n = await (db.current as AnyDb).analysisJob.count({ where: { id: { in: [j1, j2] }, status: "COMPLETED" } } as never)
      return n === 2
    }, 20000, "ambos jobs COMPLETED")
    expect(seen).toHaveLength(2)
    expect(new Set(seen)).toEqual(new Set([j1, j2])) // sin doble procesamiento
  }, 40000)

  it("A2 — dos workers retienen SIMULTÁNEAMENTE jobs distintos (ambos PROCESSING con lease)", async () => {
    const u = await makeUser()
    const j1 = await makeJob(u)
    const j2 = await makeJob(u)
    let arrived = 0
    let release: () => void = () => {}
    const hold = new Promise<void>((r) => { release = r })
    processSpy.mockImplementation(async (...a: never[]) => {
      arrived += 1
      await hold
      return origProcess(...(a as never[])) as never
    })
    const q = queue as unknown as { claimAvailable: () => Promise<void> }
    const claims = Promise.all([q.claimAvailable(), q.claimAvailable()])
    await waitFor(() => arrived === 2, 15000, "ambos workers dentro de processAnalysis")
    // EVIDENCIA: en este instante ambos jobs están PROCESSING con lease activo
    const rows = await (db.current as AnyDb).analysisJob.findMany({ where: { id: { in: [j1, j2] } } } as never) as Array<{ id: string; status: string; leaseUntil: Date | null }>
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.status === "PROCESSING" && r.leaseUntil !== null && r.leaseUntil > new Date())).toBe(true)
    release()
    await claims
    await waitFor(async () => (await (db.current as AnyDb).analysisJob.count({ where: { id: { in: [j1, j2] }, status: "COMPLETED" } } as never)) === 2, 20000, "completados")
  }, 40000)

  it("A3 — misma clave + mismo payload (secuencial y CONCURRENTES) →1 job y UN solo cargo", async () => {
    const uSeq = await makeUser()
    const key = newKey()
    const r1 = await queue.add(uSeq, files(), {}, { idempotencyKey: key } as never)
    const r2 = await queue.add(uSeq, files(), {}, { idempotencyKey: key } as never)
    expect(r2.jobId).toBe(r1.jobId)
    expect(r2.deduped).toBe(true)
    const jobsSeq = await (db.current as AnyDb).analysisJob.count({ where: { userId: uSeq } } as never)
    expect(jobsSeq).toBe(1)
    // cargo FREE = incremento de analysisUsed (sin fila UsageTracking): un solo cargo →1
    const userSeq = (await (db.current as AnyDb).user.findUnique({ where: { id: uSeq } } as never)) as Record<string, number>
    expect(userSeq.analysisUsed).toBe(1)

    const uConc = await makeUser()
    const key2 = newKey()
    const [a, b] = await Promise.all([
      queue.add(uConc, files(), {}, { idempotencyKey: key2 } as never),
      queue.add(uConc, files(), {}, { idempotencyKey: key2 } as never),
    ])
    expect(a.jobId).toBe(b.jobId) // el lock serializa: ambos ven el MISMO job
    const jobsConc = await (db.current as AnyDb).analysisJob.count({ where: { userId: uConc } } as never)
    expect(jobsConc).toBe(1)
    // cargo FREE = incremento de analysisUsed (sin fila): UN cargo bajo concurrencia
    const userConc = (await (db.current as AnyDb).user.findUnique({ where: { id: uConc } } as never)) as Record<string, number>
    expect(userConc.analysisUsed).toBe(1)
  }, 40000)

  it("A4 — lock_timeout (3s) + reintentos ACOTADOS (2) ante contención: sin job ni cargo", async () => {
    const u = await makeUser()
    const holder = await newExtraClient()
    // GATE: el holder retiene el lock hasta que el test lo libere — debe
    // superar el presupuesto TOTAL de reintentos (3 intentos ×3s) para
    // demostrar los reintentos acotados contra un lock realmente persistente.
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => { release = r })
    const holderTx = (holder as never as { $transaction: (f: (t: unknown) => Promise<unknown>, o?: unknown) => Promise<unknown> }).$transaction(
      async (tx) => {
        await (tx as AnyDb).$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${"anlz:" + u}))::text`
        await gate // tx (y lock) abiertos hasta la orden del test
        return null
      },
      { timeout: 60000, maxWait: 10000 }
    )
    await sleep(400) // el holder toma el lock
    const warnSpy = vi.spyOn(logger, "warn")
    await expect(queue.add(u, files(), {}, { idempotencyKey: newKey() } as never)).rejects.toThrow()
    // reintentos acotados: exactamente2 avisos de contención (intentos0 y1)
    const contention = warnSpy.mock.calls.filter((c) => String(c[0]).includes("lock contention"))
    expect(contention).toHaveLength(2)
    warnSpy.mockRestore()
    // NINGÚN efecto: sin job, sin cargo
    expect(await (db.current as AnyDb).analysisJob.count({ where: { userId: u } } as never)).toBe(0)
    expect(await (db.current as AnyDb).usageTracking.count({ where: { userId: u } } as never)).toBe(0)
    release() // se libera el lock tras agotarse los reintentos
    await holderTx
    // liberado el lock: la MISMA operación ahora proceede (recuperación)
    const ok = await queue.add(u, files(), {}, { idempotencyKey: newKey() } as never)
    expect(ok.jobId).toBeTruthy()
    const uA4 = (await (db.current as AnyDb).user.findUnique({ where: { id: u } } as never)) as Record<string, number>
    expect(uA4.analysisUsed).toBe(1) // un solo cargo tras la recuperación
    // higiene: terminaliza su job PENDING para no afectar a otros tests
    await (db.current as AnyDb).analysisJob.update({ where: { id: ok.jobId as string }, data: { status: "FAILED", error: "A4-terminalizado" } } as never)
  }, 90000)

  it("A5 — fallo del cargo DENTRO de la transacción → ROLLBACK completo (sin job, sin cargo)", async () => {
    const u = await makeUser()
    vi.mocked(checkAndDeductUsage).mockRejectedValueOnce(new Error("fallo inyectado cargo"))
    await expect(queue.add(u, files(), {}, { idempotencyKey: newKey() } as never)).rejects.toThrow(/fallo inyectado cargo/)
    // ROLLBACK real en PostgreSQL: el job creado dentro de la tx NO existe
    expect(await (db.current as AnyDb).analysisJob.count({ where: { userId: u } } as never)).toBe(0)
    expect(await (db.current as AnyDb).usageTracking.count({ where: { userId: u } } as never)).toBe(0)
  })

  it("A6 — lease vencido sin IA iniciada → REQUEUE con attempts+1 (recuperación acotada)", async () => {
    const u = await makeUser()
    const jid = await makeJob(u, { status: "PROCESSING", leaseUntil: new Date(Date.now() - 60000), aiStartedAt: null, attempts: 0 })
    await (queue as unknown as { recoverStale: () => Promise<void> }).recoverStale()
    const row = await (db.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never) as Record<string, unknown>
    expect(row.status).toBe("PENDING")
    expect(row.attempts).toBe(1) // F5: cada REQUEUE consume un intento
    expect(row.leaseUntil).toBeNull()
    expect(row.aiStartedAt).toBeNull()
    // higiene: el job REQUEUEado se marca terminal para no afectar a otros tests
    await (db.current as AnyDb).analysisJob.update({ where: { id: jid }, data: { status: "FAILED", error: "A6-terminalizado" } } as never)
  })

  it("A7 — el heartbeat EXTENDE el lease durante un procesamiento largo (30s reales)", async () => {
    const u = await makeUser()
    const jid = await makeJob(u, { status: "PROCESSING", leaseUntil: new Date(Date.now() + 60000), aiStartedAt: null })
    const row = await (db.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never) as Record<string, unknown>
    let initialLease: Date | null = null
    let finalLease: Date | null = null
    processSpy.mockImplementation(async (..._a: never[]) => {
      const cur = await (db.current as AnyDb).analysisJob.findUnique({ where: { id: jid }, select: { leaseUntil: true } } as never) as { leaseUntil: Date }
      initialLease = cur.leaseUntil
      await sleep(31000) // > HEARTBEAT_MS (30s): el intervalo real debe dispararse
      const after = await (db.current as AnyDb).analysisJob.findUnique({ where: { id: jid }, select: { leaseUntil: true } } as never) as { leaseUntil: Date }
      finalLease = after.leaseUntil
      return { analysis: { id: id("an-hb") }, result: {} } as never
    })
    await (queue as unknown as { runJob: (r: unknown) => Promise<void> }).runJob(row)
    expect(initialLease).not.toBeNull()
    expect(finalLease).not.toBeNull()
    // El heartbeat (now+5min) debió dispararse: el lease final supera al inicial en >2min
    expect((finalLease as Date).getTime()).toBeGreaterThan((initialLease as Date).getTime() + 120000)
    const after = await (db.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never) as Record<string, unknown>
    expect(after.status).toBe("COMPLETED")
  }, 60000)

  it("A8 — lease vencido CON iaStartedAt → terminal UNCERTAIN_DELIVERY, sin IA y con reembolso aplicado", async () => {
    const u = await makeUser()
    const jid = await makeJob(u, {
      status: "PROCESSING", leaseUntil: new Date(Date.now() - 60000), aiStartedAt: new Date(Date.now() - 90000), attempts: 1,
    })
    // cargo real asociado al job (fila usageTracking)
    const utA = idN("ut")
    await (db.current as AnyDb).usageTracking.create({ data: { id: utA, userId: u, type: "analysis", jobId: jid } } as never)
    track("usageTracking", utA)
    const aiCallsBefore = vi.mocked(await import("@/lib/groq")).analyzeSkinWithGroq.mock.calls.length
    await (queue as unknown as { recoverStale: () => Promise<void> }).recoverStale()
    const row = await (db.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never) as Record<string, unknown>
    expect(row.status).toBe("FAILED")
    expect(String(row.error)).toContain("UNCERTAIN_DELIVERY") // sin reintento ciego
    expect(row.quotaRefundedAt).not.toBeNull() // reembolso aplicado (real)
    expect(await (db.current as AnyDb).usageTracking.count({ where: { jobId: jid } } as never)).toBe(0) // cargo devuelto
    const aiCallsAfter = vi.mocked(await import("@/lib/groq")).analyzeSkinWithGroq.mock.calls.length
    expect(aiCallsAfter).toBe(aiCallsBefore) // NUNCA se reintentó la IA
  })

  it("A9 — attempts al máximo → terminal RECOVERY_LIMIT (sin requeue infinito)", async () => {
    const u = await makeUser()
    const jid = await makeJob(u, { status: "PROCESSING", leaseUntil: new Date(Date.now() - 60000), aiStartedAt: null, attempts: 3 })
    const utA = idN("ut")
    await (db.current as AnyDb).usageTracking.create({ data: { id: utA, userId: u, type: "analysis", jobId: jid } } as never)
    track("usageTracking", utA)
    await (queue as unknown as { recoverStale: () => Promise<void> }).recoverStale()
    const row = await (db.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never) as Record<string, unknown>
    expect(row.status).toBe("FAILED") // NO vuelve a PENDING
    expect(String(row.error)).toContain("RECOVERY_LIMIT")
    expect(row.attempts).toBe(3)
    expect(await (db.current as AnyDb).usageTracking.count({ where: { jobId: jid } } as never)).toBe(0) // reembolso real
  })

  it("A10 — jobs terminales (FAILED/COMPLETED) NUNCA se reclaman", async () => {
    const u = await makeUser()
    const jFailed = await makeJob(u, { status: "FAILED", error: "previo" })
    const jDone = await makeJob(u, { status: "COMPLETED", analysisId: "an-previo" })
    const beforeJobs = processSpy.mock.calls.map((c) => (c[4] as { jobId?: string } | undefined)?.jobId)
    await (queue as unknown as { claimAvailable: () => Promise<void> }).claimAvailable()
    await sleep(300)
    const afterJobs = processSpy.mock.calls.map((c) => (c[4] as { jobId?: string } | undefined)?.jobId)
    // Contrato: NINGÚN worker procesó los jobs terminales de ESTE test
    // (otros jobs PENDING legítimos de tests previos sí pueden reclamarse)
    expect(afterJobs).not.toContain(jFailed)
    expect(afterJobs).not.toContain(jDone)
    expect(beforeJobs).not.toContain(jFailed)
    expect(beforeJobs).not.toContain(jDone)
    const rows = await (db.current as AnyDb).analysisJob.findMany({ where: { id: { in: [jFailed, jDone] } } } as never) as Array<{ status: string; error: string | null }>
    expect(rows.find((r) => r.id === jFailed)?.status).toBe("FAILED")
    expect(rows.find((r) => r.id === jDone)?.status).toBe("COMPLETED")
  })

  it("A11 — resultado persistido → recuperación y materialización SIN nueva llamada de IA", async () => {
    const u = await makeUser()
    const jid = await makeJob(u, {
      status: "PROCESSING", leaseUntil: new Date(Date.now() + 300000), aiStartedAt: new Date(),
      result: JSON.stringify({ skinType: "Mixta", observations: [{ zona: "Frente", detalle: "x", severidad: "Leve" }], recommendations: ["r"], texture: "Leve", pores: "Leve", shine: "Bajo", uniformity: "Uniforme", apparentSensitivity: "Bajo", apparentOil: "Bajo" }),
      body: JSON.stringify({ concerns: "acne", age: "25-30" }),
    })
    const aiBefore = vi.mocked(await import("@/lib/groq")).analyzeSkinWithGroq.mock.calls.length
    const procBefore = processSpy.mock.calls.length
    const row = await (db.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never) as Record<string, unknown>
    await (queue as unknown as { runJob: (r: unknown) => Promise<void> }).runJob(row)
    const done = await (db.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never) as Record<string, unknown>
    expect(done.status).toBe("COMPLETED")
    expect(done.analysisId).toBeTruthy()
    const analysis = await (db.current as AnyDb).skinAnalysis.findFirst({ where: { jobId: jid } } as never) as Record<string, unknown> | null
    expect(analysis).not.toBeNull()
    expect(analysis?.userId).toBe(u)
    expect(analysis?.concerns).toBe("acne") // contexto conservado
    expect(processSpy.mock.calls.length).toBe(procBefore) // SIN processAnalysis
    expect(vi.mocked(await import("@/lib/groq")).analyzeSkinWithGroq.mock.calls.length).toBe(aiBefore) // SIN IA
  })

  it("A12 — mismo contenido con claves distintas → deduplicación real (1 job, 1 cargo)", async () => {
    const u = await makeUser()
    const first = await queue.add(u, files(), { concerns: "acne" }, { idempotencyKey: newKey() } as never)
    const second = await queue.add(u, files(), { concerns: "acne" }, { idempotencyKey: newKey() } as never)
    expect(second.jobId).toBe(first.jobId)
    expect(second.deduped).toBe(true)
    expect(await (db.current as AnyDb).analysisJob.count({ where: { userId: u } } as never)).toBe(1)
    const uRow = (await (db.current as AnyDb).user.findUnique({ where: { id: u } } as never)) as Record<string, number>
    expect(uRow.analysisUsed).toBe(1) // UN solo cargo (incremento FREE)
  })
})
