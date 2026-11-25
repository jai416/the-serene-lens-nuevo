import { describe, it, expect, vi, beforeAll, afterAll } from "vitest"
import { assertStagingEnv, getPrisma, idN, track, cleanupTracked, RUN_ID } from "./pg-harness"

/**
 * GATE3 · PG-D — Materialización sobre PostgreSQL REAL (staging5433).
 * IA simulada; el código REAL de materializeFromJob y del cron se ejecuta
 * contra la base; la unicidad se demuestra con el índice UNIQUE real.
 */

vi.mock("@/lib/groq", () => ({ analyzeSkinWithGroq: vi.fn(async () => { throw new Error("IA REAL PROHIBIDA en PG-D") }) }))
vi.mock("@/lib/weather", () => ({ getWeather: vi.fn(async () => null), buildClimateContext: () => "Clima: test" }))
vi.mock("@/lib/services/badge.service", () => ({ BadgeService: { checkAfterAnalysis: vi.fn(async () => {}) } }))
vi.mock("@/lib/services/group.service", () => ({ checkAndCompleteReferral: vi.fn(async () => {}) }))
vi.mock("@/lib/cron-auth", () => ({ verifyCronSecret: vi.fn(() => true) }))
// Fallo transitorio inyectable en la materialización (D5) manteniendo el resto real
vi.mock("@/lib/services/analysis.service", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>
  const state = { failNext: false }
  const real = actual.materializeAnalysis as (...a: unknown[]) => Promise<Record<string, unknown>>
  return {
    ...actual,
    __materializeTestControls: state,
    materializeAnalysis: vi.fn(async (...a: unknown[]) => {
      if (state.failNext) {
        state.failNext = false
        throw new Error("fallo transitorio inyectado")
      }
      return real(...a)
    }),
  }
})

import * as serviceModule from "@/lib/services/analysis.service"
import { POST as cleanupPost } from "@/app/api/cron/cleanup-analysis-jobs/route"

type AnyDb = { $queryRaw: (t: TemplateStringsArray, ...v: unknown[]) => Promise<unknown>; [k: string]: never }
const H = { current: null as AnyDb | null }
let queue: {
  materializeFromJob: (j: { id: string; userId: string; body: string | null; result: string }) => Promise<void>
  runJob: (r: unknown) => Promise<void>
}
const RESULT = JSON.stringify({
  skinType: "Mixta", observations: [{ zona: "Frente", detalle: "ok", severidad: "Leve" }],
  recommendations: ["Protector"], routine: { morning: [], evening: [] }, resumenGeneral: "ok",
  texture: "Leve", pores: "Leve", shine: "Bajo", uniformity: "Uniforme",
  apparentSensitivity: "Bajo", apparentOil: "Bajo",
})

async function makeUser(): Promise<string> {
  const uid = idN("du")
  await (H.current as AnyDb).user.create({ data: { id: uid, email: `${uid}@it.local` } } as never)
  track("user", uid)
  return uid
}

/** Cadena FK completa para poder usar clientId en SkinAnalysis. */
async function makeClientChain(): Promise<{ userId: string; clientId: string }> {
  const uid = await makeUser()
  const clinicId = idN("dclinic")
  await (H.current as AnyDb).clinic.create({
    data: { id: clinicId, name: "Clínica IT", slug: `slug-${RUN_ID}-${Math.random().toString(36).slice(2, 8)}`, referralCode: `rc-${RUN_ID}-${Math.random().toString(36).slice(2, 8)}`, ownerId: uid },
  } as never)
  track("clinic", clinicId)
  const clientId = idN("dclient")
  await (H.current as AnyDb).client.create({ data: { id: clientId, estheticianId: uid, clinicId, name: "Clienta IT" } } as never)
  track("client", clientId)
  return { userId: uid, clientId }
}

async function makeJob(userId: string, over: Record<string, unknown> = {}): Promise<string> {
  const jid = idN("djob")
  await (H.current as AnyDb).analysisJob.create({
    data: {
      id: jid, userId, status: "FAILED", photos: "[]", photosHash: `dh_${RUN_ID}`,
      body: JSON.stringify({ concerns: "acne", age: "25-30" }), result: RESULT,
      createdAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000), // >7d: elegible para el cron
      ...over,
    },
  } as never)
  track("analysisJob", jid)
  return jid
}

function rowOf(jid: string, userId: string, body: string | null): { id: string; userId: string; body: string | null; result: string } {
  return { id: jid, userId, body, result: RESULT }
}

const cronReq = () => new Request("http://localhost/api/cron/cleanup-analysis-jobs", { method: "POST" })

beforeAll(async () => {
  assertStagingEnv()
  H.current = await getPrisma()
  queue = (await import("@/lib/queue")).analysisQueue as never
})

afterAll(async () => {
  await cleanupTracked(H.current as AnyDb)
})

describe("PG-D · materialización sobre PostgreSQL real", () => {
  it("D1 — materialización idempotente: dos ejecuciones → UNA sola SkinAnalysis", async () => {
    const u = await makeUser()
    const jid = await makeJob(u, { status: "PROCESSING", leaseUntil: new Date(Date.now() + 300000) })
    const row = await (H.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never)
    await queue.materializeFromJob(row as never)
    await queue.materializeFromJob(row as never) // reintento
    const rows = (await (H.current as AnyDb).skinAnalysis.findMany({ where: { jobId: jid } } as never)) as unknown[]
    expect(rows).toHaveLength(1)
    const job = (await (H.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never)) as Record<string, unknown>
    expect(job.status).toBe("COMPLETED")
    expect(job.analysisId).toBeTruthy()
    expect(vi.mocked(await import("@/lib/groq")).analyzeSkinWithGroq).not.toHaveBeenCalled() // SIN IA
  })

  it("D2 — DOS workers materializando CONCURRENTEMENTE → una sola SkinAnalysis (unique real)", async () => {
    const u = await makeUser()
    const jid = await makeJob(u, { status: "PROCESSING", leaseUntil: new Date(Date.now() + 300000) })
    const row = await (H.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never)
    const results = await Promise.allSettled([
      queue.materializeFromJob(row as never),
      queue.materializeFromJob(row as never),
    ])
    // ambos caminos terminan sin error no controlado (el perdedor reutiliza la ganadora)
    expect(results.every((r) => r.status === "fulfilled")).toBe(true)
    const rows = (await (H.current as AnyDb).skinAnalysis.findMany({ where: { jobId: jid } } as never)) as unknown[]
    expect(rows).toHaveLength(1) // GARANTÍA: ni duplicado por carrera
    const job = (await (H.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never)) as Record<string, unknown>
    expect(job.analysisId).toBeTruthy()
  })

  it("D3 — violación REAL del índice único (P2002) y reutilización de la fila ganadora", async () => {
    const u = await makeUser()
    const jid = await makeJob(u, {})
    const winnerId = idN("dan")
    await (H.current as AnyDb).skinAnalysis.create({ data: { id: winnerId, userId: u, jobId: jid, skinType: "Ganadora", observations: "[]", recommendations: "[]" } } as never)
    // inserción duplicada DIRECTA → el índice UNIQUE real debe rechazarla
    let code: string | undefined
    try {
      await (H.current as AnyDb).skinAnalysis.create({ data: { id: idN("dan2"), userId: u, jobId: jid, observations: "[]", recommendations: "[]" } } as never)
    } catch (e) {
      code = (e as { code?: string }).code
    }
    expect(code).toBe("P2002") // error real de PostgreSQL/Prisma
    // recuperación: materializeFromJob reutiliza la ganadora (pre-chequeo) sin crear otra
    await queue.materializeFromJob(rowOf(jid, u, JSON.stringify({ concerns: "acne" })))
    const rows = (await (H.current as AnyDb).skinAnalysis.findMany({ where: { jobId: jid } } as never)) as Array<{ id: string }>
    expect(rows).toHaveLength(1)
    expect(rows[0].id).toBe(winnerId) // la ganadora se conserva
    const job = (await (H.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never)) as Record<string, unknown>
    expect(job.analysisId).toBe(winnerId)
  })

  it("D4 — crash lógico entre crear SkinAnalysis y vincular: recuperación SIN duplicado", async () => {
    const u = await makeUser()
    const jid = await makeJob(u, {})
    // estado «creado pero no vinculado» (crash previo simulado)
    const orphanId = idN("dorph")
    await (H.current as AnyDb).skinAnalysis.create({ data: { id: orphanId, userId: u, jobId: jid, observations: "[]", recommendations: "[]" } } as never)
    await queue.materializeFromJob(rowOf(jid, u, null))
    const rows = (await (H.current as AnyDb).skinAnalysis.findMany({ where: { jobId: jid } } as never)) as unknown[]
    expect(rows).toHaveLength(1) // NO segunda fila
    const job = (await (H.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never)) as Record<string, unknown>
    expect(job.analysisId).toBe(orphanId) // la huérfana quedó vinculada
  })

  it("D5 — reintento tras fallo transitorio: primer intento falla, el segundo recupera sin duplicar", async () => {
    const u = await makeUser()
    const jid = await makeJob(u, {})
    const controls = (serviceModule as unknown as { __materializeTestControls: { failNext: boolean } }).__materializeTestControls
    controls.failNext = true
    await expect(queue.materializeFromJob(rowOf(jid, u, null))).rejects.toThrow(/fallo transitorio/)
    // sin filas creadas por el intento fallido
    expect(await (H.current as AnyDb).skinAnalysis.count({ where: { jobId: jid } } as never)).toBe(0)
    // reintento
    await queue.materializeFromJob(rowOf(jid, u, null))
    expect(await (H.current as AnyDb).skinAnalysis.count({ where: { jobId: jid } } as never)).toBe(1)
  })

  it("D6 — cron sobre FAILED con result: conserva body (clientId y concerns) en el SkinAnalysis", async () => {
    const { userId: u, clientId } = await makeClientChain()
    const jid = await makeJob(u, { body: JSON.stringify({ clientId, concerns: "acne severo", age: "25-30" }) })
    const res = await cleanupPost(cronReq())
    expect(res.status).toBe(200)
    const body = (await res.json()) as { materialized: number; deleted: number }
    expect(body.materialized).toBeGreaterThanOrEqual(1)
    const analysis = (await (H.current as AnyDb).skinAnalysis.findFirst({ where: { jobId: jid } } as never)) as Record<string, unknown> | null
    expect(analysis).not.toBeNull()
    expect(analysis?.clientId).toBe(clientId) // atribución conservada
    expect(analysis?.concerns).toBe("acne severo")
    expect(analysis?.userId).toBe(u)
    expect(analysis?.jobId).toBe(jid) // vínculo análisis→job preservado
    // El cron (>7d) materializa y LIMPIA el job en la misma pasada (diseño F4):
    // la fila puede ya no existir; si existe, debe estar COMPLETED+analysisId.
    const job = (await (H.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never)) as Record<string, unknown> | null
    if (job) {
      expect(job.status).toBe("COMPLETED")
      expect(job.analysisId).toBe(analysis?.id)
    } else {
      expect(body.deleted).toBeGreaterThanOrEqual(1) // limpieza legítima evidenciada
    }
  })

  it("D7 — ejecutar el cron DOS veces: una sola materialización", async () => {
    const u = await makeUser()
    const jid = await makeJob(u, {})
    await cleanupPost(cronReq())
    await cleanupPost(cronReq())
    expect(await (H.current as AnyDb).skinAnalysis.count({ where: { jobId: jid } } as never)).toBe(1)
  })

  it("D8 — ownership correcto: userId, jobId y analysisId consistentes en las tres filas", async () => {
    const { userId: u, clientId } = await makeClientChain()
    const jid = await makeJob(u, { status: "PROCESSING", leaseUntil: new Date(Date.now() + 300000), body: JSON.stringify({ clientId, concerns: "arrugas" }) })
    const row = await (H.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never)
    await queue.runJob(row) // camino del worker (recuperación con result)
    const job = (await (H.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never)) as Record<string, unknown>
    const analysis = (await (H.current as AnyDb).skinAnalysis.findFirst({ where: { jobId: jid } } as never)) as Record<string, unknown> | null
    expect(job.status).toBe("COMPLETED")
    expect(job.analysisId).toBe(analysis?.id) // job → análisis
    expect(analysis?.userId).toBe(u) // propiedad del usuario
    expect(analysis?.jobId).toBe(jid) // análisis → job
    expect(analysis?.clientId).toBe(clientId) // clienta conservada
    expect(analysis?.concerns).toBe("arrugas")
  })

  it("D9 — body null (legado): materializa SIN clientId y sin error", async () => {
    const u = await makeUser()
    const jid = await makeJob(u, { body: null })
    await queue.materializeFromJob(rowOf(jid, u, null))
    const analysis = (await (H.current as AnyDb).skinAnalysis.findFirst({ where: { jobId: jid } } as never)) as Record<string, unknown> | null
    expect(analysis).not.toBeNull()
    expect(analysis?.clientId).toBeNull()
    expect(analysis?.userId).toBe(u)
    expect(await (H.current as AnyDb).skinAnalysis.count({ where: { jobId: jid } } as never)).toBe(1)
  })

  it("D10 — carrera cron + worker: un solo resultado persistido y un solo registro", async () => {
    const u = await makeUser()
    const jid = await makeJob(u, { status: "FAILED" })
    const row = await (H.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never)
    const [cronRes] = await Promise.all([cleanupPost(cronReq()), queue.materializeFromJob(row as never)])
    expect(cronRes.status).toBe(200)
    const rows = (await (H.current as AnyDb).skinAnalysis.findMany({ where: { jobId: jid } } as never)) as Array<{ id: string }>
    expect(rows).toHaveLength(1) // un solo resultado materializado
    // el job (>7d) pudo ser limpiado por el cron en la misma pasada:
    const job = (await (H.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never)) as Record<string, unknown> | null
    if (job) {
      expect(job.status).toBe("COMPLETED")
      expect(job.analysisId).toBe(rows[0].id)
    }
    expect(await (H.current as AnyDb).skinAnalysis.count({ where: { jobId: jid, userId: u } } as never)).toBe(1)
  })
})
