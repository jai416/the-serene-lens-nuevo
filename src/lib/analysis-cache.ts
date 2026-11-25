import { db } from "@/lib/db"
import { createHash } from "crypto"
import { logger } from "@/lib/logger"

/**
 * M3.5.21-N3-FIX — Cache Integrity v4 (corrección de los hallazgos N3-1..N3-6).
 *
 * Un HIT debe ser JUSTIFICABLE: si la equivalencia de todos los inputs que
 * alteran el resultado no puede demostrarse, la respuesta es MISS.
 *
 * REGLAS DE CANONICALIZACIÓN de la key (documentadas):
 *  1. Namespace `skin_cache:v4:` + sha256 de las partes unidas por el
 *     delimitador NUL (escrito en código como "\\u0000"). Los valores se
 *     limpian de caracteres de control en `norm()` → inyectar el
 *     delimitador desde un campo de usuario no puede falsear la key.
 *  2. Fotos: `photosFingerprint` — sha256 individual de CADA foto (bytes
 *     tal cual los recibe el servidor, post-compresión del cliente, sin
 *     re-codificar) serializado como JSON determinista de la lista de
 *     hashes → orden y CANTIDAD explícitos, sin delimitadores ambiguos.
 *     Array vacío o foto vacía/no-string → `null` = SIN key reutilizable.
 *  3. Identificadores personales (`userId`, `clientId`) van HASHEADOS
 *     (sha256): nunca en texto plano dentro de la key.
 *  4. Valores de contexto: trim + colapso de espacios corridos + control
 *     chars eliminados; vacío → "-" (guion, no cadena vacía).
 *  5. Historial: `buildHistoryFingerprint` sobre LOS MISMOS campos que
 *     consume `buildSystemPrompt` (fecha, skinType, concerns, observations
 *     — la query take10 existente, SIN consultas extra); orden PRESERVADO
 *     (el orden es parte del contexto: `[0]` y `slice(0,5)` del prompt);
 *     vacío → "-".
 *  6. Versiones explícitas: `CACHE_VERSIONS` (modelSet/prompt/pipeline).
 *     Cualquier cambio futuro de prompt → bump `prompt`; de postproceso /
 *     normalización / generación de observaciones / estructura de salida
 *     → bump `pipeline`; de modelos del conjunto → bump `modelSet`.
 *
 * RIESGO RESIDUAL DOCUMENTADO (Fase D): `vision.ts` NO devuelve al caller
 * el modelo que produjo realmente la respuesta. Por tanto:
 *  - `modelSet` invalida cuando cambia la CONFIGURACIÓN del conjunto;
 *  - NO identifica el modelo real de cada llamada;
 *  - un fallback (NVIDIA→Gemini) puede almacenar su respuesta bajo la
 *    misma versión de conjunto. Se acota con TTL de24h y se documenta;
 *    instrumentar `vision.ts` queda fuera de esta fase.
 *
 * Aislamiento de flujos (N3-3): `flow` + máscara Stream dentro del builder
 * (Main y Stream jamás comparten entradas; la máscara no depende de que el
 * caller la recuerde).
 */

/** Fase E — TTL24h (frescura del clima en vivo + acote de varianza intra-conjunto). */
const CACHE_TTL_MS = 24 * 60 * 60 * 1000
/** Fase F — límite máximo del valor cacheado (512 KB). */
const MAX_VALUE_BYTES = 512 * 1024

/** Fase D — versiones explícitas (bump obligatorio ante cada cambio indicado). */
export const CACHE_VERSIONS = {
  /** Conjunto y configuración de modelos con fallback (nvidia-vision + gemini-vision). */
  modelSet: "vision:nemotron-3.5-super-vl-120b+gemini-2.5-flash",
  /** Versión del PROMPT (bump ante cambio de buildSystemPrompt/userPrompt). */
  prompt: "v4",
  /** Versión del PIPELINE de postproceso (normalize/buildObservations/etiquetas). */
  pipeline: "v1",
} as const

export type CacheFlow = "main" | "stream"

/** Fila de la query take10 existente (sin consultas adicionales). */
export interface HistoryRow {
  createdAt: Date
  skinType?: string | null
  concerns?: string | null
  observations?: string | null
}

export interface CacheKeyInput {
  flow: CacheFlow
  /** TODAS las fotos, en orden, en base64 canónico de los bytes recibidos. */
  photosBase64: string[]
  userId: string
  clientId?: string | null
  /** Contexto del prompt de Main; el builder los enmascara para stream. */
  age?: string | null
  concerns?: string | null
  climate?: string | null
  routine?: string | null
  historyRows?: HistoryRow[] | null
  /** Override solo para tests de sensibilidad de versiones. */
  versions?: Partial<typeof CACHE_VERSIONS>
}

/** Estructura mínima de un resultado cacheado (consumidores reales revisados). */
export interface CachedResult {
  skinType?: string | null
  observations?: unknown[]
  recommendations?: unknown[]
  routine?: unknown
  [k: string]: unknown
}

const NUL = "\u0000"
const sha256hex = (v: string): string => createHash("sha256").update(v).digest("hex")

function norm(v: unknown): string {
  if (v === null || v === undefined) return "-"
  const s = String(v)
    // Fase C: trim + colapso de espacios + eliminación de control-chars
    // (impide inyectar el delimitador NUL desde un campo de usuario)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .replace(/\s+/g, " ")
  return s === "" ? "-" : s
}

/**
 * Fase A — fingerprint estructural de la lista de fotos.
 * - sha256 por foto (bytes recibidos, sin re-codificar ni comprimir de nuevo);
 * - serialización JSON determinista de los hashes individuales → orden y
 *   cantidad explícitos, sin ambigüedad de delimitadores;
 * - array vacío, foto vacía o no-string → null (NUNCA una key reutilizable).
 */
export function photosFingerprint(base64s: string[]): string | null {
  if (!Array.isArray(base64s) || base64s.length === 0) return null
  const digests: string[] = []
  for (const photo of base64s) {
    if (typeof photo !== "string" || photo.length === 0) return null
    digests.push(sha256hex(photo))
  }
  return JSON.stringify(digests)
}

/**
 * Fase B — huella del historial clínico con los campos que REALMENTE consume
 * `buildSystemPrompt`: fecha (historyLines), skinType, concerns y
 * observations (previousContext + historyLines).
 *
 * N3V3-FIX: se PRESERVA el orden original de la query (orderBy desc) porque
 * el prompt es SENSIBLE A LA POSICIÓN: `pastAnalyses[0]` alimenta
 * previousContext y `slice(0,5)` alimenta historyLines. Serializar en el
 * mismo orden que consume el análisis garantiza que dos historiales con el
 * mismo conjunto pero distinto contexto posicional (p. ej. empates de
 * timestamp) jamás compartan key. Historial vacío → "-" (determinista).
 */
export function buildHistoryFingerprint(rows?: HistoryRow[] | null): string {
  if (!rows || rows.length === 0) return "-"
  const canon = rows.map((r) =>
    JSON.stringify({
      at: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
      skinType: r.skinType ?? null,
      concerns: r.concerns ?? null,
      observations: r.observations ?? null,
    })
  )
  // Sin ordenación artificial: el orden ES parte del contexto consumido.
  return sha256hex(canon.join("\n"))
}

/**
 * Fase C — builder puro, determinista y testeable de la key v4.
 * Devuelve `null` cuando NO puede demostrarse equivalencia (sin fotos) →
 * el caller debe saltarse la caché (MISS forzado).
 *
 * Máscara Stream (Fase H): el prompt de Stream es
 * `analyzeSkinWithGroq(files)` SIN contexto (groq.ts) — age/concerns/
 * climate/routine/history NO afectan su salida → se enmascaran a "-" AQUÍ
 * (en el builder, no en el caller) para que ningún cambio posterior
 * introduzca misses artificiales en Stream.
 */
export function buildAnalysisCacheKey(input: CacheKeyInput): string | null {
  const photos = photosFingerprint(input.photosBase64)
  if (!photos) return null
  const v = { ...CACHE_VERSIONS, ...(input.versions ?? {}) }
  const isStream = input.flow === "stream"
  const mask = (value: string | null | undefined): string => (isStream ? "-" : norm(value))
  const parts = [
    `flow:${input.flow}`,
    `photos:${photos}`,
    `user:${sha256hex(String(input.userId))}`,
    `client:${input.clientId ? sha256hex(String(input.clientId)) : "-"}`,
    `age:${mask(input.age)}`,
    `concerns:${mask(input.concerns)}`,
    `climate:${mask(input.climate)}`,
    `routine:${mask(input.routine)}`,
    `history:${isStream ? "-" : buildHistoryFingerprint(input.historyRows)}`,
    `modelSet:${v.modelSet}`,
    `prompt:${v.prompt}`,
    `pipeline:${v.pipeline}`,
  ]
  return "skin_cache:v4:" + sha256hex(parts.join(NUL))
}

/**
 * Fase F — validación runtime del valor cacheado.
 * Un resultado inválido NUNCA es HIT (y por tanto nunca llega a
 * materialización ni al frontend por esta vía).
 *  - raíz: objeto, no array;
 *  - obligatorios: `observations` y `recommendations` (arrays; items string
 *    u objeto) — un análisis sin ellos es basura estructural;
 *  - `skinType`: string | null | undefined (los consumidores lo toleran ausente);
 *  - `routine`: objeto | null | undefined (nunca array);
 *  - campos opcionales legítimos (resumenGeneral, confidence, extras) se
 *    aceptan; tipos incompatibles en campos conocidos → inválido;
 *  - tamaño ≤512KB (se verifica ANTES de parsear).
 * Devuelve el objeto parseado o `null`.
 */
export function validateCachedValue(raw: unknown): CachedResult | null {
  if (typeof raw !== "string") return null
  if (Buffer.byteLength(raw, "utf8") > MAX_VALUE_BYTES) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null // JSON corrupto → inválido
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
  const r = parsed as Record<string, unknown>
  if (r.skinType !== undefined && r.skinType !== null && typeof r.skinType !== "string") return null
  if (!Array.isArray(r.observations)) return null
  if (!Array.isArray(r.recommendations)) return null
  const itemOk = (it: unknown): boolean => typeof it === "string" || (typeof it === "object" && it !== null)
  if (!r.observations.every(itemOk)) return null
  if (!r.recommendations.every(itemOk)) return null
  if (r.routine !== undefined && r.routine !== null) {
    if (typeof r.routine !== "object" || Array.isArray(r.routine)) return null
  }
  return parsed as CachedResult
}

/**
 * Lookup con validación + purga SEGURA.
 * - Expirada → MISS + borrado CONDICIONAL (`expiresAt` leído): si otra
 *   solicitud reescribió la key entretanto, su `expiresAt` difiere → count0
 *   → no se elimina la entrada nueva.
 * - Corrupta/incompatible → MISS + borrado CONDICIONAL por `value` leído:
 *   si otra solicitud escribió un valor nuevo, no coincide → count0 → la
 *   entrada nueva se conserva. Idempotente: re-ejecutar no tiene efecto.
 */
export async function getCachedAnalysis(key: string): Promise<CachedResult | null> {
  try {
    const cached = await db.cache.findUnique({ where: { key } })
    if (!cached) return null
    if (cached.expiresAt < new Date()) {
      await db.cache
        .deleteMany({ where: { key, expiresAt: cached.expiresAt } })
        .catch((e) => logger.error("Cache delete failed", { error: e }))
      return null
    }
    const valid = validateCachedValue(cached.value)
    if (!valid) {
      await db.cache
        .deleteMany({ where: { key, value: cached.value } })
        .catch((e) => logger.error("Cache purge failed", { error: e }))
      return null
    }
    return valid
  } catch {
    return null
  }
}

/**
 * Escritura con TTL24h (upsert compatible con la tabla Cache existente:
 * sin cambios de esquema). No almacena resultados estructuralmente
 * inválidos (se rechazan antes de tocar la BD).
 */
export async function setCachedAnalysis(key: string, result: Record<string, unknown>): Promise<void> {
  try {
    const raw = JSON.stringify(result)
    if (!validateCachedValue(raw)) {
      logger.warn("Cache write skipped: resultado estructuralmente inválido", { key })
      return
    }
    const expiresAt = new Date(Date.now() + CACHE_TTL_MS)
    await db.cache.upsert({
      where: { key },
      create: { key, value: raw, expiresAt },
      update: { value: raw, expiresAt },
    })
  } catch (e) {
    logger.warn("Cache write failed", { error: e instanceof Error ? e.message : String(e) })
  }
}
