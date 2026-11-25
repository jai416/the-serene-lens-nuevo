import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { assertStagingEnv, getPrisma, trackCacheKey, cleanupTracked, safeErr } from "./pg-harness"

/**
 * GATE3 · PG-C — Cache v4 sobre PostgreSQL REAL (staging5433).
 * Se ejercitan las funciones REALES de analysis-cache contra la tabla Cache.
 * Cada key creada se registra para limpieza exclusiva por la ejecución.
 */

type AnyDb = { $queryRaw: (t: TemplateStringsArray, ...v: unknown[]) => Promise<unknown>; [k: string]: never }
const H = { current: null as AnyDb | null }
type CacheApi = {
  buildAnalysisCacheKey: (i: Record<string, unknown>) => string | null
  getCachedAnalysis: (k: string) => Promise<Record<string, unknown> | null>
  setCachedAnalysis: (k: string, r: Record<string, unknown>) => Promise<void>
}
let cache: CacheApi

const VALID = {
  skinType: "Mixta",
  observations: [{ zona: "Frente", detalle: "ok", severidad: "Leve" }],
  recommendations: ["Protector"],
  routine: { morning: ["Lavar"], evening: ["Sérum"] },
  resumenGeneral: "ok",
  confidence: "Alta",
}
let keySeq = 0
function mainKey(over: Record<string, unknown> = {}): string {
  const { nonce, ...rest } = over as { nonce?: string } & Record<string, unknown>
  const n = nonce ?? `auto${++keySeq}` // unicidad por llamada (PK de Cache)
  const k = cache.buildAnalysisCacheKey({
    flow: "main",
    photosBase64: ["Zm90b3MtbWFpbg==", `nonce:${n}`],
    userId: "user-cache-test",
    clientId: "client-a",
    age: "25-30",
    concerns: "acne",
    climate: "tropical",
    routine: "completa",
    historyRows: [],
    ...rest,
  })
  if (!k) throw new Error("key nula")
  trackCacheKey(k)
  return k
}

async function insertRow(key: string, value: string, expiresAt: Date): Promise<void> {
  await (H.current as AnyDb).cache.create({ data: { key, value, expiresAt } } as never)
  trackCacheKey(key)
}

beforeAll(async () => {
  assertStagingEnv()
  H.current = await getPrisma()
  cache = (await import("@/lib/analysis-cache")) as unknown as CacheApi
})

afterAll(async () => {
  await cleanupTracked(H.current as AnyDb)
})

describe("PG-C · cache v4 sobre PostgreSQL real", () => {
  it("C15 — identidad del servidor dentro del contexto de ejecución", async () => {
    const rows = (await (H.current as AnyDb).$queryRaw`SELECT current_database() AS db, current_user AS usr, inet_server_port()::text AS port`) as Array<{ db: string; usr: string; port: string }>
    expect(rows[0]).toEqual({ db: "growth_engine_staging", usr: "growth_engine_staging_user", port: "5433" })
  })

  it("C1 — upsert de entrada válida: fila persistida con TTL ≈24h", async () => {
    const k = mainKey()
    const before = Date.now()
    await cache.setCachedAnalysis(k, VALID)
    const row = (await (H.current as AnyDb).cache.findUnique({ where: { key: k } } as never)) as { value: string; expiresAt: Date } | null
    expect(row).not.toBeNull()
    const ttl = row!.expiresAt.getTime() - before
    expect(ttl).toBeGreaterThan(23 * 60 * 60 * 1000)
    expect(ttl).toBeLessThanOrEqual(24 * 60 * 60 * 1000 + 5000)
    expect(JSON.parse(row!.value)).toMatchObject({ skinType: "Mixta" })
  })

  it("C2 — HIT de entrada válida y vigente (devuelve el objeto y conserva la fila)", async () => {
    const k = mainKey()
    await cache.setCachedAnalysis(k, VALID)
    const got = await cache.getCachedAnalysis(k)
    expect(got).toMatchObject({ skinType: "Mixta", confidence: "Alta" })
    expect(await (H.current as AnyDb).cache.findUnique({ where: { key: k } } as never)).not.toBeNull()
  })

  it("C3 — expiración: MISS y eliminación condicional de la fila", async () => {
    const k = mainKey()
    await insertRow(k, JSON.stringify(VALID), new Date(Date.now() - 1000))
    expect(await cache.getCachedAnalysis(k)).toBeNull()
    expect(await (H.current as AnyDb).cache.findUnique({ where: { key: k } } as never)).toBeNull() // purgada
  })

  it("C4 — JSON corrupto: MISS y purga segura", async () => {
    const k = mainKey()
    await insertRow(k, "{corrupto-{{", new Date(Date.now() + 60000))
    expect(await cache.getCachedAnalysis(k)).toBeNull()
    expect(await (H.current as AnyDb).cache.findUnique({ where: { key: k } } as never)).toBeNull()
  })

  it("C5 — estructura inválida: MISS y purga segura", async () => {
    const k = mainKey()
    await insertRow(k, JSON.stringify({ skinType: "Mixta" }), new Date(Date.now() + 60000)) // sin arrays obligatorios
    expect(await cache.getCachedAnalysis(k)).toBeNull()
    expect(await (H.current as AnyDb).cache.findUnique({ where: { key: k } } as never)).toBeNull()
  })

  it("C6 — CRÍTICO: lector de V1 corrupta vs escritor de V2 válida → V2 SOBREVIVE (estado real consultado)", async () => {
    const k = mainKey()
    await insertRow(k, "{V1-corrupta", new Date(Date.now() + 60000))
    // Proceso A lee+purga; Proceso B escribe V2 — concurrentes
    await Promise.all([
      cache.getCachedAnalysis(k),
      cache.setCachedAnalysis(k, { ...VALID, skinType: "Seca" }),
    ])
    const row = (await (H.current as AnyDb).cache.findUnique({ where: { key: k } } as never)) as { value: string } | null
    // OBLIGATORIO: la versión válida V2 permanece almacenada tras el intento de purgar V1
    expect(row).not.toBeNull()
    expect(JSON.parse(row!.value)).toMatchObject({ skinType: "Seca" })
    // y la siguiente lectura es un HIT de V2
    expect(await cache.getCachedAnalysis(k)).toMatchObject({ skinType: "Seca" })
  })

  it("C7 — dos procesos purgando el mismo corrupto simultáneamente: sin corrupción", async () => {
    const k = mainKey()
    await insertRow(k, "{doble-purga", new Date(Date.now() + 60000))
    const [a, b] = await Promise.all([cache.getCachedAnalysis(k), cache.getCachedAnalysis(k)])
    expect(a).toBeNull()
    expect(b).toBeNull()
    expect(await (H.current as AnyDb).cache.findUnique({ where: { key: k } } as never)).toBeNull() // fila limpia, sin error
  })

  it("C8 — upserts concurrentes de la misma key: estado final único y válido", async () => {
    const k = mainKey()
    await Promise.all([
      cache.setCachedAnalysis(k, { ...VALID, skinType: "Grasa" }),
      cache.setCachedAnalysis(k, { ...VALID, skinType: "Seca" }),
    ])
    const rows = (await (H.current as AnyDb).cache.findMany({ where: { key: k } } as never)) as Array<{ value: string }>
    expect(rows).toHaveLength(1) // unicidad de la PK
    const parsed = JSON.parse(rows[0].value)
    expect(["Grasa", "Seca"]).toContain(parsed.skinType)
    expect(Array.isArray(parsed.observations)).toBe(true)
  })

  it("C9 — Main y Stream NO comparten entradas incompatibles", async () => {
    const photos = ["Zm90b3Mtc2hhcmVk"]
    const mainK = cache.buildAnalysisCacheKey({ flow: "main", photosBase64: photos, userId: "u-flujo", concerns: "acne", age: "25-30" })
    const streamK = cache.buildAnalysisCacheKey({ flow: "stream", photosBase64: photos, userId: "u-flujo" })
    expect(mainK).not.toBeNull()
    expect(streamK).not.toBeNull()
    expect(mainK).not.toBe(streamK)
    trackCacheKey(mainK as string); trackCacheKey(streamK as string)
    await cache.setCachedAnalysis(streamK as string, { ...VALID, skinType: "SoloStream" })
    // la key de Main NO puede leer la entrada de Stream
    expect(await cache.getCachedAnalysis(mainK as string)).toBeNull()
    expect(await cache.getCachedAnalysis(streamK as string)).toMatchObject({ skinType: "SoloStream" })
    expect(await (H.current as AnyDb).cache.count({ where: { key: { in: [mainK as string, streamK as string] } } } as never)).toBe(1)
  })

  it("C10 — usuarios diferentes no comparten caché", async () => {
    const kA = mainKey({ userId: "usuario-A", nonce: "usershared" })
    const kB = mainKey({ userId: "usuario-B", nonce: "usershared" })
    expect(kA).not.toBe(kB)
    await cache.setCachedAnalysis(kA, { ...VALID, skinType: "DeUsuarioA" })
    expect(await cache.getCachedAnalysis(kB)).toBeNull() // B no ve nada de A
    expect(await cache.getCachedAnalysis(kA)).toMatchObject({ skinType: "DeUsuarioA" })
  })

  it("C11 — clientas diferentes no comparten caché", async () => {
    const kA = mainKey({ clientId: "clienta-1", nonce: "clientshared" })
    const kB = mainKey({ clientId: "clienta-2", nonce: "clientshared" })
    expect(kA).not.toBe(kB)
    await cache.setCachedAnalysis(kA, { ...VALID, skinType: "DeClienta1" })
    expect(await cache.getCachedAnalysis(kB)).toBeNull()
  })

  it("C12 — un HIT NO renueva el TTL (el contrato no contempla renovación)", async () => {
    const k = mainKey()
    const expiry = new Date(Date.now() + 2 * 60 * 60 * 1000)
    await insertRow(k, JSON.stringify(VALID), expiry)
    const got = await cache.getCachedAnalysis(k)
    expect(got).not.toBeNull() // HIT
    const row = (await (H.current as AnyDb).cache.findUnique({ where: { key: k } } as never)) as { expiresAt: Date }
    expect(row.expiresAt.getTime()).toBe(expiry.getTime()) // sin cambios
  })

  it("C13 — error controlado ante input inválido (y sin tocar filas): jamás lanza", async () => {
    const k = mainKey()
    await insertRow(k, JSON.stringify(VALID), new Date(Date.now() + 60000))
    let threw = false
    let result: unknown
    try {
      result = await cache.getCachedAnalysis("clave\u0000ilegal") // NUL → error de PG, atrapado
    } catch (e) {
      threw = true
      console.error("error no controlado:", safeErr(e))
    }
    expect(threw).toBe(false)
    expect(result).toBeNull()
    // la fila legítima sigue intacta
    expect(await (H.current as AnyDb).cache.findUnique({ where: { key: k } } as never)).not.toBeNull()
    // NOTA (limitación documentada): la variante de "conexión caída" no se
    // simula aquí — requeriría detener el clúster; se deja como pendiente.
  })

  it("C14 — expirada Y corrupta a la vez: purga condicional segura", async () => {
    const k = mainKey()
    await insertRow(k, "{corrupta-y-vencida", new Date(Date.now() - 5000))
    expect(await cache.getCachedAnalysis(k)).toBeNull()
    expect(await (H.current as AnyDb).cache.findUnique({ where: { key: k } } as never)).toBeNull()
  })
})
