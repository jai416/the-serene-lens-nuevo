import { describe, it, expect } from "vitest"
import {
  photosHashOf,
  isValidIdempotencyKey,
  classifyAiError,
  decideLeaseRecovery,
  decideJobForRequest,
  isRefundEligible,
  operationFingerprint,
  fingerprintOfJob,
  safeJobError,
  MAX_ATTEMPTS,
} from "@/lib/analysis-jobs"

// ── Claves y contenido ────────────────────────────────────────────────────

describe("Análisis jobs — claves y hash de contenido", () => {
  it("photosHash es determinista y distinto para contenido distinto", () => {
    const a = photosHashOf(["aaa", "bbb"])
    const b = photosHashOf(["aaa", "bbb"])
    const c = photosHashOf(["aaa", "ccc"])
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(a).toMatch(/^[0-9a-f]{64}$/)
  })

  it("Idempotency-Key válida: UUID u opstring seguro de16-64", () => {
    expect(isValidIdempotencyKey("550e8400-e29b-41d4-a716-446655440000")).toBe(true)
    expect(isValidIdempotencyKey("abcdefghijklmnop")).toBe(true)
    expect(isValidIdempotencyKey("corta")).toBe(false)
    expect(isValidIdempotencyKey("con espacios")).toBe(false)
    expect(isValidIdempotencyKey("con/punto")).toBe(false)
    expect(isValidIdempotencyKey(123 as unknown)).toBe(false)
    expect(isValidIdempotencyKey(null)).toBe(false)
    expect(isValidIdempotencyKey("x".repeat(65))).toBe(false)
  })
})

// ── Clasificación de errores de IA (exactamente-una-vez) ──────────────────

describe("classifyAiError — sin reintentos ciegos", () => {
  it("timeout/abort/reset → UNCERTAIN (el proveedor pudo haber procesado)", () => {
    expect(classifyAiError(Object.assign(new Error("x"), { name: "AbortError" }))).toBe("UNCERTAIN")
    expect(classifyAiError(Object.assign(new Error("x"), { name: "TimeoutError" }))).toBe("UNCERTAIN")
    expect(classifyAiError(new Error("connect ETIMEDOUT"))).toBe("UNCERTAIN")
    expect(classifyAiError(new Error("read ECONNRESET"))).toBe("UNCERTAIN")
    expect(classifyAiError(new Error("fetch failed"))).toBe("UNCERTAIN")
    expect(classifyAiError(new Error("La conexión con NVIDIA tardó demasiado."))).toBe("UNCERTAIN")
    expect(classifyAiError(new Error("The connection with the AI timed out"))) // "timed out" → UNCERTAIN
      .toBe("UNCERTAIN")
  })

  it("errores permanentes → PERMANENT (sin retry)", () => {
    expect(classifyAiError(new Error("Datos inválidos: VALIDATION"))).toBe("PERMANENT")
    expect(classifyAiError(new Error("Límite de análisis alcanzado USAGE_LIMIT"))).toBe("PERMANENT")
    expect(classifyAiError(new Error("HTTP401 unauthorized"))).toBe("PERMANENT")
    expect(classifyAiError(new Error("HTTP 413 payload too large"))).toBe("PERMANENT")
  })

  it("5xx/BD → RETRYABLE (reintento seguro: o no llegó o no toca al proveedor)", () => {
    expect(classifyAiError(new Error("Groq error503 service unavailable"))).toBe("RETRYABLE")
    expect(classifyAiError(new Error("Error al guardar el resultado. DB_ERROR"))).toBe("RETRYABLE")
  })

  it("desconocido → UNCERTAIN por defecto (conservador: jamás reintento ciego)", () => {
    expect(classifyAiError(new Error("algo raro sin patrones"))).toBe("UNCERTAIN")
    expect(classifyAiError("string raro")).toBe("UNCERTAIN")
  })
})

// ── G4-1-FIX — errores ENVUELTOS (mapAiError conserva el original en cause) ──

describe("classifyAiError — G4-1: causa preservada del proveedor", () => {
  it("1 · HTTP503 (envuelto o directo) → RETRYABLE", () => {
    // forma real: envoltorio genérico con causa original
    expect(classifyAiError(Object.assign(new Error("Error al procesar el análisis."), { cause: new Error("HTTP503 upstream busy") }))).toBe("RETRYABLE")
    expect(classifyAiError(new Error("fallo", { cause: new Error("HTTP 503 Service Unavailable") }))).toBe("RETRYABLE")
    expect(classifyAiError(new Error("Groq error503 service unavailable"))).toBe("RETRYABLE") // sin causa (regresión del test original)
  })

  it("2 · service unavailable (en la causa) → RETRYABLE", () => {
    expect(classifyAiError(new Error("Error al procesar el análisis.", { cause: new Error("upstream service unavailable") }))).toBe("RETRYABLE")
    expect(classifyAiError(new Error("x", { cause: new Error("server overloaded") }))).toBe("RETRYABLE")
  })

  it("3 · HTTP502 → RETRYABLE (gateway transitorio); HTTP504 → UNCERTAIN (semántica de timeout)", () => {
    expect(classifyAiError(new Error("m", { cause: new Error("HTTP502 bad gateway") }))).toBe("RETRYABLE")
    expect(classifyAiError(new Error("m", { cause: new Error("HTTP504") }))).toBe("UNCERTAIN") // pudo haber procesado
    expect(classifyAiError(Object.assign(new Error("m"), { status: 503 }))).toBe("RETRYABLE") // status tipado
    expect(classifyAiError(Object.assign(new Error("m"), { status: 504 }))).toBe("UNCERTAIN")
    expect(classifyAiError(Object.assign(new Error("m"), { cause: Object.assign(new Error("upstream"), { status: 502 }) }))).toBe("RETRYABLE")
  })

  it("4 · Timeout de proveedor → UNCERTAIN (política: reintento ciego prohibido)", () => {
    const timeoutCause = Object.assign(new Error("x"), { name: "TimeoutError" })
    expect(classifyAiError(new Error("m", { cause: timeoutCause }))).toBe("UNCERTAIN")
    expect(classifyAiError(new Error("m", { cause: new Error("connect ETIMEDOUT") }))).toBe("UNCERTAIN")
    expect(classifyAiError(new Error("La conexión tardó demasiado", { cause: new Error("socket hang up") }))).toBe("UNCERTAIN")
  })

  it("5 · Error de autenticación (en la causa) → PERMANENT", () => {
    expect(classifyAiError(new Error("Error al procesar el análisis.", { cause: new Error("401 invalid api key") }))).toBe("PERMANENT")
    expect(classifyAiError(new Error("m", { cause: Object.assign(new Error("denied"), { status: 403 }) }))).toBe("PERMANENT")
  })

  it("6 · Error de configuración (en la causa) → PERMANENT", () => {
    expect(classifyAiError(new Error("m", { cause: new Error("model gemini-x not found") }))).toBe("PERMANENT")
    expect(classifyAiError(new Error("m", { cause: new Error("unsupported image type") }))).toBe("PERMANENT")
  })

  it("7 · Error desconocido (envuelto o no) → UNCERTAIN conservador", () => {
    expect(classifyAiError(new Error("m", { cause: new Error("otro raro sin patrones") }))).toBe("UNCERTAIN")
    expect(classifyAiError(new Error("m", { cause: new Error("causa vacía") }))).toBe("UNCERTAIN")
  })

  it("8 · Error de base de datos → RETRYABLE (tipado y por texto, comportamiento previo)", () => {
    expect(classifyAiError(Object.assign(new Error("fallo"), { code: "DB_ERROR" }))).toBe("RETRYABLE") // tipado
    expect(classifyAiError(new Error("Error al guardar el resultado. DB_ERROR"))).toBe("RETRYABLE") // texto (previo)
    // un código tipado de validación es PERMANENTE aunque el texto no lo diga
    expect(classifyAiError(Object.assign(new Error("algo"), { code: "VALIDATION" }))).toBe("PERMANENT")
  })

  it("9 · sanitización: el resultado es SOLO un enum y safeJobError mantiene los mensajes genéricos", () => {
    const cls = classifyAiError(new Error("m", { cause: new Error("gsk_SECRETO-en-causa503") }))
    expect(["RETRYABLE", "UNCERTAIN", "PERMANENT"]).toContain(cls) // nunca filtra contenido
    // el mensaje que se STOREA (genérico de mapAiError) y el que se expone siguen sanitizados
    expect(safeJobError("Error al procesar el análisis. Verifica tu conexión e intenta de nuevo."))
      .toBe("El análisis falló. Puedes intentarlo de nuevo.")
    expect(safeJobError("UNCERTAIN_DELIVERY: worker murió con NVIDIA key=nvapi-x")).not.toContain("nvapi-x")
  })
})

// ── Reaper: recuperación por LEASE ────────────────────────────────────────

const now = new Date("2026-11-23T12:00:00Z")
const past = new Date(now.getTime() - 10 * 60 * 1000)
const future = new Date(now.getTime() + 60 * 1000)

describe("decideLeaseRecovery — nunca recupera trabajos activos", () => {
  it("lease vivo o ausente → NONE (trabajo en ejecución intacto)", () => {
    expect(decideLeaseRecovery({ status: "PROCESSING", attempts: 0, aiStartedAt: past, leaseUntil: future }, now)).toBe("NONE")
    expect(decideLeaseRecovery({ status: "PROCESSING", attempts: 0, aiStartedAt: past, leaseUntil: null }, now)).toBe("NONE")
    expect(decideLeaseRecovery({ status: "PENDING", attempts: 0, aiStartedAt: null, leaseUntil: past }, now)).toBe("NONE")
  })

  it("lease expirado + intentos agotados → FAIL_ATTEMPTS", () => {
    expect(decideLeaseRecovery({ status: "PROCESSING", attempts: MAX_ATTEMPTS, aiStartedAt: null, leaseUntil: past }, now)).toBe("FAIL_ATTEMPTS")
  })

  it("lease expirado + IA iniciada → FAIL_UNCERTAIN (sin reintento ciego)", () => {
    expect(decideLeaseRecovery({ status: "PROCESSING", attempts: 1, aiStartedAt: past, leaseUntil: past }, now)).toBe("FAIL_UNCERTAIN")
  })

  it("lease expirado + IA NO iniciada → REQUEUE seguro", () => {
    expect(decideLeaseRecovery({ status: "PROCESSING", attempts: 1, aiStartedAt: null, leaseUntil: past }, now)).toBe("REQUEUE")
  })
})

// ── Idempotencia: matriz de decisión (F1: identidad completa) ────────────

describe("decideJobForRequest — misma clave/usuario → mismo job", () => {
  const H = photosHashOf(["f1"])
  const H2 = photosHashOf(["f2"])
  const FP = operationFingerprint({ photosHash: H, clientId: null, body: { concerns: "acne" } })

  it("misma clave + mismas fotos + misma huella → RETURN_EXISTING", () => {
    expect(decideJobForRequest({ incomingPhotosHash: H, incomingFingerprint: FP, incomingKey: "k", sameKeyJob: { photosHash: H, fingerprint: FP }, inFlightEquivalent: false }))
      .toEqual({ action: "RETURN_EXISTING", reason: "same-key" })
  })

  it("misma clave + fotos DISTINTAS → CONFLICT (jamás asociar claves a otras fotos)", () => {
    expect(decideJobForRequest({ incomingPhotosHash: H2, incomingFingerprint: FP, incomingKey: "k", sameKeyJob: { photosHash: H, fingerprint: FP }, inFlightEquivalent: false }))
      .toEqual({ action: "CONFLICT", reason: "same-key-different-photos" })
  })

  it("misma clave + datos DISTINTOS → CONFLICT (payload cambió bajo la misma clave)", () => {
    const otraFp = operationFingerprint({ photosHash: H, clientId: null, body: { concerns: "arrugas" } })
    expect(decideJobForRequest({ incomingPhotosHash: H, incomingFingerprint: otraFp, incomingKey: "k", sameKeyJob: { photosHash: H, fingerprint: FP }, inFlightEquivalent: false }))
      .toEqual({ action: "CONFLICT", reason: "same-key-different-payload" })
  })

  it("clave distinta + operación EQUIVALENTE en vuelo → RETURN_EXISTING (dedupe seguro)", () => {
    expect(decideJobForRequest({ incomingPhotosHash: H, incomingFingerprint: FP, incomingKey: null, sameKeyJob: null, inFlightEquivalent: true }))
      .toEqual({ action: "RETURN_EXISTING", reason: "same-content-in-flight" })
  })

  it("clave distinta + MISMAS fotos pero OTRA clienta/contexto (no equivalente) → CREATE", () => {
    // escenario H1 de la revisión: mismo hash, distinta clienta → job NUEVO
    expect(decideJobForRequest({ incomingPhotosHash: H, incomingFingerprint: FP, incomingKey: "otra", sameKeyJob: null, inFlightEquivalent: false }))
      .toEqual({ action: "CREATE" })
  })

  it("job con photosHash null (legado) no bloquea la clave → RETURN_EXISTING", () => {
    expect(decideJobForRequest({ incomingPhotosHash: H, incomingFingerprint: FP, incomingKey: "k", sameKeyJob: { photosHash: null, fingerprint: null }, inFlightEquivalent: false }).action)
      .toBe("RETURN_EXISTING")
  })

  it("mismo hash de fotos + huella distinta bajo la MISMA clave → CONFLICT (contexto cambió)", () => {
    const fpDistinta = operationFingerprint({ photosHash: H, clientId: "c2", body: { age: "30" } })
    expect(decideJobForRequest({ incomingPhotosHash: H, incomingFingerprint: fpDistinta, incomingKey: "k", sameKeyJob: { photosHash: H, fingerprint: FP }, inFlightEquivalent: false }))
      .toEqual({ action: "CONFLICT", reason: "same-key-different-payload" })
  })
})

// ── F1 — Huella de operación: canonicalización ───────────────────────────

describe("operationFingerprint — identidad de la deduplicación", () => {
  const base = { photosHash: photosHashOf(["x"]), body: { age: "28", gender: "F", climate: "húmedo", concerns: "acne", routine: "completa" } }

  it("determinista: mismo input → mismo digest (orden de claves irrelevante)", () => {
    const a = operationFingerprint({ ...base, clientId: "c1" })
    const b = operationFingerprint({ photosHash: base.photosHash, clientId: "c1", body: { routine: "completa", concerns: "acne", climate: "húmedo", gender: "F", age: "28" } })
    expect(a).toBe(b)
    expect(a).toMatch(/^[0-9a-f]{64}$/)
  })

  it("clientId DIFERENTE con mismas fotos → huella distinta (nunca reuso entre clientas)", () => {
    expect(operationFingerprint({ ...base, clientId: "c1" })).not.toBe(operationFingerprint({ ...base, clientId: "c2" }))
    expect(operationFingerprint({ ...base, clientId: "c1" })).not.toBe(operationFingerprint({ ...base, clientId: null }))
  })

  it("cualquier campo de contexto relevante cambia la huella (age/concerns/routine/climate/gender)", () => {
    const fp = operationFingerprint({ ...base, clientId: null })
    for (const [k, v] of [["age", "40"], ["concerns", "arrugas"], ["routine", "minima"], ["climate", "seco"], ["gender", "M"]] as const) {
      expect(operationFingerprint({ ...base, clientId: null, body: { ...base.body, [k]: v } })).not.toBe(fp)
    }
  })

  it("canonicalización: trim + espacios colapsados + campos vacíos omitidos", () => {
    const a = operationFingerprint({ photosHash: "h", body: { concerns: "  acne   severo " } })
    const b = operationFingerprint({ photosHash: "h", body: { concerns: "acne severo" } })
    const c = operationFingerprint({ photosHash: "h", body: { concerns: "acne severo", age: "  ", gender: "" } })
    expect(a).toBe(b)
    expect(a).toBe(c) // campos vacíos no distinguen operaciones
    expect(operationFingerprint({ photosHash: "h", body: { concerns: "ACNE" } })).not.toBe(a) // caso sensible
  })

  it("campos fuera de la whitelist NO cambian la huella (solo importa lo material)", () => {
    const fp = operationFingerprint({ photosHash: "h", body: { concerns: "acne" } })
    expect(operationFingerprint({ photosHash: "h", body: { concerns: "acne", csrfToken: "zzz", otra: "1" } })).toBe(fp)
  })

  it("fingerprintOfJob: body corrupto o sin fotos → null (jamás reuso con huella desconocida)", () => {
    expect(fingerprintOfJob({ photosHash: null, clientId: null, body: "{}" })).toBeNull()
    expect(fingerprintOfJob({ photosHash: "h", clientId: null, body: "no-json" })).toBeNull()
    expect(fingerprintOfJob({ photosHash: "h", clientId: null, body: "[1,2]" })).toBeNull()
    expect(fingerprintOfJob({ photosHash: "h", clientId: "c1", body: '{"concerns":"acne"}' })).toMatch(/^[0-9a-f]{64}$/)
    // la huella de un job coincide con la de su equivalente recalculado
    const fp = operationFingerprint({ photosHash: "h", clientId: "c1", body: { concerns: "acne" } })
    expect(fingerprintOfJob({ photosHash: "h", clientId: "c1", body: '{"concerns":"acne"}' })).toBe(fp)
  })
})

// ── F9 — Errores seguros para el usuario ────────────────────────────────

describe("safeJobError — nunca expone texto interno", () => {
  it("textos de proveedor/BD → mensaje genérico sin filtrar detalles", () => {
    expect(safeJobError("Groq: Invalid API key gsk_SECRETO")).toBe("El análisis falló. Puedes intentarlo de nuevo.")
    expect(safeJobError('PrismaClientValidationError: query failed SELECT * FROM "User"')).toBe("El análisis falló. Puedes intentarlo de nuevo.")
    expect(safeJobError("502 upstream NVIDIA error")).toBe("El análisis falló. Puedes intentarlo de nuevo.")
    for (const raw of ["Groq: Invalid API key gsk_X", "SELECT * FROM users", "ECONNREFUSED db:5432"]) {
      expect(safeJobError(raw)).not.toContain("gsk_")
      expect(safeJobError(raw)).not.toContain("SELECT")
      expect(safeJobError(raw)).not.toContain("db:5432")
    }
  })

  it("prefijos conocidos → mensaje amigable (sin el detalle crudo)", () => {
    expect(safeJobError("UNCERTAIN_DELIVERY: worker murió con NVIDIA key=abc")).toContain("interrumpió")
    expect(safeJobError("UNCERTAIN_DELIVERY: worker murió con NVIDIA key=abc")).not.toContain("NVIDIA")
    expect(safeJobError("RECOVERY_LIMIT: 3 reinicios sin IA")).toContain("falló varias veces")
    expect(safeJobError("MAX_ATTEMPTS: lease expirado con 3 intentos")).toContain("falló varias veces")
    expect(safeJobError("PERMANENT_ERROR: HTTP 401 invalid")).toContain("fotos")
    expect(safeJobError("CLEANUP_ABANDONED: PENDING >7d")).toContain("cerrado")
    expect(safeJobError("DB_ERROR: duplicate key")).toContain("guardar")
  })

  it("USAGE_LIMIT conserva el mensaje (ya es texto de usuario); null/undefined pasan tal cual", () => {
    expect(safeJobError("USAGE_LIMIT: Has alcanzado tu límite diario de 3 análisis.")).toBe("Has alcanzado tu límite diario de 3 análisis.")
    expect(safeJobError(null)).toBeNull()
    expect(safeJobError(undefined)).toBeNull()
    expect(safeJobError("")).toBe("")
  })
})

// ── Reembolso elegible ────────────────────────────────────────────────────

describe("isRefundEligible — reembolso solo en fallo terminal sin entrega", () => {
  it("FAILED sin resultado, sin análisis y sin reembolsar → elegible", () => {
    expect(isRefundEligible({ status: "FAILED", quotaRefundedAt: null, analysisId: null, result: null })).toBe(true)
  })

  it("N2 — FAILED con RESULTADO persistido sin materializar → NO reembolsable (prioridad de recuperación)", () => {
    expect(isRefundEligible({ status: "FAILED", quotaRefundedAt: null, analysisId: null, result: '{"x":1}' })).toBe(false)
  })

  it("COMPLETED/PROCESSING o reembolsado o materializado → NO elegible", () => {
    expect(isRefundEligible({ status: "COMPLETED", quotaRefundedAt: null, analysisId: null, result: "{}" })).toBe(false)
    expect(isRefundEligible({ status: "PROCESSING", quotaRefundedAt: null, analysisId: null, result: null })).toBe(false) // nunca mediante estos mecanismos
    expect(isRefundEligible({ status: "FAILED", quotaRefundedAt: new Date(), analysisId: null, result: null })).toBe(false)
    expect(isRefundEligible({ status: "FAILED", quotaRefundedAt: null, analysisId: "an1", result: "{}" })).toBe(false)
    expect(isRefundEligible({ status: "PENDING", quotaRefundedAt: null, analysisId: null, result: null })).toBe(false)
  })
})
