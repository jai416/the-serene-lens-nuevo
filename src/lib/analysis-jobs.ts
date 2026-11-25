/**
 * M3.5.21 — Lógica pura de trabajos de análisis (idempotencia, lease,
 * clasificación de errores de IA y reembolso). SIN I/O: totalmente testeable.
 *
 * Política de concurrencia (definida en Fase A y aprobada):
 *  - MISMA clave + MISMO usuario → se devuelve el MISMO job (validando que
 *    fotos Y datos coincidan; si difieren → CONFLICT, jamás se asocia una
 *    clave a otra operación).
 *  - Clave distinta + MISMA operación lógica en vuelo → se reutiliza el job
 *    (dedupe por fingerprint COMPLETO: fotos + clientId + contexto — nunca
 *    dos llamadas de IA para la misma operación, y jamás reuso entre
 *    clientas o contextos distintos: ver `operationFingerprint`).
 *  - Clave distinta + contenido distinto → job nuevo (hasta el tope global
 *    del poller y el límite diario del plan).
 *  - Carreras: `unique(userId, idempotencyKey)` + `pg_advisory_xact_lock`
 *    TRANSACCIONAL BLOQUEANTE con `lock_timeout` acotado (se libera al
 *    commit/rollback — nunca locks de sesión en conexiones pooled; la
 *    espera de contención está limitada y el create+cuota ocurren dentro
 *    de la MISMA transacción: sin ventana de cargo huérfano ni job gratis).
 *
 * Incertidumbre del proveedor (exactamente-una-vez, limitación documentada):
 *  - Solo se reintenta cuando el error es RETRYABLE (el proveedor no llegó a
 *    procesar: p. ej. respuesta5xx recibida, error previo a la conexión).
 *  - Timeout/abort/reset → UNCERTAIN: el proveedor PUDO haber procesado →
 *    NUNCA reintento ciego; job terminal FAILED con prefijo UNCERTAIN_DELIVERY.
 *  - Errores permanentes (validación, clave, límite) → PERMANENT, sin retry.
 *  - Limitación: si el proveedor procesó y no guardamos resultado, su coste
 *    queda consumido (no reintentamos para no duplicarlo); la cuota del
 *    usuario se reembolsa al fallo terminal.
 */

import crypto from "node:crypto"

export const MAX_ATTEMPTS = 3
export const LEASE_MS = 5 * 60 * 1000 // > peor caso de IA (NVIDIA180s) + margen
export const HEARTBEAT_MS = 30 * 1000 //30s
export const CONCURRENT_IN_FLIGHT = 10 // tope global de procesamiento (antes: límite esteticista)

/** sha256 estable del contenido fotográfico (dedupe por operación lógica). */
export function photosHashOf(base64s: string[]): string {
  return crypto.createHash("sha256").update(base64s.join("||")).digest("hex")
}

// ── F1 — Huella de operación (dedupe con identidad CORRECTA) ──────────────
//
// REGLAS DE CANONICALIZACIÓN del fingerprint de operación (documentadas):
//  1. Whitelist: solo los campos que afectan MATERIALMENTE el resultado de la
//     IA o su atribución entran en la huella — `OPERATION_CONTEXT_FIELDS` +
//     `clientId` + `photosHash`. Campos extra/desconocidos se IGNORAN (un
//     campo que no cambia el resultado no rompe el dedupe).
//  2. `clientId` SIEMPRE cuenta: una operación es POR CLIENTA — mismo hash de
//     fotos con otra clienta = operación distinta (nunca reuso silencioso).
//  3. Normalización de valores: `String(v).trim()` + colapsar espacios
//     corridos a uno solo; caso sensible; vacío/ausente → se OMITE (un campo
//     sin valor no distingue operaciones).
//  4. Serialización canónica estable: pares `campo:valor` con las claves
//     ordenadas lexicográficamente, unidos por `\n` → sha256 hex. Mismo
//     input ⇒ mismo digest en cualquier proceso/orden de llegada.
//  5. `photosHash` entra con el contenido tal cual lo calcula `photosHashOf`
//     (bytes idénticos; fotos recomprimidas distinto = operación nueva, por
//     diseño: la MISMA Idempotency-Key protege el reintento exacto).
export const OPERATION_CONTEXT_FIELDS = ["age", "gender", "climate", "concerns", "routine", "language"] as const

function normalizeContextValue(v: unknown): string | null {
  if (v === null || v === undefined) return null
  const s = String(v).trim().replace(/\s+/g, " ")
  return s === "" ? null : s
}

export function operationFingerprint(input: {
  photosHash: string
  clientId?: string | null
  body?: Record<string, unknown> | null
}): string {
  const body = input.body ?? {}
  const pairs: string[] = [
    `photos:${input.photosHash}`,
    `clientId:${normalizeContextValue(input.clientId ?? body.clientId) ?? "-"}`,
  ]
  const ctx: string[] = []
  for (const field of OPERATION_CONTEXT_FIELDS) {
    const v = normalizeContextValue(body[field])
    if (v !== null) ctx.push(`${field}:${v}`)
  }
  ctx.sort() // orden canónico independiente del orden de llegada
  return crypto.createHash("sha256").update([...pairs, ...ctx].join("\n")).digest("hex")
}

/**
 * Huella de un job ya persistido. `null` = no comparable (legado sin
 * fotosHash o body corrupto): jamás se reutiliza en silencio con
 * fingerprint desconocido (se crea un job nuevo).
 */
export function fingerprintOfJob(job: { photosHash: string | null; clientId?: string | null; body?: string | null }): string | null {
  if (!job.photosHash) return null
  let parsed: Record<string, unknown> = {}
  if (job.body) {
    try {
      const p: unknown = JSON.parse(job.body)
      if (!p || typeof p !== "object" || Array.isArray(p)) return null
      parsed = p as Record<string, unknown>
    } catch {
      return null
    }
  }
  return operationFingerprint({ photosHash: job.photosHash, clientId: job.clientId ?? null, body: parsed })
}

/** Clave idempotente del cliente: UUID u opstring corto y seguro. */
export function isValidIdempotencyKey(k: unknown): k is string {
  return typeof k === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(k)
}

export type AiErrorClass = "RETRYABLE" | "UNCERTAIN" | "PERMANENT"

const UNCERTAIN_PATTERNS = [
  /abort/i, /timeout/i, /timed? ?out/i, /ETIMEDOUT/i, /ECONNRESET/i, /socket hang up/i,
  /fetch failed/i, /und_err/i, /tard[óo] demasiado/i, /network/i, /EPIPE/i,
]
const PERMANENT_PATTERNS = [
  /VALIDATION/i, /USAGE_LIMIT/i, /invalid.*api.?key/i, /unauthorized/i, /forbidden/i,
  /401/, /403/, /413/, /422/, /unsupported/i, / demasiado grande/i, /10MB/,
  /INVALID_REQUEST/i, /model.*not.?found/i,
]
// G4-1: delimitadores no-dígito para matchear también "HTTP503"/"error504" (\b falla entre letra y dígito)
const RETRYABLE_PATTERNS = [/(?:^|\D)50[0-9](?:\D|$)/, /service unavailable/i, /overloaded/i, /internal server error/i]

/**
 * Clasifica errores de la capa de IA. Defecto conservador: UNCERTAIN
 * (sin reintento ciego si no podemos probar que el proveedor NO procesó).
 *
 * G4-1-FIX: `mapAiError` (analysis.service) envuelve el error del proveedor
 * y conserva el original en `cause` (AnalysisError.cause) — aquí se LEE esa
 * causa (texto y status tipado) para que503/service-unavailable/etc. lleguen
 * a la clasificación correcta, manteniendo el mensaje genérico para el cliente.
 *
 * Política (documentada en M3.5.21-G4-1-FIX §3):
 *  -500/501/502/503 o "service unavailable"/"overloaded" → RETRYABLE
 *    (transitorios: el proveedor no llegó a procesar).
 *  -504 (y408) → UNCERTAIN: semántica de timeout — pudo haber procesado.
 *  - Timeout/abort del cliente → UNCERTAIN (doctrina existente).
 *  -401/403/4xx de auth/config/entrada → PERMANENT.
 *  -429 → se MANTIENE UNCERTAIN (política actual; sin cambio de alcance).
 *  - BD (code DB_ERROR o texto) → RETRYABLE (comportamiento previo).
 *  - Desconocido → UNCERTAIN (conservador).
 */
export function classifyAiError(e: unknown): AiErrorClass {
  const err = e as { name?: string; message?: string; cause?: unknown; code?: string; status?: number; statusCode?: number }
  const name = e instanceof Error ? e.name : (typeof err?.name === "string" ? err.name : "")
  const msg = e instanceof Error ? e.message : String(e)
  // Causa preservada por mapAiError: el error REAL del proveedor
  const cause = err?.cause
  const causeName = cause instanceof Error ? cause.name : ""
  const causeMsg = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : ""
  const text = `${name}: ${msg} | ${causeName}: ${causeMsg}`
  const status = [err?.status, err?.statusCode,
    (cause as { status?: number; statusCode?: number } | undefined)?.status,
    (cause as { status?: number; statusCode?: number } | undefined)?.statusCode]
    .find((v): v is number => typeof v === "number")

  //1) Códigos tipados de la capa de análisis (fiables, sin depender del texto)
  if (err?.code === "DB_ERROR") return "RETRYABLE" // BD: comportamiento previo, ahora tipado
  if (typeof err?.code === "string" && ["VALIDATION", "USAGE_LIMIT", "COMPRESSION"].includes(err.code)) return "PERMANENT"
  //2) Timeout/abort (cliente o causa) → UNCERTAIN: pudo haberse enviado/procesado
  if (name === "AbortError" || name === "TimeoutError" || /TIMEOUT/.test(name)) return "UNCERTAIN"
  if (causeName === "AbortError" || causeName === "TimeoutError" || /TIMEOUT/.test(causeName)) return "UNCERTAIN"
  //3) Status numérico tipado del proveedor (cuando exista)
  if (status !== undefined) {
    if (status === 504 || status === 408) return "UNCERTAIN" // semántica de timeout
    if (status >= 500 && status <= 503) return "RETRYABLE" // transitorios, no procesado
    if (status === 429) return "UNCERTAIN" // política actual sin cambios
    if (status >= 400 && status < 500) return "PERMANENT" // auth/config/entrada
  }
  //4) Patrones de siempre, ahora sobre texto COMBINADO (envoltorio + causa)
  for (const re of PERMANENT_PATTERNS) if (re.test(text)) return "PERMANENT"
  for (const re of UNCERTAIN_PATTERNS) if (re.test(text)) return "UNCERTAIN"
  if (/(?:^|\D)504(?:\D|$)/.test(text)) return "UNCERTAIN" //504 textual ≈ timeout (antes de los50x reintentables)
  for (const re of RETRYABLE_PATTERNS) if (re.test(text)) return "RETRYABLE"
  // errores de la BD/normalización tras la IA son RETRYABLE (no tocan al proveedor)
  if (/DB_ERROR|Error al guardar/i.test(text)) return "RETRYABLE"
  return "UNCERTAIN"
}

export type LeaseRecoveryAction = "NONE" | "REQUEUE" | "FAIL_UNCERTAIN" | "FAIL_ATTEMPTS"

export interface LeaseJobView {
  status: string
  attempts: number
  aiStartedAt: Date | null
  leaseUntil: Date | null
  quotaRefundedAt?: Date | null
  analysisId?: string | null
}

/**
 * Decisión del reaper por LEASE (nunca solo por antigüedad):
 *  - lease vivo (o sin lease) → NONE (no tocar trabajos en ejecución).
 *  - lease expirado + intentos agotados → FAIL_ATTEMPTS.
 *  - lease expirado + la IA llegó a iniciarse → FAIL_UNCERTAIN (sin reintento
 *    ciego: el proveedor pudo haber procesado).
 *  - lease expirado + la IA NO empezó → REQUEUE seguro (sin llamada perdida).
 *
 * F5 — RECOVERY ACOTADO (umbral documentado): cada REQUEUE consume un
 * intento (`attempts + 1` en el UPDATE del reaper). Con `MAX_ATTEMPTS = 3`
 * recuperaciones pre-IA el cae a `FAIL_ATTEMPTS` → terminal FAILED
 * (motivo `RECOVERY_LIMIT`) + reembolso. Umbral elegido porque:
 *  -3 leases vencidos = el worker murió3 veces ANTES de tocar la IA
 *    (crash-loop de deploys o BD caída); un4º intento solo retendría fotos.
 *  - No prematura: un worker sano nunca alcanza un lease vencido con
 *    heartbeat activo (30s) — el umbral solo lo toca la muerte real.
 *  - Los intentos de errores RETRYABLE comparten el mismo contador (3+3
 *    como tope global superes el peor caso razonable; el reaper corta antes).
 */
export function decideLeaseRecovery(job: LeaseJobView, now: Date = new Date()): LeaseRecoveryAction {
  if (job.status !== "PROCESSING") return "NONE"
  if (!job.leaseUntil || job.leaseUntil.getTime() > now.getTime()) return "NONE" // activo: jamás recuperar
  if (job.attempts >= MAX_ATTEMPTS) return "FAIL_ATTEMPTS"
  if (job.aiStartedAt) return "FAIL_UNCERTAIN"
  return "REQUEUE"
}

export interface JobRequestView {
  incomingPhotosHash: string
  incomingFingerprint: string
  incomingKey: string | null
  /** job del MISMO usuario con la misma idempotencyKey (si existe). */
  sameKeyJob: { photosHash: string | null; fingerprint: string | null } | null
  /**
   * ¿Existe un job ACTIVO (PENDING/PROCESSING) con fotos + clientId + datos
   * de contexto IDÉNTICOS (misma operación lógica, probada por fingerprint)?
   */
  inFlightEquivalent: boolean
}

export type JobDecision =
  | { action: "RETURN_EXISTING"; reason: "same-key" | "same-content-in-flight" }
  | { action: "CONFLICT"; reason: "same-key-different-photos" | "same-key-different-payload" }
  | { action: "CREATE" }

/**
 * Decisión idempotente de creación de job (se ejecuta bajo la lock
 * transaccional + se refuerza con el unique de BD).
 *
 * F1 — identidad de la deduplicación:
 *  - MISMA clave + MISMA huella → mismo job (reintento exacto).
 *  - MISMA clave + fotos o datos DISTINTOS → CONFLICT (nunca se asocia la
 *    clave a otra operación).
 *  - Clave distinta + operación equivalente en vuelo → reutiliza (dedupe
 *    seguro: mismo cliente, mismas fotos, mismo contexto → sin doble IA).
 *  - Clave distinta + MISMAS fotos pero OTRA clienta/contexto → CREATE
 *    (job independiente; jamás reuso silencioso hacia la clienta equivocada).
 */
export function decideJobForRequest(req: JobRequestView): JobDecision {
  if (req.sameKeyJob) {
    const j = req.sameKeyJob
    if (j.photosHash !== null && j.photosHash !== req.incomingPhotosHash) {
      return { action: "CONFLICT", reason: "same-key-different-photos" }
    }
    if (j.fingerprint !== null && j.fingerprint !== req.incomingFingerprint) {
      return { action: "CONFLICT", reason: "same-key-different-payload" }
    }
    return { action: "RETURN_EXISTING", reason: "same-key" }
  }
  if (req.inFlightEquivalent) return { action: "RETURN_EXISTING", reason: "same-content-in-flight" }
  return { action: "CREATE" }
}

/**
 * ¿Corresponde reembolsar la cuota de este job? Idempotente (la bandera
 * quotaRefundedAt la gana quien ejecuta el UPDATE condicional).
 *  - Solo en fallo terminal (FAILED); PROCESSING/PENDING jamás.
 *  - Nunca si hay análisis materializado o asociado (analysisId).
 *  - N2 — nunca si hay `result` SIN materializar: un resultado persistido
 *    tiene PRIORIDAD DE RECUPERACIÓN sobre el reembolso (el cron lo
 *    materializa y entrega; reembolsarlo además sería doble beneficio).
 *    El cargo queda en espera hasta que el resultado se entregue o sea
 *    irrecuperable (el job se conserva, jamás se borra con resultado
 *    pendiente — ver cleanup).
 *  - Nunca dos veces (la bandera la pone refundJobUsage con updateMany
 *    condicional en la capa de datos).
 */
export function isRefundEligible(job: { status: string; quotaRefundedAt: Date | null; analysisId: string | null; result: string | null }): boolean {
  if (job.status !== "FAILED") return false
  if (job.quotaRefundedAt) return false
  if (job.analysisId) return false // materializado: el usuario SÍ recibió su análisis
  if (job.result) return false // N2: resultado pendiente de materializar → recuperar, no reembolsar
  return true
}

// ── F9 — Mensajes de error SEGUROS para el usuario final ─────────────────

/**
 * Traduce el `error` interno del job (texto de proveedor/BD, puede contener
 * claves, URLs o mensajes de driver) a un mensaje apto para el cliente.
 * El detalle crudo NUNCA sale de aquí: queda en la BD y en los logs del
 * worker (donde ya se registra en cada fallo) para depuración.
 */
export function safeJobError(raw: string | null | undefined): string | null {
  if (!raw) return raw ?? null
  if (raw.startsWith("USAGE_LIMIT")) {
    // `usage.error` es texto ya pensado para el usuario (límite diario/plan)
    const detail = raw.slice("USAGE_LIMIT:".length).trim()
    return detail || "Has alcanzado tu límite de análisis. Vuelve más tarde o adquiere un plan."
  }
  if (raw.startsWith("UNCERTAIN_DELIVERY")) {
    return "El análisis se interrumpió antes de completarse. Cualquier cargo asociado se reembolsa automáticamente: puedes intentarlo de nuevo."
  }
  if (raw.startsWith("RECOVERY_LIMIT") || raw.startsWith("MAX_ATTEMPTS")) {
    return "El análisis falló varias veces sin completarse. Cualquier cargo asociado se reembolsa automáticamente: inténtalo de nuevo."
  }
  if (raw.startsWith("PERMANENT_ERROR")) {
    return "No fue posible procesar las fotos. Revisa el formato e inténtalo de nuevo."
  }
  if (raw.startsWith("CLEANUP_ABANDONED")) {
    return "Este análisis fue cerrado por permanecer demasiado tiempo sin ejecutarse."
  }
  if (raw.startsWith("DB_ERROR")) {
    return "No se pudo guardar el resultado. Cualquier cargo asociado se reembolsa automáticamente: inténtalo de nuevo."
  }
  // Texto interno desconocido (proveedor, driver, SQL…): NUNCA se expone
  return "El análisis falló. Puedes intentarlo de nuevo."
}
