import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest"
import {
  assertStagingEnv, getPrisma, idN, track, cleanupTracked,
  closeExtraClients, waitFor, RUN_ID,
} from "./pg-harness"

/**
 * GATE4-B · Flujos END-TO-END controlados sobre PostgreSQL REAL (staging).
 * IA simulada con resultado sintético; toda evidencia = estado persistido.
 */

vi.mock("@/lib/groq", () => ({
  analyzeSkinWithGroq: vi.fn(async () => ({
    skinType: "Mixta", observations: [{ zona: "Frente", detalle: "ok", severidad: "Leve" }],
    recommendations: ["Protector"], routine: { morning: ["Lavar"], evening: ["Sérum"] },
    resumenGeneral: "e2e", confidence: "Alta",
    texture: "Leve", pores: "Leve", shine: "Bajo", uniformity: "Uniforme",
    apparentSensitivity: "Bajo", apparentOil: "Bajo",
  })),
}))
vi.mock("@/lib/weather", () => ({ getWeather: vi.fn(async () => null), buildClimateContext: () => "Clima: test" }))
vi.mock("@/lib/services/badge.service", () => ({ BadgeService: { checkAfterAnalysis: vi.fn(async () => {}) } }))
vi.mock("@/lib/services/group.service", () => ({ checkAndCompleteReferral: vi.fn(async () => {}) }))
vi.mock("@/lib/analysis-cache", async (orig) => ({
  ...(await orig() as Record<string, unknown>),
  setCachedAnalysis: vi.fn(async () => {}), // sin escrituras de caché en E2E
}))

import { AnalysisService } from "@/lib/services/analysis.service"
import { operationFingerprint } from "@/lib/analysis-jobs"
import { buildAnalysisCacheKey, getCachedAnalysis } from "@/lib/analysis-cache"

type AnyDb = { $queryRaw: (t: TemplateStringsArray, ...v: unknown[]) => Promise<unknown>; [k: string]: never }
const H = { current: null as AnyDb | null }
let queue: {
  add: (...a: never[]) => Promise<Record<string, unknown>>
  getStatus: (j: string, u: string) => Promise<Record<string, unknown> | null>
  materializeFromJob: (j: { id: string; userId: string; body: string | null; result: string }) => Promise<void>
  [k: string]: (...a: never[]) => Promise<unknown>
}
let processSpy: ReturnType<typeof vi.spyOn>
const origProcess = AnalysisService.processAnalysis.bind(AnalysisService)

const SYNTH = {
  skinType: "Mixta", observations: [{ zona: "Frente", detalle: "ok", severidad: "Leve" }],
  recommendations: ["Protector"], routine: { morning: ["Lavar"], evening: ["Sérum"] },
  resumenGeneral: "e2e", confidence: "Alta",
  texture: "Leve", pores: "Leve", shine: "Bajo", uniformity: "Uniforme",
  apparentSensitivity: "Bajo", apparentOil: "Bajo",
}

const files = (tag: string) => [new File([`${tag}-${RUN_ID}`], "photo.jpg", { type: "image/jpeg" })]
const newKey = () => `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`

async function makeUser(plan = "FREE"): Promise<string> {
  const uid = idN("eu")
  await (H.current as AnyDb).user.create({ data: { id: uid, email: `${uid}@it.local`, plan } } as never)
  track("user", uid)
  return uid
}

async function makeClientChain(): Promise<{ userId: string; clientId: string }> {
  const uid = await makeUser()
  const clinicId = idN("eclinic")
  await (H.current as AnyDb).clinic.create({
    data: { id: clinicId, name: "Clínica E2E", slug: `e2e-${RUN_ID}-${Math.random().toString(36).slice(2, 8)}`, referralCode: `rc-e2e-${RUN_ID}-${Math.random().toString(36).slice(2, 8)}`, ownerId: uid },
  } as never)
  track("clinic", clinicId)
  const clientId = idN("eclient")
  await (H.current as AnyDb).client.create({ data: { id: clientId, estheticianId: uid, clinicId, name: "Clienta E2E" } } as never)
  track("client", clientId)
  return { userId: uid, clientId }
}

async function makeJob(userId: string, over: Record<string, unknown> = {}): Promise<string> {
  const jid = idN("ejob")
  await (H.current as AnyDb).analysisJob.create({
    data: { id: jid, userId, status: "PENDING", photos: JSON.stringify(["Zm90"]), photosHash: `eh_${RUN_ID}_${Math.random().toString(36).slice(2)}`, body: "{}", ...over },
  } as never)
  track("analysisJob", jid)
  return jid
}

async function addChargeRow(userId: string, jobId: string): Promise<void> {
  const utId = idN("eut")
  await (H.current as AnyDb).usageTracking.create({ data: { id: utId, userId, type: "analysis", jobId } } as never)
  track("usageTracking", utId)
}

async function userRow(uid: string): Promise<Record<string, number>> {
  return (await (H.current as AnyDb).user.findUnique({ where: { id: uid } } as never)) as Record<string, number>
}

async function jobRow(jid: string): Promise<Record<string, unknown>> {
  return (await (H.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never)) as Record<string, unknown>
}

const claim = () => (queue as unknown as { claimAvailable: () => Promise<void> }).claimAvailable()
/** Higiene: terminaliza jobs PENDING propios para no contaminar tests posteriores. */
async function terminalize(jobIds: string[]): Promise<void> {
  const r = (await (H.current as AnyDb).analysisJob.updateMany({
    where: { id: { in: jobIds }, status: "PENDING" },
    data: { status: "FAILED", error: "e2e-terminalizado" },
  } as never)) as { count: number }
  console.error(`[terminalize] ids=${JSON.stringify(jobIds)} count=${r.count}`)
}
const recover = () => (queue as unknown as { recoverStale: () => Promise<void> }).recoverStale()

beforeAll(async () => {
  assertStagingEnv()
  H.current = await getPrisma()
  queue = (await import("@/lib/queue")).analysisQueue as never
  processSpy = vi.spyOn(AnalysisService, "processAnalysis")
  processSpy.mockImplementation((...a: never[]) => (origProcess as never as (...b: never[]) => unknown)(...a) as never)
})

afterAll(async () => {
  processSpy.mockRestore()
  await cleanupTracked(H.current as AnyDb)
  await closeExtraClients()
})

beforeEach(async () => {
  processSpy.mockImplementation((...a: never[]) => (origProcess as never as (...b: never[]) => unknown)(...a) as never)
  const g = await import("@/lib/groq")
  vi.mocked(g.analyzeSkinWithGroq).mockClear()
  vi.mocked(g.analyzeSkinWithGroq).mockResolvedValue(SYNTH as never)
})

describe("GATE4-B · Flujo1 — creación y finalización completo", () => {
  it("usuario+clienta → job+cargo → claim → procesamiento sintético → materialización → COMPLETED con1 análisis y1 cargo", async () => {
    const { userId: u, clientId } = await makeClientChain()
    //1-4 creación con cargo atómico
    const r = await queue.add(u, files("f1"), { clientId, concerns: "acne" }, { idempotencyKey: newKey(), clientId } as never)
    expect((await jobRow(r.jobId as string)).status).toBe("PENDING")
    expect((await userRow(u)).analysisUsed).toBe(1) // cargo único
    //5-6 reclamo + procesamiento REAL con IA sintética
    await claim()
    //7-9 materialización y estado final
    await waitFor(async () => {
      const j = await jobRow(r.jobId as string)
      return j.status === "COMPLETED" && Boolean(j.analysisId)
    }, 20000, "job COMPLETED")
    const analyses = (await (H.current as AnyDb).skinAnalysis.findMany({ where: { jobId: r.jobId } } as never)) as Array<Record<string, unknown>>
    expect(analyses).toHaveLength(1) // UNA sola fila
    expect(analyses[0].userId).toBe(u)
    expect(analyses[0].clientId).toBe(clientId) // clienta correcta
    expect(analyses[0].concerns).toBe("acne")
    expect((await jobRow(r.jobId as string)).analysisId).toBe(analyses[0].id)
    //10 un solo cargo y un solo análisis
    expect((await userRow(u)).analysisUsed).toBe(1)
    expect(await (H.current as AnyDb).skinAnalysis.count({ where: { userId: u } } as never)).toBe(1)
    expect(await (H.current as AnyDb).usageTracking.count({ where: { userId: u } } as never)).toBe(0)
  }, 40000)
})

describe("GATE4-B · Flujo2 — deduplicación y huella", () => {
  it("equivalentes →1 job1 cargo; contexto distinto → huella distinta → NUEVA operación", async () => {
    const u = await makeUser()
    const key1 = newKey()
    const a = await queue.add(u, files("f2"), { concerns: "acne" }, { idempotencyKey: key1 } as never)
    const b = await queue.add(u, files("f2"), { concerns: "acne" }, { idempotencyKey: key1 } as never)
    expect(b.jobId).toBe(a.jobId) // misma clave
    const c = await queue.add(u, files("f2"), { concerns: "acne" }, { idempotencyKey: newKey() } as never)
    expect(c.jobId).toBe(a.jobId) // clave distinta, mismo contenido → dedupe
    expect(c.deduped).toBe(true)
    expect(await (H.current as AnyDb).analysisJob.count({ where: { userId: u } } as never)).toBe(1)
    expect((await userRow(u)).analysisUsed).toBe(1) // sin segundo cargo
    // huella distingue operaciones con contexto distinto
    const fp1 = operationFingerprint({ photosHash: "h", clientId: null, body: { concerns: "acne" } })
    const fp2 = operationFingerprint({ photosHash: "h", clientId: null, body: { concerns: "arrugas" } })
    expect(fp1).not.toBe(fp2)
    const d = await queue.add(u, files("f2"), { concerns: "arrugas" }, { idempotencyKey: newKey() } as never)
    expect(d.jobId).not.toBe(a.jobId) // operación distinta → job distinto
    expect(await (H.current as AnyDb).analysisJob.count({ where: { userId: u } } as never)).toBe(2)
    expect((await userRow(u)).analysisUsed).toBe(2) //2 operaciones =2 cargos
    await terminalize([a.jobId as string, d.jobId as string]) // higiene: F2 no deja PENDING
  }, 40000)
})

describe("GATE4-B · Flujo3 — fallo y recuperación", () => {
  it("fallo de IA controlado → reencolado con attempts=1 y cuota intacta; reintento completa sin perder nada", async () => {
    const u = await makeUser()
    const r = await queue.add(u, files("f3"), {}, { idempotencyKey: newKey() } as never)
    // G4-1 FIX E2E:503 REAL del proveedor fluyendo por el camino auténtico —
    // mapAiError (cause preservado) → classifyAiError → RETRYABLE → reencolado.
    const g = await import("@/lib/groq")
    vi.mocked(g.analyzeSkinWithGroq).mockRejectedValueOnce(new Error("503 service unavailable upstream"))
    await claim()
    try {
      await waitFor(async () => {
        const j = await jobRow(r.jobId as string)
        return j.status === "PENDING" && Number(j.attempts) === 1
      }, 15000, "reencolado con attempts=1")
    } catch (e) {
      // diagnóstico en fallo: estado real del job y de la cola
      const j = await jobRow(r.jobId as string)
      const pend = await (H.current as AnyDb).analysisJob.findMany({ where: { status: { in: ["PENDING", "PROCESSING"] } }, select: { id: true, userId: true, status: true, attempts: true, photosHash: true } } as never)
      console.error("[F3-diag] miJob=", r.jobId, JSON.stringify({ status: j.status, attempts: j.attempts }), "pendientes=", JSON.stringify(pend))
      throw e
    }
    const mid = await jobRow(r.jobId as string)
    expect(mid.quotaRefundedAt).toBeNull() // el reencolado NO reembolsa (cuota conservada)
    await claim() // reintento con IA sintética OK
    await waitFor(async () => (await jobRow(r.jobId as string)).status === "COMPLETED", 20000, "COMPLETED intento2")
    const end = await jobRow(r.jobId as string)
    expect(end.attempts).toBe(1)
    expect(end.result).toBeTruthy() // resultado persistido: no se perdió
    expect(await (H.current as AnyDb).skinAnalysis.count({ where: { jobId: r.jobId } } as never)).toBe(1)
    expect((await userRow(u)).analysisUsed).toBe(1) // SIN doble cargo por el reintento
    await terminalize([r.jobId as string]) // higiene
  }, 50000)

  it("G4-1 E2E · límite de reintentos:503 continuo → exactamente MAX_ATTEMPTS intentos → FAILED + reembolso +0 materializaciones", async () => {
    const u = await makeUser()
    const r = await queue.add(u, files("f3b"), {}, { idempotencyKey: newKey() } as never)
    const g = await import("@/lib/groq")
    vi.mocked(g.analyzeSkinWithGroq).mockRejectedValue(new Error("503 service unavailable"))
    // intento1 → reencolado attempts=1
    await claim()
    await waitFor(async () => Number((await jobRow(r.jobId as string)).attempts) === 1, 15000, "attempts=1")
    // intento2 → reencolado attempts=2
    await claim()
    await waitFor(async () => Number((await jobRow(r.jobId as string)).attempts) === 2, 15000, "attempts=2")
    // intento3 → nextAttempts=3 ≥ MAX_ATTEMPTS → terminal FAILED + reembolso
    await claim()
    // estado terminal RESUELTO: FAILED + reembolso aplicado (evita la micro-carrera
    // entre el cambio de estado y el reembolso posterior)
    await waitFor(async () => {
      const j = await jobRow(r.jobId as string)
      return j.status === "FAILED" && j.quotaRefundedAt !== null
    }, 15000, "FAILED+reembolso al agotar intentos")
    const end = await jobRow(r.jobId as string)
    expect(end.attempts).toBe(3)
    expect(String(end.error)).toContain("tras 3 intentos")
    expect(end.quotaRefundedAt).not.toBeNull() // reembolso aplicado
    expect((await userRow(u)).analysisUsed).toBe(0) // cuota devuelta1→0
    expect(await (H.current as AnyDb).skinAnalysis.count({ where: { jobId: r.jobId } } as never)).toBe(0) // nunca materializado
    // exactamente MAX_ATTEMPTS llamadas a IA (mockeadas), sin bucle
    expect(vi.mocked(g.analyzeSkinWithGroq).mock.calls.length).toBe(3)
  }, 60000)

  it("terminal por lease con IA iniciada → UNCERTAIN + reembolso ÚNICO; segunda pasada sin efectos", async () => {
    const u = await makeUser()
    const jid = await makeJob(u, { status: "PROCESSING", leaseUntil: new Date(Date.now() - 60000), aiStartedAt: new Date() })
    await addChargeRow(u, jid)
    await recover()
    const j = await jobRow(jid)
    expect(j.status).toBe("FAILED")
    expect(String(j.error)).toContain("UNCERTAIN_DELIVERY")
    expect(j.quotaRefundedAt).not.toBeNull()
    expect(await (H.current as AnyDb).usageTracking.count({ where: { jobId: jid } } as never)).toBe(0)
    await recover() // segunda pasada
    expect(await (H.current as AnyDb).usageTracking.count({ where: { jobId: jid } } as never)).toBe(0)
    expect((await jobRow(jid)).quotaRefundedAt).toEqual(j.quotaRefundedAt) //1 solo efecto
  })
})

describe("GATE4-B · Flujo4 — resultado persistido sin IA", () => {
  it("interrupción antes de materializar → recuperación materializa SIN IA (1 fila, idempotente)", async () => {
    const u = await makeUser()
    const jid = await makeJob(u, {
      status: "PROCESSING", leaseUntil: new Date(Date.now() + 300000), aiStartedAt: new Date(),
      result: JSON.stringify({ skinType: "Mixta", observations: [{ zona: "Frente", detalle: "x", severidad: "Leve" }], recommendations: ["r"], texture: "Leve", pores: "Leve", shine: "Bajo", uniformity: "Uniforme", apparentSensitivity: "Bajo", apparentOil: "Bajo" }),
      body: JSON.stringify({ concerns: "acne" }),
    })
    const g = await import("@/lib/groq")
    const callsBefore = vi.mocked(g.analyzeSkinWithGroq).mock.calls.length
    const row = await jobRow(jid)
    await (queue as unknown as { runJob: (r: unknown) => Promise<void> }).runJob(row)
    expect(vi.mocked(g.analyzeSkinWithGroq).mock.calls.length).toBe(callsBefore) // CERO IA
    expect(await (H.current as AnyDb).skinAnalysis.count({ where: { jobId: jid } } as never)).toBe(1)
    expect((await jobRow(jid)).status).toBe("COMPLETED")
    // repetición → idempotente, sin segunda fila ni IA
    await (queue as unknown as { runJob: (r: unknown) => Promise<void> }).runJob({ ...row, analysisId: null })
    expect(await (H.current as AnyDb).skinAnalysis.count({ where: { jobId: jid } } as never)).toBe(1)
    expect(vi.mocked(g.analyzeSkinWithGroq).mock.calls.length).toBe(callsBefore)
  }, 40000)
})

describe("GATE4-B · Flujo5 — concurrencia completa", () => {
  it("5a misma clave concurrente →1 job1 cargo", async () => {
    const u = await makeUser()
    const key = newKey()
    const [a, b] = await Promise.all([
      queue.add(u, files("c1"), {}, { idempotencyKey: key } as never),
      queue.add(u, files("c1"), {}, { idempotencyKey: key } as never),
    ])
    expect(a.jobId).toBe(b.jobId)
    expect(await (H.current as AnyDb).analysisJob.count({ where: { userId: u } } as never)).toBe(1)
    expect((await userRow(u)).analysisUsed).toBe(1)
    await terminalize([a.jobId as string]) // higiene
  }, 30000)

  it("5b claim concurrente de2 jobs → cada uno exactamente1 vez", async () => {
    const u = await makeUser()
    const j1 = await makeJob(u)
    const j2 = await makeJob(u)
    const seen: string[] = []
    processSpy.mockImplementation((...a: never[]) => {
      seen.push(String((a[4] as { jobId?: string } | undefined)?.jobId))
      return origProcess(...(a as never[])) as never
    })
    await Promise.all([claim(), claim()])
    await waitFor(async () => (await (H.current as AnyDb).analysisJob.count({ where: { id: { in: [j1, j2] }, status: "COMPLETED" } } as never)) === 2, 20000, "ambos completados")
    expect(seen).toHaveLength(2)
    expect(new Set(seen)).toEqual(new Set([j1, j2]))
  }, 40000)

  it("5c reaper+sweeper concurrentes →1 reembolso por job,0 decrementos dobles", async () => {
    const u = await makeUser()
    const jExpired = await makeJob(u, { status: "PROCESSING", leaseUntil: new Date(Date.now() - 60000), aiStartedAt: new Date() })
    const jFailed = await makeJob(u, { status: "FAILED" })
    await addChargeRow(u, jExpired)
    await addChargeRow(u, jFailed)
    const q = queue as unknown as { recoverStale: () => Promise<void>; sweepRefunds: () => Promise<void> }
    await Promise.all([q.recoverStale(), q.sweepRefunds()])
    expect(await (H.current as AnyDb).usageTracking.count({ where: { jobId: { in: [jExpired, jFailed] } } } as never)).toBe(0)
    expect((await jobRow(jExpired)).quotaRefundedAt).not.toBeNull()
    expect((await jobRow(jFailed)).quotaRefundedAt).not.toBeNull()
    expect((await userRow(u)).analysisUsed).toBe(0) // sin decremento doble (cargo = fila)
  }, 30000)

  it("5d materialización concurrente →1 SkinAnalysis", async () => {
    const u = await makeUser()
    const jid = await makeJob(u, { status: "FAILED", result: JSON.stringify({ skinType: "Mixta", observations: [{ zona: "Frente", detalle: "x", severidad: "Leve" }], recommendations: ["r"], texture: "Leve", pores: "Leve", shine: "Bajo", uniformity: "Uniforme", apparentSensitivity: "Bajo", apparentOil: "Bajo" }), body: JSON.stringify({ concerns: "acne" }) })
    const row = (await (H.current as AnyDb).analysisJob.findUnique({ where: { id: jid } } as never)) as { id: string; userId: string; body: string | null; result: string }
    await Promise.allSettled([queue.materializeFromJob(row as never), queue.materializeFromJob(row as never)])
    expect(await (H.current as AnyDb).skinAnalysis.count({ where: { jobId: jid } } as never)).toBe(1)
  }, 30000)

  it("5e reembolso concurrente → un solo efecto físico", async () => {
    const u = await makeUser()
    const jid = await makeJob(u, { status: "FAILED" })
    await addChargeRow(u, jid)
    const { refundJobUsage } = await import("@/lib/usage")
    const rs = await Promise.all([refundJobUsage({ id: jid, userId: u }), refundJobUsage({ id: jid, userId: u })])
    expect(rs.every((r) => r.refunded)).toBe(true)
    expect(await (H.current as AnyDb).usageTracking.count({ where: { jobId: jid } } as never)).toBe(0)
    expect((await userRow(u)).analysisUsed).toBe(0) // sin decremento doble
  }, 30000)
})

describe("GATE4-B · Flujo6 — aislamiento (evidencia en la BASE, no en HTTP)", () => {
  it("usuarios/clientas/jobs independientes; acceso cruzado denegado en BD; caché por usuario y flujo", async () => {
    const A = await makeClientChain()
    const B = await makeClientChain()
    const jobA = await queue.add(A.userId, files("iso-a"), { clientId: A.clientId }, { idempotencyKey: newKey(), clientId: A.clientId } as never)
    const jobB = await queue.add(B.userId, files("iso-b"), { clientId: B.clientId }, { idempotencyKey: newKey(), clientId: B.clientId } as never)
    // posesión verificada con consultas a la BD
    const jobsA = (await (H.current as AnyDb).analysisJob.findMany({ where: { userId: A.userId } } as never)) as Array<{ id: string }>
    const jobsB = (await (H.current as AnyDb).analysisJob.findMany({ where: { userId: B.userId } } as never)) as Array<{ id: string }>
    expect(jobsA.map((j) => j.id)).toEqual([jobA.jobId as string])
    expect(jobsA.map((j) => j.id)).not.toContain(jobsB[0].id)
    expect(jobsB.map((j) => j.id)).toEqual([jobB.jobId as string])
    // propiedad: el mismo mecanismo que usa la API deniega el acceso cruzado
    expect(await queue.getStatus(jobA.jobId as string, B.userId)).toBeNull()
    expect(await queue.getStatus(jobA.jobId as string, A.userId)).not.toBeNull()
    // análisis de A → clienta de A jamás la de B
    await claim()
    await waitFor(async () => (await jobRow(jobA.jobId as string)).status === "COMPLETED", 20000, "job A completado")
    const anA = (await (H.current as AnyDb).skinAnalysis.findFirst({ where: { jobId: jobA.jobId as string } } as never)) as Record<string, unknown>
    expect(anA.userId).toBe(A.userId)
    expect(anA.clientId).toBe(A.clientId)
    expect(anA.clientId).not.toBe(B.clientId)
    // caché: claves distintas por usuario y por flujo
    const base = { photosBase64: ["Zm9vdG9z"], age: "25-30", concerns: "acne" }
    const kA = buildAnalysisCacheKey({ flow: "main", userId: A.userId, clientId: A.clientId, ...base }) as string
    const kB = buildAnalysisCacheKey({ flow: "main", userId: B.userId, clientId: A.clientId, ...base }) as string
    const kStream = buildAnalysisCacheKey({ flow: "stream", userId: A.userId, clientId: A.clientId, ...base }) as string
    expect(kA).not.toBe(kB) // aislamiento de usuario
    expect(kA).not.toBe(kStream) // aislamiento de flujo
    expect(await getCachedAnalysis(kA)).toBeNull() // sin entradas heredadas
    expect(await getCachedAnalysis(kB)).toBeNull()
  }, 50000)
})
