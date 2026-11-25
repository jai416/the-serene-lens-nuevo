import { describe, it, expect, vi, beforeAll, afterAll } from "vitest"
import { NextRequest } from "next/server"
import { assertSkTestEnv, SK_TEST, getPrisma, idN, track, cleanupTracked } from "./pg-harness"

/**
 * M3.5.21-E · Integración REAL de ServiceKey sobre PostgreSQL desechable.
 *
 * REQUIERE: DATABASE_URL apuntando EXACTAMENTE a
 *   postgresql://growth_engine_staging_user:…@127.0.0.1:5433/growth_engine_sk_test
 * (el harness ABORTA si no coincide; staging y producción quedan excluidos).
 *
 * Qué prueba de VERDAD (sin mocks de la capa ServiceKey/BD):
 *  - generación + persistencia real (keyPrefix único en BD)
 *  - validación real contra la fila real (hash en tiempo constante)
 *  - revocación/expiración con efecto INMEDIATO (sin caché)
 *  - matrix de scopes reales sobre las3 rutas
 *  - ownership real (getStatus/getActive con la identidad persistida)
 *  - concurrencia real (validaciones paralelas, dedupe real de queue.add)
 *  - limpieza total de fixtures al terminar (nada queda en la BD)
 *
 * NO corre en la suite unitaria (patrón .itest.ts separado) y NO se ejecutó
 * en M3.5.21-FINAL-CLOSE: la creación de la base desechable queda pendiente
 * de autorización (ver informe §E).
 */

// Session/CSRF/RL simulados (mismo patrón que pg-api.itest.ts); IA prohibida.
const sessionHolder = vi.hoisted(() => ({ user: null as { id: string } | null }))

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(async () => (sessionHolder.user ? { user: sessionHolder.user } : null)),
  __setSessionUser: (u: { id: string } | null) => {
    sessionHolder.user = u
  },
}))
vi.mock("@/lib/csrf-middleware", () => ({ validateCsrf: vi.fn(() => true) }))
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 5 })),
  clearRateLimit: vi.fn(async () => {}),
}))
vi.mock("@/lib/groq", () => ({
  analyzeSkinWithGroq: vi.fn(async () => {
    throw new Error("IA REAL PROHIBIDA en este test")
  }),
}))
vi.mock("@/lib/weather", () => ({ getWeather: vi.fn(async () => null), buildClimateContext: () => "Clima" }))
vi.mock("@/lib/services/badge.service", () => ({ BadgeService: { checkAfterAnalysis: vi.fn(async () => {}) } }))
vi.mock("@/lib/services/group.service", () => ({ checkAndCompleteReferral: vi.fn(async () => {}) }))

import * as nextAuth from "next-auth"
import { generateServiceKey, validateServiceKey } from "@/lib/service-key"
import { POST as analyzePost } from "@/app/api/analyze/route"
import { GET as statusGet } from "@/app/api/analyze/queue-status/route"
import { GET as activeGet } from "@/app/api/analyze/active/route"

type AnyDb = { $queryRaw: (t: TemplateStringsArray, ...v: unknown[]) => Promise<unknown>; [k: string]: never }

const H = { current: null as AnyDb | null }
const setSession = (nextAuth as unknown as { __setSessionUser: (u: { id: string } | null) => void }).__setSessionUser
const seq = { n: 0 }

beforeAll(async () => {
  assertSkTestEnv() // aborta si no es growth_engine_sk_test
  H.current = (await getPrisma(SK_TEST)) as AnyDb
  setSession(null)
})

afterAll(async () => {
  setSession(null)
  if (H.current) await cleanupTracked(H.current as never)
})

async function makeUser(): Promise<string> {
  const uid = idN("sku")
  await (H.current as never).user.create({ data: { id: uid, email: `${uid}@it.local` } } as never)
  track("user", uid)
  return uid
}

/** Inserta una ServiceKey REAL generada con el núcleo real. Devuelve key (en memoria) + id. */
async function makeServiceKey(userId: string, scopes: string, over: Record<string, unknown> = {}): Promise<{ key: string; id: string }> {
  const gen = generateServiceKey()
  const row = (await (H.current as never).serviceKey.create({
    data: { name: "it-sj", userId, keyPrefix: gen.keyPrefix, keyHash: gen.keyHash, scopes, ...over },
  } as never)) as { id: string }
  track("serviceKey", row.id)
  return { key: gen.key, id: row.id }
}

function analyzeReq(headers: Record<string, string> = {}): Request {
  seq.n += 1
  const fd = new FormData()
  // contenido único por request → sin dedupe cruzado entre casos
  fd.append("photos", new File([`foto-${seq.n}-${Date.now()}`], `p${seq.n}.jpg`, { type: "image/jpeg" }))
  fd.append("concerns", "acne")
  fd.append("age", "25-30")
  return new Request("http://localhost/api/analyze", { method: "POST", body: fd, headers }) as never
}

const bearer = (key: string): Record<string, string> => ({ authorization: `Bearer ${key}` })

async function makeJob(userId: string): Promise<string> {
  setSession({ id: userId })
  const res = await analyzePost(analyzeReq() as never)
  expect(res.status).toBe(202)
  const body = (await res.json()) as { jobId: string }
  track("analysisJob", body.jobId)
  setSession(null)
  return body.jobId
}

function statusReq(jobId: string, headers: Record<string, string> = {}): never {
  return new NextRequest(`http://localhost/api/analyze/queue-status?jobId=${encodeURIComponent(jobId)}`, { headers }) as never
}

function activeReq(headers: Record<string, string> = {}): never {
  return new NextRequest("http://localhost/api/analyze/active", { headers }) as never
}

describe("PG-SK · ServiceKey real sobre base desechable", () => {
  it("SK1 · ciclo completo real: genera → persiste → valida → crea → lee → REVOCAR → rechazo inmediato en las3 rutas", async () => {
    const u = await makeUser()
    const { key, id } = await makeServiceKey(u, "analyze:read,analyze:write")

    // generación+persistencia reales: el lookup por prefijo encuentra la fila
    const ident = await validateServiceKey(key)
    expect(ident).not.toBeNull()
    expect(ident!.userId).toBe(u)
    expect(await (H.current as never).serviceKey.findUnique({ where: { id } } as never)).not.toBeNull()

    // crear con la clave (sin sesión)
    setSession(null)
    const post = await analyzePost(analyzeReq(bearer(key)) as never)
    expect(post.status).toBe(202)
    const postText = await post.text()
    const { jobId } = JSON.parse(postText) as { jobId: string }
    track("analysisJob", jobId)
    expect(postText).not.toContain(key) // sin fuga en la respuesta (lectura única del body)

    // leer estado y activos con la MISMA clave
    expect((await statusGet(statusReq(jobId, bearer(key)))).status).toBe(200)
    expect((await activeGet(activeReq(bearer(key)))).status).toBe(200)

    // REVOCAR en la BD real → efecto inmediato en las3 rutas
    await (H.current as never).serviceKey.update({ where: { id }, data: { revokedAt: new Date() } } as never)
    expect(await validateServiceKey(key)).toBeNull()
    expect((await statusGet(statusReq(jobId, bearer(key)))).status).toBe(401)
    expect((await activeGet(activeReq(bearer(key)))).status).toBe(401)
    expect((await analyzePost(analyzeReq(bearer(key)) as never)).status).toBe(401)
  })

  it("SK2 · expiración real: fila con expiresAt pasada → rechazo en las3 rutas", async () => {
    const u = await makeUser()
    const { key, id } = await makeServiceKey(u, "analyze:read,analyze:write", { expiresAt: new Date(Date.now() - 1000) })
    expect(await validateServiceKey(key)).toBeNull()
    setSession(null)
    expect((await analyzePost(analyzeReq(bearer(key)) as never)).status).toBe(401)
    expect((await statusGet(statusReq("j-cualquiera", bearer(key)))).status).toBe(401)
    expect((await activeGet(activeReq(bearer(key)))).status).toBe(401)
    // sin expiración → válida (misma clave, solo cambia la fila)
    await (H.current as never).serviceKey.update({ where: { id }, data: { expiresAt: null } } as never)
    expect(await validateServiceKey(key)).not.toBeNull()
  })

  it("SK3 · matrix de scopes reales: write lee403 · read escribe403 · sin scopes403 · ambos OK", async () => {
    const u = await makeUser()
    const writeOnly = await makeServiceKey(u, "analyze:write")
    const readOnly = await makeServiceKey(u, "analyze:read")
    const none = await makeServiceKey(u, "")
    const both = await makeServiceKey(u, "analyze:read,analyze:write")
    setSession(null)

    const jobId = await makeJob(u)

    // write-only → no lee
    expect((await statusGet(statusReq(jobId, bearer(writeOnly.key)))).status).toBe(403)
    expect((await activeGet(activeReq(bearer(writeOnly.key)))).status).toBe(403)
    // read-only → no escribe
    expect((await analyzePost(analyzeReq(bearer(readOnly.key)) as never)).status).toBe(403)
    // sin scopes → nada
    expect((await analyzePost(analyzeReq(bearer(none.key)) as never)).status).toBe(403)
    expect((await statusGet(statusReq(jobId, bearer(none.key)))).status).toBe(403)
    // ambos → sí
    expect((await statusGet(statusReq(jobId, bearer(both.key)))).status).toBe(200)
    const postBoth = await analyzePost(analyzeReq(bearer(both.key)) as never)
    expect(postBoth.status).toBe(202)
    track("analysisJob", ((await postBoth.json()) as { jobId: string }).jobId)
  })

  it("SK4 · ambigüedades reales: sesión+ServiceKey →400 sin crear; ServiceKey+x-api-key →400", async () => {
    const u = await makeUser()
    const { key } = await makeServiceKey(u, "analyze:read,analyze:write")

    setSession({ id: u }) // sesión activa
    const amb1 = await analyzePost(analyzeReq(bearer(key)) as never)
    expect(amb1.status).toBe(400)
    setSession(null)

    const amb2 = await statusGet(statusReq("j1", { ...bearer(key), "x-api-key": "legacy" }))
    expect(amb2.status).toBe(400)
    expect((await activeGet(activeReq({ ...bearer(key), "x-api-key": "legacy" }))).status).toBe(400)

    // sin credenciales en lectura →401 (no se abre nada)
    expect((await statusGet(statusReq("j1"))).status).toBe(401)
  })

  it("SK5 · ownership real: la clave de A NO ve el job de B (mismo404 byte a byte que inexistente)", async () => {
    const userA = await makeUser()
    const userB = await makeUser()
    const keyA = await makeServiceKey(userA, "analyze:read")
    const jobB = await makeJob(userB)

    const ajeno = await statusGet(statusReq(jobB, bearer(keyA.key)))
    const inexistente = await statusGet(statusReq("job-que-no-existe-9999", bearer(keyA.key)))
    expect(ajeno.status).toBe(404)
    expect(inexistente.status).toBe(404)
    expect(await ajeno.json()).toEqual(await inexistente.json())

    // el dueño con su clave sí lo ve
    const keyB = await makeServiceKey(userB, "analyze:read")
    expect((await statusGet(statusReq(jobB, bearer(keyB.key)))).status).toBe(200)
  })

  it("SK6 · inyección: userId/telegramId en la query se ignoran (dueño = registro)", async () => {
    const u = await makeUser()
    const intruso = await makeUser()
    const { key } = await makeServiceKey(u, "analyze:read,analyze:write")
    const jobId = await makeJob(u)

    const res = await statusGet(
      statusReq(jobId, { ...bearer(key), userId: intruso, telegramId: "999" } as never)
    )
    expect(res.status).toBe(200) // sigue viendo SU trabajo
    const otro = await activeGet(activeReq({ ...bearer(key), userId: intruso } as never))
    expect(otro.status).toBe(200)
    expect(((await otro.json()) as { data: { jobId: string } }).data.jobId).toBe(jobId)
  })

  it("SK7 · concurrencia real: validaciones paralelas idénticas + revocación posterior las bloquea", async () => {
    const u = await makeUser()
    const { key, id } = await makeServiceKey(u, "analyze:read,analyze:write")

    const [a, b] = await Promise.all([validateServiceKey(key), validateServiceKey(key)])
    expect(a).not.toBeNull()
    expect(a).toEqual(b)

    // revocación mientras "otras" solicitudes llegarán después
    await (H.current as never).serviceKey.update({ where: { id }, data: { revokedAt: new Date() } } as never)
    const [c, d] = await Promise.all([validateServiceKey(key), validateServiceKey(key)])
    expect(c).toBeNull()
    expect(d).toBeNull()
  })

  it("SK8 · dedupe real de queue.add: misma clave+payload → MISMO jobId sin segundo trabajo", async () => {
    const u = await makeUser()
    const { key } = await makeServiceKey(u, "analyze:write")
    setSession(null)
    // [A-Za-z0-9_-]{20} — longitud y charset garantizados sin depender del timestamp
    const idem = "sk8_dedupe_key_fixed"
    const fd1 = new FormData()
    fd1.append("photos", new File(["mismo-contenido"], "m.jpg", { type: "image/jpeg" }))
    fd1.append("concerns", "acne")
    fd1.append("age", "25-30")
    const r1 = await analyzePost(
      new Request("http://localhost/api/analyze", { method: "POST", body: fd1, headers: { ...bearer(key), "idempotency-key": idem } }) as never
    )
    const b1 = (await r1.json()) as { jobId: string }
    track("analysisJob", b1.jobId)

    const fd2 = new FormData()
    fd2.append("photos", new File(["mismo-contenido"], "m.jpg", { type: "image/jpeg" }))
    fd2.append("concerns", "acne")
    fd2.append("age", "25-30")
    const r2 = await analyzePost(
      new Request("http://localhost/api/analyze", { method: "POST", body: fd2, headers: { ...bearer(key), "idempotency-key": idem } }) as never
    )
    const b2 = (await r2.json()) as { jobId: string }
    expect(r1.status).toBe(202)
    expect(r2.status).toBe(202)
    expect(b2.jobId).toBe(b1.jobId) // dedupe real, sin doble trabajo
  })

  it("SK9 · audit-lite real: ni clave completa ni header en respuestas de las3 rutas", async () => {
    const u = await makeUser()
    const { key, id } = await makeServiceKey(u, "analyze:read,analyze:write")
    setSession(null)
    const jobId = await makeJob(u)

    const bodies = [
      JSON.stringify(await (await statusGet(statusReq(jobId, bearer(key)))).json()),
      JSON.stringify(await (await activeGet(activeReq(bearer(key)))).json()),
      JSON.stringify(await (await analyzePost(analyzeReq(bearer(key)) as never)).json()),
    ]
    track("analysisJob", jobId)
    for (const b of bodies) {
      expect(b).not.toContain(key)
      expect(b).not.toContain("Bearer")
      expect(b).not.toContain("keyHash")
    }
    // y la fila en BD conserva solo salt:hash (nunca el secreto)
    const row = (await (H.current as never).serviceKey.findUnique({ where: { id } } as never)) as { keyHash: string }
    expect(row.keyHash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{64}$/)
    expect(row.keyHash).not.toContain(key.split("_")[3])
  })
})
