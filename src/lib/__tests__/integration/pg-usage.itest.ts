import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest"
import {
  assertStagingEnv, getPrisma, idN, track, cleanupTracked,
  newExtraClient, closeExtraClients, sleep, RUN_ID,
} from "./pg-harness"

/**
 * GATE3 · PG-B — Usage & refunds sobre PostgreSQL REAL (staging5433).
 * Cargo y reembolsos reales; IA simulada; invariantes verificados en BD.
 */

vi.mock("@/lib/groq", () => ({ analyzeSkinWithGroq: vi.fn(async () => { throw new Error("IA REAL PROHIBIDA en PG-B") }) }))
vi.mock("@/lib/weather", () => ({ getWeather: vi.fn(async () => null), buildClimateContext: () => "Clima: test" }))
// Delegación real + dobles instrumentados (conteo de intentos e inyección de fallos)
vi.mock("@/lib/usage", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>
  const realDeduct = actual.checkAndDeductUsage as (...a: unknown[]) => Promise<unknown>
  const realRefund = actual.refundJobUsage as (...a: unknown[]) => Promise<{ refunded: boolean; reason?: string }>
  return {
    ...actual,
    checkAndDeductUsage: vi.fn((...a: unknown[]) => realDeduct(...a)),
    refundJobUsage: vi.fn((...a: unknown[]) => realRefund(...a)),
  }
})

import { refundJobUsage, checkAndDeductUsage } from "@/lib/usage"

type AnyDb = { $queryRaw: (t: TemplateStringsArray, ...v: unknown[]) => Promise<unknown>; [k: string]: never }
const holder: { current: AnyDb | null } = { current: null }
let queue: { add: (...a: never[]) => Promise<Record<string, unknown>> }

const files = () => [new File(["cargo-" + RUN_ID], "photo.jpg", { type: "image/jpeg" })]
const newKey = () => `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`

async function makeUser(plan: string, analysisUsed = 0): Promise<string> {
  const uid = idN("bu")
  await (holder.current as AnyDb).user.create({ data: { id: uid, email: `${uid}@it.local`, plan, analysisUsed } } as never)
  track("user", uid)
  return uid
}

async function makeJob(userId: string, over: Record<string, unknown> = {}): Promise<string> {
  const jid = idN("bjob")
  await (holder.current as AnyDb).analysisJob.create({
    data: { id: jid, userId, status: "FAILED", photos: "[]", photosHash: `bh_${RUN_ID}`, body: "{}", ...over },
  } as never)
  track("analysisJob", jid)
  return jid
}

async function chargeRow(userId: string, jobId: string): Promise<string> {
  const utId = idN("but")
  await (holder.current as AnyDb).usageTracking.create({ data: { id: utId, userId, type: "analysis", jobId } } as never)
  track("usageTracking", utId)
  return utId
}

beforeAll(async () => {
  assertStagingEnv()
  holder.current = await getPrisma()
  queue = (await import("@/lib/queue")).analysisQueue as never
})

afterAll(async () => {
  await cleanupTracked(holder.current as AnyDb)
  await closeExtraClients()
})

beforeEach(() => {
  vi.mocked(refundJobUsage).mockClear()
  vi.mocked(checkAndDeductUsage).mockClear()
})

describe("PG-B · usage y refunds sobre PostgreSQL real", () => {
  it("B1 — cargo y creación del job son atómicos (ambas filas existen juntas)", async () => {
    const u = await makeUser("FREE")
    const r = await queue.add(u, files(), {}, { idempotencyKey: newKey() } as never)
    const job = await (holder.current as AnyDb).analysisJob.findUnique({ where: { id: r.jobId } } as never) as Record<string, unknown> | null
    expect(job).not.toBeNull()
    // cargo FREE = incremento de analysisUsed (sin fila): UN cargo exacto…
    const uRow = (await (holder.current as AnyDb).user.findUnique({ where: { id: u } } as never)) as Record<string, number>
    expect(uRow.analysisUsed).toBe(1)
    // …y ninguna fila UsageTracking huérfana (el cargo mensual no genera fila)
    expect(await (holder.current as AnyDb).usageTracking.count({ where: { userId: u } } as never)).toBe(0)
  })

  it("B2 — rollback del cargo: sin job y sin cargo parcial (cero filas)", async () => {
    const u = await makeUser("FREE")
    vi.mocked(checkAndDeductUsage).mockRejectedValueOnce(new Error("fallo inyectado"))
    await expect(queue.add(u, files(), {}, { idempotencyKey: newKey() } as never)).rejects.toThrow(/fallo inyectado/)
    expect(await (holder.current as AnyDb).analysisJob.count({ where: { userId: u } } as never)).toBe(0)
    expect(await (holder.current as AnyDb).usageTracking.count({ where: { userId: u } } as never)).toBe(0)
  })

  it("B3 — reembolso correcto de un job elegible (flag + borrado del cargo)", async () => {
    const u = await makeUser("FREE", 7)
    const jid = await makeJob(u, { status: "FAILED" })
    await chargeRow(u, jid)
    const r = await refundJobUsage({ id: jid, userId: u })
    expect(r.refunded).toBe(true)
    const job = await (holder.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never) as Record<string, unknown>
    expect(job.quotaRefundedAt).not.toBeNull() // flag en BD
    expect(await (holder.current as AnyDb).usageTracking.count({ where: { jobId: jid } } as never)).toBe(0) // cargo borrado
    expect(((await (holder.current as AnyDb).user.findUnique({ where: { id: u } } as never)) as Record<string, number>).analysisUsed).toBe(7) // fila-cargo no toca el contador
  })

  it("B4 — DOS reembolsos CONCURRENTES: un solo efecto físico (contador intacto, cargo borrado1 vez)", async () => {
    const u = await makeUser("FREE", 7)
    const jid = await makeJob(u, { status: "FAILED" })
    await chargeRow(u, jid)
    const results = await Promise.all([
      refundJobUsage({ id: jid, userId: u }),
      refundJobUsage({ id: jid, userId: u }),
    ])
    // Ambos pueden reportar éxito (el perdedor confirma el reembolso previo)…
    expect(results.every((r) => r.refunded === true)).toBe(true)
    // …pero el EFECTO es único, probado por el estado persistido:
    expect(await (holder.current as AnyDb).usageTracking.count({ where: { jobId: jid } } as never)).toBe(0)
    const user = (await (holder.current as AnyDb).user.findUnique({ where: { id: u } } as never)) as Record<string, number>
    expect(user.analysisUsed).toBe(7) // SI hubiera doble efecto habría decrementado
    const job = await (holder.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never) as Record<string, unknown>
    expect(job.quotaRefundedAt).not.toBeNull()
  })

  it("B5 — reaper y sweeper CONCURRENTES: cada job se reembolsa exactamente una vez", async () => {
    // Estructuralmente los reads son disjuntos (reaper: PROCESSING vencido; sweep: FAILED) —
    // se ejecutan a la vez sobre2 jobs distintos y se verifica el invariante en BD.
    const u = await makeUser("FREE", 7)
    const jExpired = await makeJob(u, { status: "PROCESSING", leaseUntil: new Date(Date.now() - 60000), aiStartedAt: new Date() })
    const jFailed = await makeJob(u, { status: "FAILED" })
    await chargeRow(u, jExpired)
    await chargeRow(u, jFailed)
    const q = (await import("@/lib/queue")).analysisQueue as unknown as {
      recoverStale: () => Promise<void>; sweepRefunds: () => Promise<void>
    }
    await Promise.all([q.recoverStale(), q.sweepRefunds()])
    const jobs = await (holder.current as AnyDb).analysisJob.findMany({ where: { id: { in: [jExpired, jFailed] } } } as never) as Array<Record<string, unknown>>
    expect(jobs.every((j) => j.quotaRefundedAt !== null)).toBe(true) // ambos resueltos
    expect(await (holder.current as AnyDb).usageTracking.count({ where: { jobId: { in: [jExpired, jFailed] } } } as never)).toBe(0) // cargos devueltos
    const user = (await (holder.current as AnyDb).user.findUnique({ where: { id: u } } as never)) as Record<string, number>
    expect(user.analysisUsed).toBe(7) // sin ningún decremento doble
    expect(vi.mocked(refundJobUsage).mock.calls.length).toBeGreaterThanOrEqual(2) // ambas rutas ejecutadas
  })

  it("B6 — FAILED con result persistido NO se reembolsa antes de materializar (N2 en PG real)", async () => {
    const u = await makeUser("FREE", 7)
    const jid = await makeJob(u, { status: "FAILED", result: JSON.stringify({ skinType: "Mixta" }) })
    await chargeRow(u, jid)
    const r = await refundJobUsage({ id: jid, userId: u })
    expect(r).toEqual({ refunded: false, reason: "no_elegible" })
    const job = await (holder.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never) as Record<string, unknown>
    expect(job.quotaRefundedAt).toBeNull() // sin flag
    expect(await (holder.current as AnyDb).usageTracking.count({ where: { jobId: jid } } as never)).toBe(1) // cargo intacto
  })

  it("B7 — PROCESSING nunca se reembolsa (sin escrituras)", async () => {
    const u = await makeUser("FREE", 7)
    const jid = await makeJob(u, { status: "PROCESSING", leaseUntil: new Date(Date.now() + 300000) })
    await chargeRow(u, jid)
    const r = await refundJobUsage({ id: jid, userId: u })
    expect(r).toEqual({ refunded: false, reason: "no_elegible" })
    const job = await (holder.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never) as Record<string, unknown>
    expect(job.quotaRefundedAt).toBeNull()
    expect(job.status).toBe("PROCESSING")
    expect(await (holder.current as AnyDb).usageTracking.count({ where: { jobId: jid } } as never)).toBe(1)
  })

  it("B8 — COMPLETED nunca se reembolsa", async () => {
    const u = await makeUser("FREE", 7)
    const jid = await makeJob(u, { status: "COMPLETED", analysisId: "an-x" })
    await chargeRow(u, jid)
    const r = await refundJobUsage({ id: jid, userId: u })
    expect(r).toEqual({ refunded: false, reason: "no_elegible" })
    expect(await (holder.current as AnyDb).usageTracking.count({ where: { jobId: jid } } as never)).toBe(1)
  })

  it("B9 — sin UsageTracking: NO declara falso éxito (sin_efecto, flag de resolución puesta)", async () => {
    const u = await makeUser("FREE", 0)
    const jid = await makeJob(u, { status: "FAILED" }) // sin fila de cargo y contador en0
    const r = await refundJobUsage({ id: jid, userId: u })
    expect(r).toEqual({ refunded: false, reason: "sin_efecto" })
    const job = await (holder.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never) as Record<string, unknown>
    expect(job.quotaRefundedAt).not.toBeNull() // resolución duradera para el cleanup
    const user = (await (holder.current as AnyDb).user.findUnique({ where: { id: u } } as never)) as Record<string, number>
    expect(user.analysisUsed).toBe(0) // jamás decrementa de más
  })

  it("B10 — abort ANTES del commit (bloqueo de fila + timeout): sin efectos parciales", async () => {
    const u = await makeUser("FREE", 7)
    const jid = await makeJob(u, { status: "FAILED" })
    await chargeRow(u, jid)
    const locker = await newExtraClient()
    // se ARRANCA sin await para mantener la fila bloqueada durante el test
    const holdTx = (locker as never as { $transaction: (f: (t: unknown) => Promise<unknown>, o?: unknown) => Promise<unknown> }).$transaction(
      async (tx) => {
        await (tx as AnyDb).$queryRaw`SELECT id FROM "AnalysisJob" WHERE id = ${jid} FOR UPDATE`
        await sleep(7000) // mantiene la fila bloqueada > timeout de transacción de Prisma (5s)
        return null
      },
      { timeout: 20000, maxWait: 10000 }
    )
    await sleep(400)
    const r = await refundJobUsage({ id: jid, userId: u }) // la tx aborta por timeout → rollback
    expect(r.refunded).toBe(false)
    const job = await (holder.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never) as Record<string, unknown>
    expect(job.quotaRefundedAt).toBeNull() // SIN flag (no hubo commit)
    expect(await (holder.current as AnyDb).usageTracking.count({ where: { jobId: jid } } as never)).toBe(1) // cargo intacto
    await holdTx
  }, 40000)

  it("B11 — interrupción DESPUÉS del commit: la repetición es idempotente (sin doble efecto)", async () => {
    const u = await makeUser("FREE", 7)
    const jid = await makeJob(u, { status: "FAILED" })
    await chargeRow(u, jid)
    const first = await refundJobUsage({ id: jid, userId: u })
    expect(first.refunded).toBe(true)
    // «reintento tras caída del proceso»: misma llamada de nuevo
    const second = await refundJobUsage({ id: jid, userId: u })
    expect(second).toEqual({ refunded: true, reason: "ya_reembolsado" })
    const user = (await (holder.current as AnyDb).user.findUnique({ where: { id: u } } as never)) as Record<string, number>
    expect(user.analysisUsed).toBe(7) // un solo efecto físico en total
    expect(await (holder.current as AnyDb).usageTracking.count({ where: { jobId: jid } } as never)).toBe(0)
  })

  it("B12 — conservación del cargo: balance final add→FAILED→refund = cuota restaurada", async () => {
    const u = await makeUser("FREE", 0)
    const r = await queue.add(u, files(), {}, { idempotencyKey: newKey() } as never)
    // el cargo mensual (incremento) eleva el contador a1
    let user = (await (holder.current as AnyDb).user.findUnique({ where: { id: u } } as never)) as Record<string, number>
    expect(user.analysisUsed).toBe(1)
    // escenario: el job termina fallando
    await (holder.current as AnyDb).analysisJob.update({ where: { id: r.jobId }, data: { status: "FAILED", error: "terminal" } } as never)
    const refund = await refundJobUsage({ id: r.jobId as string, userId: u })
    expect(refund.refunded).toBe(true)
    user = (await (holder.current as AnyDb).user.findUnique({ where: { id: u } } as never)) as Record<string, number>
    expect(user.analysisUsed).toBe(0) // BALANCE: cuota1→0 restaurada exactamente
    const job = await (holder.current as AnyDb).analysisJob.findUnique({ where: { id: r.jobId } } as never) as Record<string, unknown>
    expect(job.quotaRefundedAt).not.toBeNull()
    expect(await (holder.current as AnyDb).usageTracking.count({ where: { userId: u } } as never)).toBe(0) // sin huérfanos
  })
})
