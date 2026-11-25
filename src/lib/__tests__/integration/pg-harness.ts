import { randomBytes } from "node:crypto"

/**
 * M3.5.21-PG-GATE3 — Harness de integración sobre PostgreSQL REAL (staging).
 *
 * Garantías:
 *  1. Valida que DATABASE_URL coincida EXACTAMENTE con staging antes de
 *     importar cualquier módulo que abra conexiones (aborta si no).
 *  2. Verifica la identidad del servidor por SQL (puerto/base/usuario) tras
 *     el primer contacto: nada puede ejecutarse contra otro destino.
 *  3. Identificadores únicos por ejecución (namespace `it_<run>_...`).
 *  4. Registro de fixtures por ejecución y limpieza SOLO de lo creado aquí.
 *  5. Barreras y esperas con timeout explícito para carreras reales.
 *  6. Conexiones extra (carreras/locks) siempre cerradas al finalizar.
 *  7. Los errores se registran sin secretos (la URL jamás se registra).
 *
 * Este módulo NO importa `@/lib/db` en tiempo de evaluación: la conexión se
 * realiza vía `getPrisma()` DESPUÉS de la validación.
 */

export const STAGING = {
  host: "127.0.0.1",
  port: 5433,
  db: "growth_engine_staging",
  user: "growth_engine_staging_user",
} as const

/**
 * M3.5.21-FINAL-CLOSE (Etapa E) — Base DESECHABLE para integración real de
 * ServiceKey. Mismo cluster/puerto que staging pero NOMBRE DE BASE distinto:
 * el harness la exige de forma exacta y PROHÍBE explícitamente staging
 * (regla: sin escrituras de ServiceKey en staging existente).
 * La creación de la base es una operación pendiente de autorización.
 */
export const SK_TEST = {
  host: "127.0.0.1",
  port: 5433,
  db: "growth_engine_sk_test",
  user: "growth_engine_staging_user",
} as const

/** Valida que la URL apunte EXACTAMENTE a `target` y a ningún destino prohibido. */
function assertTarget(target: { host: string; port: number; db: string; user: string }): string {
  const url = process.env.DATABASE_URL
  if (!url) {
    throw new Error("DATABASE_URL no está exportada. Abortando: sin .env, sin herencias, sin destinos implícitos.")
  }
  const exact = url.startsWith(`postgresql://${target.user}:`) && url.includes(`@${target.host}:${target.port}/${target.db}`)
  const forbidden = /supabase|:5432\b|the-serene|:443\b|onrender/.test(url)
  // Para SK_TEST además se prohíbe la base de staging (nunca escrituras de SK en staging)
  const stagingDb = target.db !== STAGING.db && /\/growth_engine_staging\b/.test(url)
  if (!exact || forbidden || stagingDb) {
    throw new Error(
      `DATABASE_URL no coincide inequívocamente con el destino esperado (${target.host}:${target.port}/${target.db}). Abortando.`
    )
  }
  return url
}

/** Validación estricta de la URL de staging. Devuelve la URL; lanza (aborta) si no coincide. */
export function assertStagingEnv(): string {
  return assertTarget(STAGING)
}

/** Validación estricta de la URL de la base desechable SK (Etapa E). Aborta si no coincide. */
export function assertSkTestEnv(): string {
  return assertTarget(SK_TEST)
}

/** Id único por proceso de test (los archivos corren en procesos distintos). */
export const RUN_ID = `it${Date.now().toString(36)}${randomBytes(3).toString("hex")}`

/** Id con namespace de esta ejecución. */
export function id(local: string): string {
  return `${local}_${RUN_ID}`
}

let seq = 0
/** Id único POR LLAMADA (fixtures: cada fila necesita su propia PK). */
export function idN(local: string): string {
  seq += 1
  return `${local}_${RUN_ID}_${seq}`
}

type AnyDb = {
  $queryRaw: (t: TemplateStringsArray, ...v: unknown[]) => Promise<unknown>
  [k: string]: unknown
}

let cached: AnyDb | null = null
let cachedTarget: { db: string; port: number } | null = null

/**
 * Conexión validada al destino indicado (por defecto staging). Aborta si la
 * identidad SQL no coincide o si ya hay una conexión cacheada hacia OTRO
 * destino (protección cruzada staging ↔ base desechable).
 */
export async function getPrisma(target: { host: string; port: number; db: string; user: string } = STAGING): Promise<AnyDb> {
  if (cached) {
    if (cachedTarget && (cachedTarget.db !== target.db || cachedTarget.port !== target.port)) {
      throw new Error("getPrisma: conexión cacheada hacia otro destino. Abortando (nunca mezclar destinos en un proceso).")
    }
    return cached
  }
  assertTarget(target)
  const mod = await import("@/lib/db")
  const db = mod.db as AnyDb
  const rows = (await db.$queryRaw`SELECT inet_server_port()::text AS port, current_database() AS db, current_user AS usr`) as Array<{
    port: string
    db: string
    usr: string
  }>
  const r = rows[0]
  if (!r || String(r.port) !== String(target.port) || r.db !== target.db || r.usr !== target.user) {
    throw new Error(`Identidad de servidor inesperada (port=${r?.port} db=${r?.db} user=${r?.usr}). Abortando.`)
  }
  cached = db
  cachedTarget = { db: target.db, port: target.port }
  return db
}

// ── Registro de fixtures (solo lo creado por ESTA ejecución) ──────────────

const tracked = {
  skinAnalysis: [] as string[],
  analysisJob: [] as string[],
  usageTracking: [] as string[],
  client: [] as string[],
  clinic: [] as string[],
  user: [] as string[],
  skinDiary: [] as string[],
  cacheKey: [] as string[],
  serviceKey: [] as string[], // M3.5.21-E: integración real de ServiceKey
}

export function track(kind: keyof typeof tracked, key: string): void {
  tracked[kind].push(key)
}

export function trackCacheKey(k: string): void {
  tracked.cacheKey.push(k)
}

/** Limpieza EXCLUSIVA de los registros creados por esta ejecución. Orden por FK. */
export async function cleanupTracked(db: AnyDb): Promise<void> {
  const q = async (model: string, where: unknown): Promise<void> => {
    const delegate = db[model] as { deleteMany: (a: { where: unknown }) => Promise<unknown> } | undefined
    if (!delegate) return
    try {
      await delegate.deleteMany({ where })
    } catch {
      // se reintenta en el siguiente punto del orden de limpieza
    }
  }
  if (tracked.skinAnalysis.length) await q("skinAnalysis", { id: { in: tracked.skinAnalysis } })
  if (tracked.skinAnalysis.length || tracked.analysisJob.length) {
    const jobIds = [...new Set([...tracked.analysisJob])]
    if (jobIds.length) await q("skinAnalysis", { jobId: { in: jobIds } })
  }
  if (tracked.skinDiary.length) await q("skinDiary", { userId: { in: tracked.user } })
  if (tracked.analysisJob.length) await q("analysisJob", { id: { in: tracked.analysisJob } })
  if (tracked.usageTracking.length) await q("usageTracking", { id: { in: tracked.usageTracking } })
  if (tracked.usageTracking.length || tracked.user.length) {
    if (tracked.user.length) await q("usageTracking", { userId: { in: tracked.user } })
  }
  if (tracked.serviceKey.length) await q("serviceKey", { id: { in: tracked.serviceKey } }) // antes de User (FK)
  if (tracked.client.length) await q("client", { id: { in: tracked.client } })
  if (tracked.clinic.length) await q("clinic", { id: { in: tracked.clinic } })
  if (tracked.user.length) await q("user", { id: { in: tracked.user } })
  if (tracked.cacheKey.length) await q("cache", { key: { in: tracked.cacheKey } })
  for (const k of Object.keys(tracked) as Array<keyof typeof tracked>) tracked[k] = []
}

// ── Conexiones extra (carreras y locks) ───────────────────────────────────

const extraClients: Array<{ close: () => Promise<void> }> = []

/** Segundo cliente Prisma independiente (pool propio) para carreras/locks. */
export async function newExtraClient(): Promise<AnyDb> {
  assertStagingEnv()
  const { PrismaClient } = await import("@/generated/prisma/client")
  const { PrismaPg } = await import("@prisma/adapter-pg")
  const { Pool } = await import("pg")
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 })
  const client = new PrismaClient({ adapter: new PrismaPg(pool) as never })
  extraClients.push({ close: async () => client.$disconnect() })
  return client as unknown as AnyDb
}

export async function closeExtraClients(): Promise<void> {
  for (const c of extraClients.splice(0)) {
    try {
      await c.close()
    } catch {
      /* ya cerrado */
    }
  }
}

// ── Sincronización y esperas ──────────────────────────────────────────────

/** Barrera de N participantes para reproducir carreras de forma determinista. */
export function createBarrier(parties: number): { wait: () => Promise<void>; release: () => void } {
  let count = 0
  let releaseFn: () => void = () => {}
  const barrier = new Promise<void>((resolve) => {
    releaseFn = resolve
  })
  return {
    wait: async () => {
      count += 1
      if (count >= parties) releaseFn()
      await barrier
    },
    release: () => releaseFn(),
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/** Espera activa con timeout explícito hasta que `cond()` sea verdadera. */
export async function waitFor(cond: () => Promise<boolean> | boolean, timeoutMs = 10000, label = "condición"): Promise<void> {
  const start = Date.now()
  for (;;) {
    if (await cond()) return
    if (Date.now() - start > timeoutMs) throw new Error(`Timeout (${timeoutMs}ms) esperando: ${label}`)
    await sleep(100)
  }
}

/** Error sin secretos (nunca registra la URL). */
export function safeErr(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  return msg.replace(/:[^@\s]*@/g, ":***@").slice(0, 300)
}
