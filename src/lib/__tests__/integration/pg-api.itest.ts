import { describe, it, expect, vi, beforeAll, afterAll } from "vitest"
import { NextRequest } from "next/server"
import { assertStagingEnv, getPrisma, idN, track, cleanupTracked } from "./pg-harness"

/**
 * GATE4-C · Contratos de API en staging con el código REAL de las rutas
 * (sesión/CSRF/rate-limit simulados; cola, BD y ownership REALES).
 * Sin llamadas externas: el path de la ruta nunca invoca IA para crear jobs.
 */

// vi.hoisted a nivel superior (no puede invocarse dentro de vi.mock)
const sessionHolder = vi.hoisted(() => ({ user: null as { id: string } | null }))

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(async () => (sessionHolder.user ? { user: sessionHolder.user } : null)),
  __setSessionUser: (u: { id: string } | null) => { sessionHolder.user = u },
}))
vi.mock("@/lib/csrf-middleware", () => ({ validateCsrf: vi.fn(() => true) }))
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 5 })),
  clearRateLimit: vi.fn(async () => {}),
}))
vi.mock("@/lib/groq", () => ({ analyzeSkinWithGroq: vi.fn(async () => { throw new Error("IA REAL PROHIBIDA en API") }) }))
vi.mock("@/lib/weather", () => ({ getWeather: vi.fn(async () => null), buildClimateContext: () => "Clima" }))
vi.mock("@/lib/services/badge.service", () => ({ BadgeService: { checkAfterAnalysis: vi.fn(async () => {}) } }))
vi.mock("@/lib/services/group.service", () => ({ checkAndCompleteReferral: vi.fn(async () => {}) }))

import * as nextAuth from "next-auth"
import { POST as analyzePost } from "@/app/api/analyze/route"
import { GET as statusGet } from "@/app/api/analyze/queue-status/route"
import { GET as activeGet } from "@/app/api/analyze/active/route"

type AnyDb = { $queryRaw: (t: TemplateStringsArray, ...v: unknown[]) => Promise<unknown>; [k: string]: never }
const H = { current: null as AnyDb | null }
const setSession = (nextAuth as unknown as { __setSessionUser: (u: { id: string } | null) => void }).__setSessionUser

const newKey = () => `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`

async function makeUser(): Promise<string> {
  const uid = idN("au")
  await (H.current as AnyDb).user.create({ data: { id: uid, email: `${uid}@it.local` } } as never)
  track("user", uid)
  return uid
}

function analyzeRequest(files: File[], key?: string, extra: Record<string, string> = {}): Request {
  const fd = new FormData()
  for (const f of files) fd.append("photos", f)
  fd.append("concerns", "acne")
  fd.append("age", "25-30")
  for (const [k, v] of Object.entries(extra)) fd.append(k, v)
  const headers: Record<string, string> = {}
  if (key) headers["idempotency-key"] = key
  return new Request("http://localhost/api/analyze", { method: "POST", body: fd, headers }) as never
}

beforeAll(async () => {
  assertStagingEnv()
  H.current = await getPrisma()
})

afterAll(async () => {
  setSession(null)
  await cleanupTracked(H.current as AnyDb)
})

describe("GATE4-C · contratos de API reales sobre staging", () => {
  it("API1 · POST válido →202 con jobId + job persistido + cargo único", async () => {
    const u = await makeUser()
    setSession({ id: u })
    const res = await analyzePost(analyzeRequest([new File(["api1"], "p.jpg", { type: "image/jpeg" })], newKey()) as never)
    expect(res.status).toBe(202)
    const body = (await res.json()) as { jobId: string; status: string; deduped?: boolean }
    expect(body.status).toBe("PENDING")
    expect(body.jobId).toBeTruthy()
    const job = (await (H.current as AnyDb).analysisJob.findUnique({ where: { id: body.jobId } } as never)) as Record<string, unknown> | null
    expect(job?.userId).toBe(u)
    expect((await (H.current as AnyDb).user.findUnique({ where: { id: u } } as never)) as Record<string, number>).toMatchObject({ analysisUsed: 1 })
  }, 30000)

  it("API2 · misma clave + mismo payload →202 con el MISMO jobId y sin segundo cargo", async () => {
    const u = await makeUser()
    setSession({ id: u })
    const key = newKey()
    const r1 = await analyzePost(analyzeRequest([new File(["api2"], "p.jpg", { type: "image/jpeg" })], key) as never)
    const b1 = (await r1.json()) as { jobId: string }
    const r2 = await analyzePost(analyzeRequest([new File(["api2"], "p.jpg", { type: "image/jpeg" })], key) as never)
    expect(r2.status).toBe(202)
    const b2 = (await r2.json()) as { jobId: string }
    expect(b2.jobId).toBe(b1.jobId) // contrato idempotente
    expect(await (H.current as AnyDb).analysisJob.count({ where: { userId: u } } as never)).toBe(1)
    expect(((await (H.current as AnyDb).user.findUnique({ where: { id: u } } as never)) as Record<string, number>).analysisUsed).toBe(1)
  }, 30000)

  it("API3 · misma clave + fotos distintas →409 (CONFLICT) sin crear nada", async () => {
    const u = await makeUser()
    setSession({ id: u })
    const key = newKey()
    await analyzePost(analyzeRequest([new File(["api3-a"], "p.jpg", { type: "image/jpeg" })], key) as never)
    const before = await (H.current as AnyDb).analysisJob.count({ where: { userId: u } } as never)
    const res = await analyzePost(analyzeRequest([new File(["api3-b"], "p.jpg", { type: "image/jpeg" })], key) as never)
    expect(res.status).toBe(409)
    const body = (await res.json()) as { data?: { message?: string }; message?: string }
    const msg = body?.data?.message ?? body?.message ?? JSON.stringify(body)
    expect(msg).toContain("fotos distintas")
    expect(await (H.current as AnyDb).analysisJob.count({ where: { userId: u } } as never)).toBe(before) // sin job nuevo
  }, 30000)

  it("API4 · queue-status: dueño →200; ajeno e inexistente → MISMO404 (byte a byte)", async () => {
    const owner = await makeUser()
    const other = await makeUser()
    setSession({ id: owner })
    const r1 = await analyzePost(analyzeRequest([new File(["api4"], "p.jpg", { type: "image/jpeg" })], newKey()) as never)
    const { jobId } = (await r1.json()) as { jobId: string }
    setSession({ id: owner })
    const ok = await statusGet(new NextRequest(`http://localhost/api/analyze/queue-status?jobId=${jobId}`) as never)
    expect(ok.status).toBe(200)
    // ajeno
    setSession({ id: other })
    const foreign = await statusGet(new NextRequest(`http://localhost/api/analyze/queue-status?jobId=${jobId}`) as never)
    const foreignBody = Buffer.from(await foreign.text())
    // inexistente
    const missing = await statusGet(new NextRequest("http://localhost/api/analyze/queue-status?jobId=no-existe-xyz") as never)
    const missingBody = Buffer.from(await missing.text())
    expect(foreign.status).toBe(404)
    expect(missing.status).toBe(404)
    expect(foreignBody.equals(missingBody)).toBe(true) // mismo404 exacto: sin enumeración
  }, 30000)

  it("API5 · active: dueño →200 con su job; otro usuario →404 (sin filtrar)", async () => {
    const owner = await makeUser()
    const other = await makeUser()
    setSession({ id: owner })
    const r1 = await analyzePost(analyzeRequest([new File(["api5"], "p.jpg", { type: "image/jpeg" })], newKey()) as never)
    expect(r1.status).toBe(202)
    const ok = await activeGet(new NextRequest("http://localhost/api/analyze/active") as never)
    expect(ok.status).toBe(200)
    setSession({ id: other })
    const denied = await activeGet(new NextRequest("http://localhost/api/analyze/active") as never)
    expect(denied.status).toBe(404) // no ve el trabajo ajeno
  }, 30000)

  it("API6 · Idempotency-Key malformada →400 sin tocar la BD", async () => {
    const u = await makeUser()
    setSession({ id: u })
    const res = await analyzePost(analyzeRequest([new File(["api6"], "p.jpg", { type: "image/jpeg" })], "corta") as never)
    expect(res.status).toBe(400)
    expect(await (H.current as AnyDb).analysisJob.count({ where: { userId: u } } as never)).toBe(0)
  }, 30000)

  it("API7 · límite diario →429 cuando ya hay3 análisis hoy", async () => {
    const u = await makeUser()
    for (let i = 0; i < 3; i++) {
      const anId = idN("aan")
      await (H.current as AnyDb).skinAnalysis.create({ data: { id: anId, userId: u, observations: "[]", recommendations: "[]" } } as never)
      track("skinAnalysis", anId)
    }
    setSession({ id: u })
    const res = await analyzePost(analyzeRequest([new File(["api7"], "p.jpg", { type: "image/jpeg" })], newKey()) as never)
    expect(res.status).toBe(429)
    expect(await (H.current as AnyDb).analysisJob.count({ where: { userId: u } } as never)).toBe(0) // sin bypass por cola
  }, 30000)

  it("API8 · errores internos NUNCA se filtran (safeJobError) en queue-status", async () => {
    const u = await makeUser()
    setSession({ id: u })
    const jid = idN("afail")
    await (H.current as AnyDb).analysisJob.create({
      data: { id: jid, userId: u, status: "FAILED", error: "Groq: Invalid API key gsk_SECRETO-FALSO", photos: "[]", photosHash: `ah_${jid}`, body: "{}" },
    } as never)
    track("analysisJob", jid)
    const res = await statusGet(new NextRequest(`http://localhost/api/analyze/queue-status?jobId=${jid}`) as never)
    expect(res.status).toBe(200)
    const text = JSON.stringify(await res.json())
    expect(text).not.toContain("gsk_SECRETO-FALSO")
    expect(text).not.toContain("Groq")
    expect(text).toContain("intenta") // mensaje seguro genérico
  }, 30000)

  it("API9 · clientId de OTRA esteticista →400 (ownership real en la ruta)", async () => {
    const a = await makeUser()
    const b = await makeUser()
    // cadena clienta de B
    const clinicId = idN("aclinic")
    await (H.current as AnyDb).clinic.create({
      data: { id: clinicId, name: "Clínica B", slug: `ap-${clinicId}`, referralCode: `ar-${clinicId}`, ownerId: b },
    } as never)
    track("clinic", clinicId)
    const clientId = idN("aclient")
    await (H.current as AnyDb).client.create({ data: { id: clientId, estheticianId: b, clinicId, name: "Clienta B" } } as never)
    track("client", clientId)
    setSession({ id: a }) // A intenta usar la clienta de B
    const res = await analyzePost(analyzeRequest([new File(["api9"], "p.jpg", { type: "image/jpeg" })], newKey(), { clientId }) as never)
    expect(res.status).toBe(400)
    expect(await (H.current as AnyDb).analysisJob.count({ where: { userId: a } } as never)).toBe(0)
  }, 30000)
})
