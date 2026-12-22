import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * M3.5.21 — Rutas de análisis: idempotencia, propiedad de clientId, límites,
 * contrato202 y autorización de lectura (IDOR corregido). IA/servicio mockeados.
 */

const m = vi.hoisted(() => ({
  add: vi.fn(),
  getStatus: vi.fn(),
  getActive: vi.fn(),
  mockSession: vi.fn(),
  userFindUnique: vi.fn(),
  userFindFirst: vi.fn(),
  clientFindUnique: vi.fn(),
  skinAnalysisCount: vi.fn(),
  analysisJobCount: vi.fn(),
  rateAllowed: vi.fn()
}))

vi.mock("@/lib/queue", () => ({
  analysisQueue: { add: m.add, getStatus: m.getStatus, getActive: m.getActive },
  IdempotencyConflictError: class IdempotencyConflictError extends Error {
    code = "IDEMPOTENCY_CONFLICT"
    constructor() {
      super("La clave idempotente ya se usó con fotos distintas para este usuario")
      this.name = "IdempotencyConflictError"
    }
  }
}))
vi.mock("next-auth", () => ({ getServerSession: vi.fn(() => m.mockSession()) }))
vi.mock("@/lib/db", () => ({
  db: {
    user: { findUnique: m.userFindUnique, findFirst: m.userFindFirst },
    client: { findUnique: m.clientFindUnique },
    skinAnalysis: { count: m.skinAnalysisCount },
    analysisJob: { count: m.analysisJobCount }
  }
}))
vi.mock("@/lib/csrf-middleware", () => ({ validateCsrf: vi.fn(() => true) }))
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => m.rateAllowed()),
  isRedisConfigured: () => false
}))
vi.mock("@/lib/services/analysis.service", () => ({
  AnalysisService: { processGuestAnalysis: vi.fn() },
  AnalysisError: class AnalysisError extends Error {
    code: string
    constructor(msg: string, code: string) {
      super(msg)
      this.code = code
      this.name = "AnalysisError"
    }
  }
}))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  getCorrelationId: () => "test"
}))
vi.mock("@/lib/service-key", () => ({ validateServiceKey: vi.fn() }))

import { NextRequest } from "next/server"
import { validateServiceKey, type ServiceKeyIdentity } from "@/lib/service-key"
import { AnalysisService } from "@/lib/services/analysis.service"
import { logger } from "@/lib/logger"
import { POST as analyzePost } from "../route"
import { GET as queueStatusGet } from "../queue-status/route"
import { GET as activeGet } from "../active/route"

const KEY = "550e8400-e29b-41d4-a716-446655440000"

function analyzeRequest(
  opts: {
    headers?: Record<string, string>
    clientId?: string
    extra?: Record<string, string>
    withoutConsent?: boolean
  } = {}
) {
  const fd = new FormData()
  fd.append("photos", new File(["foto-de-prueba"], "p.jpg", { type: "image/jpeg" }))
  fd.append("age", "25-30")
  fd.append("gender", "femenino")
  fd.append("climate", "tropical")
  fd.append("concerns", "manchas")
  // FASE A: el consentimiento es obligatorio en el servidor; los tests
  // válidos lo envían (el caso sin consentimiento se prueba explícitamente).
  if (!opts.withoutConsent) fd.append("consentAccepted", "true")
  if (opts.clientId) fd.append("clientId", opts.clientId)
  // campos arbitrarios (tests de inyección: userId/telegramId jamás deben importar)
  if (opts.extra) for (const [k, v] of Object.entries(opts.extra)) fd.append(k, v)
  const headers: Record<string, string> = {}
  if (opts.headers) Object.assign(headers, opts.headers)
  return new Request("http://localhost/api/analyze", { method: "POST", body: fd, headers })
}

beforeEach(() => {
  vi.clearAllMocks()
  m.mockSession.mockResolvedValue({ user: { id: "u1", plan: "FREE", role: "USER" } })
  m.userFindUnique.mockResolvedValue({ id: "u1", plan: "FREE", role: "USER" })
  m.userFindFirst.mockResolvedValue(null)
  m.clientFindUnique.mockResolvedValue(null)
  m.skinAnalysisCount.mockResolvedValue(0)
  m.analysisJobCount.mockResolvedValue(0)
  m.rateAllowed.mockResolvedValue({ allowed: true, remaining: 4 })
  m.add.mockResolvedValue({ jobId: "j1", position: 1, status: "PENDING", deduped: false })
})

// ── POST /api/analyze — contrato202 + validaciones ────────────────────────

describe("POST /api/analyze — trabajo idempotente", () => {
  it("solicitud normal →202 con jobId (y la clave enviada llega a la cola)", async () => {
    const res = await analyzePost(analyzeRequest({ headers: { "idempotency-key": KEY } }) as never)
    expect(res.status).toBe(202)
    const body = await res.json()
    expect(body.status).toBe("PENDING")
    expect(body.jobId).toBe("j1")
    expect(m.add).toHaveBeenCalledWith(
      "u1",
      expect.any(Array),
      expect.any(Object),
      expect.objectContaining({ idempotencyKey: KEY })
    )
  })

  it("Idempotency-Key malformada →400 sin crear nada", async () => {
    const res = await analyzePost(analyzeRequest({ headers: { "idempotency-key": "mala!! clave" } }) as never)
    expect(res.status).toBe(400)
    expect(m.add).not.toHaveBeenCalled()
  })

  it("FASE A: sin consentAccepted →400 y no se procesa nada", async () => {
    const res = await analyzePost(analyzeRequest({ withoutConsent: true }) as never)
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error?.message).toContain("consentimiento")
    expect(m.add).not.toHaveBeenCalled()
  })

  it("clientId de OTRA esteticista →400 (propiedad validada, sin inyección)", async () => {
    m.clientFindUnique.mockResolvedValue({ estheticianId: "otra-esteticista" })
    const res = await analyzePost(analyzeRequest({ clientId: "clienta-ajena" }) as never)
    expect(res.status).toBe(400)
    expect(m.add).not.toHaveBeenCalled()
  })

  it("clientId propia → aceptada y enviada con el trabajo", async () => {
    m.clientFindUnique.mockResolvedValue({ estheticianId: "u1" })
    const res = await analyzePost(
      analyzeRequest({ clientId: "clienta-mia", headers: { "idempotency-key": KEY } }) as never
    )
    expect(res.status).toBe(202)
    expect(m.add.mock.calls[0][3]).toMatchObject({ clientId: "clienta-mia" })
  })

  it("límite diario3 (SkinAnalysis + trabajos activos) →429 sin bypass por cola", async () => {
    m.skinAnalysisCount.mockResolvedValue(2)
    m.analysisJobCount.mockResolvedValue(1) //2 +1 =3 → límite
    const res = (await analyzePost(analyzeRequest())) as never
    expect(res.status).toBe(429)
    expect(m.add).not.toHaveBeenCalled()
  })

  it("esteticista no cuenta para el límite diario (bypass existente preservado)", async () => {
    m.mockSession.mockResolvedValue({ user: { id: "u1", plan: "ESTHETICIAN", role: "USER" } })
    m.userFindUnique.mockResolvedValue({ id: "u1", plan: "ESTHETICIAN", role: "USER" })
    m.skinAnalysisCount.mockResolvedValue(50)
    const res = (await analyzePost(analyzeRequest())) as never
    expect(res.status).toBe(202)
  })

  it("misma clave repetida (dedupe en cola) →202 con el MISMO jobId", async () => {
    m.add.mockResolvedValue({ jobId: "jMismo", position: 1, status: "PENDING", deduped: true })
    const r1 = await analyzePost(analyzeRequest({ headers: { "idempotency-key": KEY } }) as never)
    const r2 = await analyzePost(analyzeRequest({ headers: { "idempotency-key": KEY } }) as never)
    expect((await r1.json()).jobId).toBe("jMismo")
    expect((await r2.json()).jobId).toBe("jMismo")
  })

  it("conflicto de clave (fotos distintas) →409 explícito", async () => {
    const { IdempotencyConflictError } = await import("@/lib/queue")
    m.add.mockRejectedValueOnce(new IdempotencyConflictError())
    const res = await analyzePost(analyzeRequest({ headers: { "idempotency-key": KEY } }) as never)
    expect(res.status).toBe(409)
  })

  it("límite de cuota (AnalysisError USAGE_LIMIT) →403", async () => {
    const { AnalysisError } = await import("@/lib/services/analysis.service")
    m.add.mockRejectedValueOnce(new AnalysisError("Has alcanzado tu límite de análisis.", "USAGE_LIMIT"))
    const res = (await analyzePost(analyzeRequest())) as never
    expect(res.status).toBe(403)
  })
})

// ── queue-status — IDOR corregido ─────────────────────────────────────────

function statusReq(jobId: string, headers?: Record<string, string>, extraQuery = "") {
  return new NextRequest(`http://localhost/api/analyze/queue-status?jobId=${jobId}${extraQuery}`, { headers }) as never
}

function activeReq(headers?: Record<string, string>) {
  return new NextRequest("http://localhost/api/analyze/active", { headers }) as never
}

describe("GET queue-status — propiedad y mismo404", () => {
  it("sin sesión →401", async () => {
    m.mockSession.mockResolvedValue(null)
    expect((await queueStatusGet(statusReq("j1"))).status).toBe(401)
  })

  it("dueño →200 con estado (y sin fotos)", async () => {
    m.getStatus.mockResolvedValue({
      status: "COMPLETED",
      position: 1,
      analysisId: "an1",
      result: { skinType: "Mixta" }
    })
    const res = await queueStatusGet(statusReq("j1"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.analysisId).toBe("an1")
    expect(JSON.stringify(body)).not.toContain("photos")
    expect(m.getStatus).toHaveBeenCalledWith("j1", "u1") // la propiedad viaja a la cola
  })

  it("job inexistente y job ajeno → EXACTAMENTE el mismo404 (sin enumeración)", async () => {
    m.getStatus.mockResolvedValueOnce(null)
    const missing = await queueStatusGet(statusReq("noexiste123"))
    m.getStatus.mockResolvedValueOnce(null) // la cola devuelve null también para ajeno
    const foreign = await queueStatusGet(statusReq("jDeOtro"))
    expect(missing.status).toBe(404)
    expect(foreign.status).toBe(404)
    expect(await missing.json()).toEqual(await foreign.json())
  })
})

// ── GET /active — restauración tras recarga ───────────────────────────────

describe("GET /api/analyze/active — solo trabajos propios", () => {
  it("sin sesión →401", async () => {
    m.mockSession.mockResolvedValue(null)
    expect((await activeGet(activeReq())).status).toBe(401)
  })

  it("trabajo reciente →200 (para restaurar la UI)", async () => {
    m.getActive.mockResolvedValue({
      jobId: "j7",
      status: "PROCESSING",
      analysisId: null,
      error: null,
      createdAt: new Date()
    })
    const res = await activeGet(activeReq())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.jobId).toBe("j7")
    expect(m.getActive).toHaveBeenCalledWith("u1") // alcance por usuario en la cola
  })

  it("sin trabajos →404", async () => {
    m.getActive.mockResolvedValue(null)
    expect((await activeGet(activeReq())).status).toBe(404)
  })
})

// ── G3 — rama ServiceKey en POST /api/analyze ─────────────────────────────

const SK_TOKEN = `gsk_v1_${"a".repeat(12)}_${"b".repeat(64)}` // ficticia, generada en el test
const SK_BEARER = `Bearer ${SK_TOKEN}`

function skIdentity(over: Partial<ServiceKeyIdentity> = {}): ServiceKeyIdentity {
  const base: ServiceKeyIdentity = {
    kind: "serviceKey",
    keyId: "sk_test_1",
    userId: "owner-1",
    scopes: ["analyze:write"],
    keyPrefix: "gsk_v1_abcdef012345"
  }
  return { ...base, ...over }
}

describe("POST /api/analyze — rama ServiceKey (G3)", () => {
  it("ServiceKey válida + analyze:write →202 con el DUEÑO del registro (queue.add única)", async () => {
    m.mockSession.mockResolvedValue(null) // sin sesión: solo ServiceKey
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity())
    m.userFindUnique.mockResolvedValue({ id: "owner-1", plan: "PREMIUM", role: "USER" })

    const res = await analyzePost(
      analyzeRequest({ headers: { authorization: SK_BEARER, "idempotency-key": KEY } }) as never
    )
    expect(res.status).toBe(202)
    expect(validateServiceKey).toHaveBeenCalledWith(SK_TOKEN) // token crudo, sin "Bearer " ni header completo
    expect(m.userFindUnique).toHaveBeenCalledWith({
      where: { id: "owner-1" }, // identidad SIEMPRE del registro persistido
      select: { id: true, plan: true, role: true }
    })
    expect(m.add).toHaveBeenCalledTimes(1) // único flujo de cola durable
    expect(m.add).toHaveBeenCalledWith(
      "owner-1",
      expect.any(Array),
      expect.any(Object),
      expect.objectContaining({ idempotencyKey: KEY })
    )
    const body = await res.json()
    expect(body).toMatchObject({ success: true, status: "PENDING", jobId: "j1", position: 1, deduped: false })
  })

  it("scope analyze:write ausente (o scope parecido) →403 genérico sin crear nada", async () => {
    m.mockSession.mockResolvedValue(null)
    for (const scopes of [["analyze:read"], ["analyze:writeall"], []]) {
      vi.mocked(validateServiceKey).mockResolvedValue(skIdentity({ scopes }))
      const res = await analyzePost(analyzeRequest({ headers: { authorization: SK_BEARER } }) as never)
      expect(res.status).toBe(403)
    }
    expect(m.add).not.toHaveBeenCalled()
  })

  it("malformada/inexistente/revocada/expirada →401 idéntico (sin revelar el motivo)", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(null) // el núcleo (G2) distingue; la rama no
    const bodies: string[] = []
    for (const token of [
      "basura",
      `gsk_v1_${"0".repeat(12)}_${"1".repeat(64)}`,
      "gsk_v1_revocada",
      "gsk_v1_expirada"
    ]) {
      const res = await analyzePost(analyzeRequest({ headers: { authorization: `Bearer ${token}` } }) as never)
      expect(res.status).toBe(401)
      bodies.push(JSON.stringify(await res.json()))
    }
    expect(new Set(bodies).size).toBe(1) // respuesta EXACTAMENTE igual en todos los casos
    expect(bodies[0]).not.toMatch(/revoc|expir|malform|inexist|format/i)
    expect(m.add).not.toHaveBeenCalled()
  })

  it("Authorization Bearer con formato incorrecto →401 (se valida el token crudo)", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(null)
    const res = await analyzePost(analyzeRequest({ headers: { authorization: "Bearer no-una-clave" } }) as never)
    expect(res.status).toBe(401)
    expect(validateServiceKey).toHaveBeenCalledWith("no-una-clave")
    expect(m.add).not.toHaveBeenCalled()
  })

  it("sesión + ServiceKey →400 explícito (SIN validar ni fallback silencioso)", async () => {
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity()) // ni siquiera debe invocarse
    const res = await analyzePost(analyzeRequest({ headers: { authorization: SK_BEARER } }) as never) // beforeEach deja sesión activa
    expect(res.status).toBe(400)
    expect(validateServiceKey).not.toHaveBeenCalled()
    expect(m.add).not.toHaveBeenCalled()
  })

  it("ServiceKey + x-api-key →400 explícito (sin fallback al heredado)", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity())
    const res = await analyzePost(
      analyzeRequest({ headers: { authorization: SK_BEARER, "x-api-key": "secreto-heredado" } }) as never
    )
    expect(res.status).toBe(400)
    expect(validateServiceKey).not.toHaveBeenCalled()
    expect(m.add).not.toHaveBeenCalled()
  })

  it("userId/telegramId inyectados en el body se IGNORAN (identidad solo de la fila)", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity())
    m.userFindUnique.mockResolvedValue({ id: "owner-1", plan: "PREMIUM", role: "USER" })

    const res = await analyzePost(
      analyzeRequest({
        headers: { authorization: SK_BEARER },
        extra: { userId: "atacante-9", telegramId: "999999" }
      }) as never
    )
    expect(res.status).toBe(202)
    expect(m.add.mock.calls[0][0]).toBe("owner-1") // propietario = registro persistido
    const jobBody = m.add.mock.calls[0][2] as Record<string, unknown>
    expect(jobBody).not.toHaveProperty("userId") // la allowlist jamás los pasa a la cola
    expect(jobBody).not.toHaveProperty("telegramId")
    expect(JSON.stringify(await res.json())).not.toContain("atacante-9")
  })

  it("error interno de validación (validateServiceKey lanza) →401 fail-closed", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockRejectedValue(new Error("caída de PG: detalle interno"))
    const res = await analyzePost(analyzeRequest({ headers: { authorization: SK_BEARER } }) as never)
    expect(res.status).toBe(401)
    expect(m.add).not.toHaveBeenCalled()
  })

  it("BD caída al buscar el propietario →500 genérico (sin identidad ni detalle)", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity())
    m.userFindUnique.mockRejectedValue(new Error("connection refused 10.0.0.5:5432"))
    const res = await analyzePost(analyzeRequest({ headers: { authorization: SK_BEARER } }) as never)
    expect(res.status).toBe(500)
    const text = JSON.stringify(await res.json())
    expect(text).not.toContain("5432")
    expect(text).not.toContain("connection refused")
    expect(m.add).not.toHaveBeenCalled()
  })

  it("logs: metadatos serviceKeyId/Prefix; NUNCA el token ni el header Authorization", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity())
    m.userFindUnique.mockResolvedValue({ id: "owner-1", plan: "PREMIUM", role: "USER" })

    const res = await analyzePost(analyzeRequest({ headers: { authorization: SK_BEARER } }) as never)
    expect(res.status).toBe(202)
    const allLogs = JSON.stringify([
      ...vi.mocked(logger.info).mock.calls,
      ...vi.mocked(logger.warn).mock.calls,
      ...vi.mocked(logger.error).mock.calls,
      ...vi.mocked(logger.debug).mock.calls
    ])
    expect(allLogs).toContain("sk_test_1") // metadato de auditoría presente
    expect(allLogs).toContain("gsk_v1_abcdef012345")
    expect(allLogs).not.toContain(SK_TOKEN)
    expect(allLogs).not.toContain("Bearer")
    const text = JSON.stringify(await res.json())
    expect(text).not.toContain(SK_TOKEN)
    expect(text).not.toContain("Bearer")
  })
})

// ── G3 — compatibilidad de los flujos existentes ──────────────────────────

describe("POST /api/analyze — compatibilidad de los3 flujos (G3)", () => {
  it("sesión + CSRF →202 sin invocar validateServiceKey (flujo intacto)", async () => {
    const res = await analyzePost(analyzeRequest({ headers: { "idempotency-key": KEY } }) as never)
    expect(res.status).toBe(202)
    expect(validateServiceKey).not.toHaveBeenCalled()
    expect(m.add).toHaveBeenCalledTimes(1)
    expect(m.add).toHaveBeenCalledWith(
      "u1",
      expect.any(Array),
      expect.any(Object),
      expect.objectContaining({ idempotencyKey: KEY })
    )
  })

  it("x-api-key heredada: multipart parseable SIN telegramId →401 (defecto multipart→500 corregido, sin validar ServiceKey ni encolar)", async () => {
    m.mockSession.mockResolvedValue(null)
    const prev = process.env.TELEGRAM_BOT_SECRET_TOKEN
    process.env.TELEGRAM_BOT_SECRET_TOKEN = "legacy-test-token"
    try {
      const res = await analyzePost(analyzeRequest({ headers: { "x-api-key": "legacy-test-token" } }) as never)
      // El defecto 500 (json() lanzando sobre multipart) fue corregido con
      // autorización del dueño: el multipart es parseable y sin telegramId
      // el resultado es el 401 de autenticación incompleta.
      expect(res.status).toBe(401)
      expect(validateServiceKey).not.toHaveBeenCalled()
      expect(m.add).not.toHaveBeenCalled()
      expect(AnalysisService.processGuestAnalysis).not.toHaveBeenCalled()
    } finally {
      if (prev === undefined) delete process.env.TELEGRAM_BOT_SECRET_TOKEN
      else process.env.TELEGRAM_BOT_SECRET_TOKEN = prev
    }
  })

  it("x-api-key heredada: multipart CON telegramId → usuario de Telegram resuelto y flujo continúa (ya no 500)", async () => {
    m.mockSession.mockResolvedValue(null)
    m.userFindFirst.mockResolvedValue({ id: "u2", plan: "PREMIUM", role: "USER" })
    const prev = process.env.TELEGRAM_BOT_SECRET_TOKEN
    process.env.TELEGRAM_BOT_SECRET_TOKEN = "legacy-test-token"
    try {
      const res = await analyzePost(
        analyzeRequest({ headers: { "x-api-key": "legacy-test-token" }, extra: { telegramId: "123456" } }) as never
      )
      expect(res.status).toBe(202)
      expect(m.userFindFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { telegramId: "123456" } }))
      expect(m.add.mock.calls[0][0]).toBe("u2")
    } finally {
      if (prev === undefined) delete process.env.TELEGRAM_BOT_SECRET_TOKEN
      else process.env.TELEGRAM_BOT_SECRET_TOKEN = prev
    }
  })

  it("x-api-key heredada: JSON con telegramId → usuario resuelto pero el análisis exige multipart →400 (no 500)", async () => {
    m.mockSession.mockResolvedValue(null)
    m.userFindFirst.mockResolvedValue({ id: "u2", plan: "PREMIUM", role: "USER" })
    const prev = process.env.TELEGRAM_BOT_SECRET_TOKEN
    process.env.TELEGRAM_BOT_SECRET_TOKEN = "legacy-test-token"
    try {
      const req = new Request("http://localhost/api/analyze", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": "legacy-test-token" },
        body: JSON.stringify({ telegramId: "123456" })
      })
      const res = await analyzePost(req as never)
      expect(res.status).toBe(400)
      const text = JSON.stringify(await res.json())
      expect(text).toContain("Formato de petición inválido")
      expect(m.add).not.toHaveBeenCalled()
    } finally {
      if (prev === undefined) delete process.env.TELEGRAM_BOT_SECRET_TOKEN
      else process.env.TELEGRAM_BOT_SECRET_TOKEN = prev
    }
  })

  it("x-api-key heredada: cuerpo no parseable →400 'Cuerpo inválido' (no 500)", async () => {
    m.mockSession.mockResolvedValue(null)
    const prev = process.env.TELEGRAM_BOT_SECRET_TOKEN
    process.env.TELEGRAM_BOT_SECRET_TOKEN = "legacy-test-token"
    try {
      const req = new Request("http://localhost/api/analyze", {
        method: "POST",
        headers: { "content-type": "text/plain", "x-api-key": "legacy-test-token" },
        body: "no-es-json-ni-multipart"
      })
      const res = await analyzePost(req as never)
      expect(res.status).toBe(400)
      const text = JSON.stringify(await res.json())
      expect(text).toContain("Cuerpo inválido")
      expect(m.add).not.toHaveBeenCalled()
    } finally {
      if (prev === undefined) delete process.env.TELEGRAM_BOT_SECRET_TOKEN
      else process.env.TELEGRAM_BOT_SECRET_TOKEN = prev
    }
  })

  it("guest sin credenciales →200 {data.guest:true} con processGuestAnalysis (sin ServiceKey)", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(AnalysisService.processGuestAnalysis).mockResolvedValue({ result: { skinType: "Mixta" } } as never)
    const res = await analyzePost(analyzeRequest() as never)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.guest).toBe(true)
    expect(validateServiceKey).not.toHaveBeenCalled()
    expect(m.add).not.toHaveBeenCalled()
    expect(AnalysisService.processGuestAnalysis).toHaveBeenCalledTimes(1)
  })

  it("cola durable única: sesión y ServiceKey usan analysisQueue.add (sin cola paralela)", async () => {
    await analyzePost(analyzeRequest({ headers: { "idempotency-key": KEY } }) as never)
    expect(m.add).toHaveBeenCalledTimes(1)
    expect(m.add.mock.calls[0][0]).toBe("u1")

    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity())
    m.userFindUnique.mockResolvedValue({ id: "owner-1", plan: "PREMIUM", role: "USER" })
    await analyzePost(analyzeRequest({ headers: { authorization: SK_BEARER } }) as never)
    expect(m.add).toHaveBeenCalledTimes(2)
    expect(m.add.mock.calls[1][0]).toBe("owner-1") // cada rama, su propietario
  })
})

// ── G4 — ServiceKey de LECTURA en queue-status ────────────────────────────

describe("GET queue-status — ServiceKey (G4)", () => {
  it("ServiceKey válida + analyze:read →200 con estado del PROPIETARIO", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity({ scopes: ["analyze:read"] }))
    m.getStatus.mockResolvedValue({
      status: "COMPLETED",
      position: 1,
      analysisId: "an1",
      result: { skinType: "Mixta" }
    })

    const res = await queueStatusGet(statusReq("j1", { authorization: SK_BEARER }))
    expect(res.status).toBe(200)
    expect(validateServiceKey).toHaveBeenCalledWith(SK_TOKEN)
    expect(m.getStatus).toHaveBeenCalledWith("j1", "owner-1") // propietario del REGISTRO
    const body = await res.json()
    expect(body.data.analysisId).toBe("an1")
    expect(JSON.stringify(body)).not.toContain("photos")
  })

  it("ServiceKey SOLO analyze:write →403 (write NO concede lectura)", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity({ scopes: ["analyze:write"] }))
    const res = await queueStatusGet(statusReq("j1", { authorization: SK_BEARER }))
    expect(res.status).toBe(403)
    expect(m.getStatus).not.toHaveBeenCalled()
  })

  it("malformada/inexistente/revocada/expirada →401 idéntico (sin revelar el motivo)", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(null) // el núcleo (G2) distingue; la rama no
    const bodies: string[] = []
    for (const token of [
      "basura",
      `gsk_v1_${"0".repeat(12)}_${"1".repeat(64)}`,
      "gsk_v1_revocada",
      "gsk_v1_expirada"
    ]) {
      const res = await queueStatusGet(statusReq("j1", { authorization: `Bearer ${token}` }))
      expect(res.status).toBe(401)
      bodies.push(JSON.stringify(await res.json()))
    }
    expect(new Set(bodies).size).toBe(1)
    expect(bodies[0]).not.toMatch(/revoc|expir|malform|inexist|format/i)
    expect(m.getStatus).not.toHaveBeenCalled()
  })

  it("trabajo ajeno e inexistente → EXACTAMENTE el mismo404 (vía getStatus con el dueño)", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity({ scopes: ["analyze:read"] }))
    m.getStatus.mockResolvedValue(null) // la cola devuelve null también para ajeno
    const foreign = await queueStatusGet(statusReq("jDeOtro", { authorization: SK_BEARER }))
    const missing = await queueStatusGet(statusReq("noexiste123", { authorization: SK_BEARER }))
    expect(foreign.status).toBe(404)
    expect(missing.status).toBe(404)
    expect(await foreign.json()).toEqual(await missing.json())
    // el filtro de propiedad sigue delegado en getStatus(jobId, userId)
    expect(m.getStatus).toHaveBeenNthCalledWith(1, "jDeOtro", "owner-1")
    expect(m.getStatus).toHaveBeenNthCalledWith(2, "noexiste123", "owner-1")
  })

  it("inyección de userId por query → ignorada (siempre el propietario del registro)", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity({ scopes: ["analyze:read"] }))
    m.getStatus.mockResolvedValue({ status: "PENDING", position: 2 })
    const res = await queueStatusGet(statusReq("j1", { authorization: SK_BEARER }, "&userId=atacante-9"))
    expect(res.status).toBe(200)
    expect(m.getStatus).toHaveBeenCalledWith("j1", "owner-1")
    expect(m.getStatus).not.toHaveBeenCalledWith("j1", "atacante-9")
  })

  it("sesión + ServiceKey →400 explícito SIN validar (sin fallback)", async () => {
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity())
    const res = await queueStatusGet(statusReq("j1", { authorization: SK_BEARER })) // beforeEach deja sesión
    expect(res.status).toBe(400)
    expect(validateServiceKey).not.toHaveBeenCalled()
    expect(m.getStatus).not.toHaveBeenCalled()
  })

  it("ServiceKey + x-api-key →400 explícito SIN validar (sin fallback al heredado)", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity())
    const res = await queueStatusGet(statusReq("j1", { authorization: SK_BEARER, "x-api-key": "secreto-heredado" }))
    expect(res.status).toBe(400)
    expect(validateServiceKey).not.toHaveBeenCalled()
    expect(m.getStatus).not.toHaveBeenCalled()
  })

  it("logs: metadatos serviceKeyId/Prefix; NUNCA token, header ni hash", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity({ scopes: ["analyze:read"] }))
    m.getStatus.mockResolvedValue({ status: "PENDING", position: 1 })
    const res = await queueStatusGet(statusReq("j1", { authorization: SK_BEARER }))
    expect(res.status).toBe(200)
    const allLogs = JSON.stringify([
      ...vi.mocked(logger.info).mock.calls,
      ...vi.mocked(logger.warn).mock.calls,
      ...vi.mocked(logger.error).mock.calls,
      ...vi.mocked(logger.debug).mock.calls
    ])
    expect(allLogs).toContain("sk_test_1")
    expect(allLogs).toContain("gsk_v1_abcdef012345")
    expect(allLogs).toContain("owner-1")
    expect(allLogs).not.toContain(SK_TOKEN)
    expect(allLogs).not.toContain("Bearer")
    expect(allLogs).not.toContain("keyHash")
    expect(JSON.stringify(await res.json())).not.toContain(SK_TOKEN)
  })

  it("compatibilidad: sesión continúa el polling →200 sin invocar validateServiceKey", async () => {
    m.getStatus.mockResolvedValue({ status: "PROCESSING", position: 1 })
    const res = await queueStatusGet(statusReq("j1"))
    expect(res.status).toBe(200)
    expect(validateServiceKey).not.toHaveBeenCalled()
    expect(m.getStatus).toHaveBeenCalledWith("j1", "u1") // contrato de sesión intacto
  })
})

// ── G4 — ServiceKey de LECTURA en active ──────────────────────────────────

describe("GET active — ServiceKey (G4)", () => {
  it("ServiceKey válida + analyze:read →200 con el trabajo del PROPIETARIO", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity({ scopes: ["analyze:read"] }))
    m.getActive.mockResolvedValue({
      jobId: "j7",
      status: "PROCESSING",
      analysisId: null,
      error: null,
      createdAt: new Date()
    })

    const res = await activeGet(activeReq({ authorization: SK_BEARER }))
    expect(res.status).toBe(200)
    expect(validateServiceKey).toHaveBeenCalledWith(SK_TOKEN)
    expect(m.getActive).toHaveBeenCalledTimes(1)
    expect(m.getActive).toHaveBeenCalledWith("owner-1") // SIEMPRE el dueño del registro
    const body = await res.json()
    expect(body.data.jobId).toBe("j7")
  })

  it("ServiceKey SOLO analyze:write →403 (write NO concede lectura)", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity({ scopes: ["analyze:write"] }))
    const res = await activeGet(activeReq({ authorization: SK_BEARER }))
    expect(res.status).toBe(403)
    expect(m.getActive).not.toHaveBeenCalled()
  })

  it("clave inválida →401 genérico (sin consultar la cola)", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(null)
    const res = await activeGet(activeReq({ authorization: SK_BEARER }))
    expect(res.status).toBe(401)
    expect(m.getActive).not.toHaveBeenCalled()
  })

  it("nunca devuelve trabajos ajenos: solo se consulta por el propietario del registro", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity({ userId: "duena-2", scopes: ["analyze:read"] }))
    m.getActive.mockResolvedValue({
      jobId: "jDeDuena2",
      status: "COMPLETED",
      analysisId: "an2",
      error: null,
      createdAt: new Date()
    })
    const res = await activeGet(activeReq({ authorization: SK_BEARER }))
    expect(res.status).toBe(200)
    expect(m.getActive).toHaveBeenCalledTimes(1)
    expect(m.getActive).toHaveBeenCalledWith("duena-2") // filtro de dueño en getActive(userId)
    const text = JSON.stringify(await res.json())
    expect(text).not.toContain("u1") // jamás datos de otro usuario
  })

  it("sesión + ServiceKey →400 explícito SIN validar (sin fallback)", async () => {
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity())
    const res = await activeGet(activeReq({ authorization: SK_BEARER })) // beforeEach deja sesión
    expect(res.status).toBe(400)
    expect(validateServiceKey).not.toHaveBeenCalled()
    expect(m.getActive).not.toHaveBeenCalled()
  })

  it("ServiceKey + x-api-key →400 explícito SIN validar (sin fallback al heredado)", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity())
    const res = await activeGet(activeReq({ authorization: SK_BEARER, "x-api-key": "secreto-heredado" }))
    expect(res.status).toBe(400)
    expect(validateServiceKey).not.toHaveBeenCalled()
    expect(m.getActive).not.toHaveBeenCalled()
  })

  it("compatibilidad: sesión continúa el polling →200 sin invocar validateServiceKey", async () => {
    m.getActive.mockResolvedValue({
      jobId: "j7",
      status: "PROCESSING",
      analysisId: null,
      error: null,
      createdAt: new Date()
    })
    const res = await activeGet(activeReq())
    expect(res.status).toBe(200)
    expect(validateServiceKey).not.toHaveBeenCalled()
    expect(m.getActive).toHaveBeenCalledWith("u1") // contrato de sesión intacto
  })
})

// ── G5 — matriz de permisos combinada (§3) ────────────────────────────────

describe("G5 — matriz de permisos combinada", () => {
  it("ServiceKey con AMBOS scopes → crea (202), lee estado (200) y activos (200) con la MISMA clave", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity({ scopes: ["analyze:read", "analyze:write"] }))
    m.userFindUnique.mockResolvedValue({ id: "owner-1", plan: "PREMIUM", role: "USER" })
    m.getStatus.mockResolvedValue({ status: "PENDING", position: 1 })
    m.getActive.mockResolvedValue({
      jobId: "j1",
      status: "PENDING",
      analysisId: null,
      error: null,
      createdAt: new Date()
    })

    const post = await analyzePost(analyzeRequest({ headers: { authorization: SK_BEARER } }) as never)
    const status = await queueStatusGet(statusReq("j1", { authorization: SK_BEARER }))
    const active = await activeGet(activeReq({ authorization: SK_BEARER }))

    expect(post.status).toBe(202)
    expect(status.status).toBe(200)
    expect(active.status).toBe(200)
    expect(m.add.mock.calls[0][0]).toBe("owner-1")
    expect(m.getStatus).toHaveBeenCalledWith("j1", "owner-1")
    expect(m.getActive).toHaveBeenCalledWith("owner-1")
  })

  it("ServiceKey SIN scopes → sin acceso en NINGUNA ruta de lectura (403, sin consultar la cola)", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity({ scopes: [] }))
    expect((await queueStatusGet(statusReq("j1", { authorization: SK_BEARER }))).status).toBe(403)
    expect((await activeGet(activeReq({ authorization: SK_BEARER }))).status).toBe(403)
    expect(m.getStatus).not.toHaveBeenCalled()
    expect(m.getActive).not.toHaveBeenCalled()
    // (la creación con [] →403 ya está cubierta en el bucle de scopes de G3)
  })

  it("x-api-key heredada SOLA en lectura →401 (sin acceso nuevo del mecanismo heredado)", async () => {
    m.mockSession.mockResolvedValue(null)
    expect((await queueStatusGet(statusReq("j1", { "x-api-key": "legacy" }))).status).toBe(401)
    expect((await activeGet(activeReq({ "x-api-key": "legacy" }))).status).toBe(401)
    expect(m.getStatus).not.toHaveBeenCalled()
    expect(m.getActive).not.toHaveBeenCalled()
  })
})

// ── G5 — ciclo de vida e2e en las3 rutas integradas (§4) ──────────────────

describe("G5 — ciclo de vida: una clave a través de las3 rutas", () => {
  it("crear → leer estado → leer activos → REVOCAR → las3 rutas rechazan (re-valida en cada petición, sin caché)", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity({ scopes: ["analyze:read", "analyze:write"] }))
    m.userFindUnique.mockResolvedValue({ id: "owner-1", plan: "PREMIUM", role: "USER" })
    m.getStatus.mockResolvedValue({ status: "PENDING", position: 1 })
    m.getActive.mockResolvedValue({
      jobId: "j1",
      status: "PENDING",
      analysisId: null,
      error: null,
      createdAt: new Date()
    })

    //4-6 · creación y consulta con la clave válida
    expect((await analyzePost(analyzeRequest({ headers: { authorization: SK_BEARER } }) as never)).status).toBe(202)
    expect((await queueStatusGet(statusReq("j1", { authorization: SK_BEARER }))).status).toBe(200)
    expect((await activeGet(activeReq({ authorization: SK_BEARER }))).status).toBe(200)
    expect(validateServiceKey).toHaveBeenCalledTimes(3) // una validación POR petición (nada cacheado)
    expect(m.add).toHaveBeenCalledTimes(1)
    expect(m.getStatus).toHaveBeenCalledTimes(1)
    expect(m.getActive).toHaveBeenCalledTimes(1)

    //7-10 · revocación confirmada → rechazo INMEDIATO en todas las rutas
    vi.mocked(validateServiceKey).mockResolvedValue(null)
    expect((await analyzePost(analyzeRequest({ headers: { authorization: SK_BEARER } }) as never)).status).toBe(401)
    expect((await queueStatusGet(statusReq("j1", { authorization: SK_BEARER }))).status).toBe(401)
    expect((await activeGet(activeReq({ authorization: SK_BEARER }))).status).toBe(401)
    expect(validateServiceKey).toHaveBeenCalledTimes(6) // volvió a validar en las3: sin caché de auth
    expect(m.add).toHaveBeenCalledTimes(1) // ninguna creación tras la revocación
    expect(m.getStatus).toHaveBeenCalledTimes(1)
    expect(m.getActive).toHaveBeenCalledTimes(1)
  })
})

// ── G5 — aislamiento y no elevación (§5) ──────────────────────────────────

describe("G5 — aislamiento y no elevación de permisos", () => {
  it("scopes/telegramId por query o cabecera NO elevan permisos ni cambian la identidad", async () => {
    m.mockSession.mockResolvedValue(null)
    // clave SOLO write intenta elevar a lectura por parámetros y cabeceras → sigue sin acceso
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity({ scopes: ["analyze:write"] }))
    const elevada = await queueStatusGet(
      statusReq("j1", { authorization: SK_BEARER, "x-scopes": "analyze:read" }, "&scopes=analyze:read&telegramId=999")
    )
    expect(elevada.status).toBe(403)
    expect(m.getStatus).not.toHaveBeenCalled()

    // clave read con telegramId en query → identidad SIEMPRE la del registro
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity({ scopes: ["analyze:read"] }))
    m.getStatus.mockResolvedValue({ status: "PENDING", position: 1 })
    const res = await queueStatusGet(statusReq("j1", { authorization: SK_BEARER }, "&telegramId=999&userId=atacante-9"))
    expect(res.status).toBe(200)
    expect(m.getStatus).toHaveBeenCalledWith("j1", "owner-1")
    expect(m.getStatus).not.toHaveBeenCalledWith("j1", "atacante-9")
  })
})

// ── G5 — concurrencia y robustez (§6) ─────────────────────────────────────

describe("G5 — concurrencia y robustez", () => {
  it("dos peticiones concurrentes con la MISMA clave → ambas200, mismo propietario, re-validando cada una", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity({ scopes: ["analyze:read"] }))
    m.getStatus.mockResolvedValue({ status: "PENDING", position: 1 })

    const [r1, r2] = await Promise.all([
      queueStatusGet(statusReq("job-similar", { authorization: SK_BEARER })),
      queueStatusGet(statusReq("job-similar", { authorization: SK_BEARER }))
    ])
    expect(r1.status).toBe(200)
    expect(r2.status).toBe(200)
    expect(validateServiceKey).toHaveBeenCalledTimes(2) // sin caché compartida
    for (const call of m.getStatus.mock.calls) expect(call[1]).toBe("owner-1")
  })

  it("claves DISTINTAS del mismo propietario en paralelo → misma dueña en ambas rutas, sin interferencia", async () => {
    m.mockSession.mockResolvedValue(null)
    const otra = `gsk_v1_${"9".repeat(12)}_${"8".repeat(64)}`
    vi.mocked(validateServiceKey).mockImplementation(async (t) =>
      t === SK_TOKEN || t === otra ? skIdentity({ scopes: ["analyze:read", "analyze:write"] }) : null
    )
    m.getStatus.mockResolvedValue({ status: "PENDING", position: 1 })
    m.getActive.mockResolvedValue({
      jobId: "j1",
      status: "PENDING",
      analysisId: null,
      error: null,
      createdAt: new Date()
    })

    const [rs, ra] = await Promise.all([
      queueStatusGet(statusReq("jA", { authorization: SK_BEARER })),
      activeGet(activeReq({ authorization: `Bearer ${otra}` }))
    ])
    expect(rs.status).toBe(200)
    expect(ra.status).toBe(200)
    expect(m.getStatus).toHaveBeenCalledWith("jA", "owner-1")
    expect(m.getActive).toHaveBeenCalledWith("owner-1")
  })

  it("propietarios DISTINTOS con jobIds similares en paralelo → SIN cruce de acceso", async () => {
    m.mockSession.mockResolvedValue(null)
    const TOKEN_A = `gsk_v1_${"e".repeat(12)}_${"1".repeat(64)}`
    const TOKEN_B = `gsk_v1_${"f".repeat(12)}_${"2".repeat(64)}`
    vi.mocked(validateServiceKey).mockImplementation(async (t) => {
      if (t === TOKEN_A) return skIdentity({ scopes: ["analyze:read"], userId: "owner-A" })
      if (t === TOKEN_B) return skIdentity({ scopes: ["analyze:read"], userId: "owner-B" })
      return null
    })
    m.getStatus.mockResolvedValue({ status: "PENDING", position: 1 })

    const [ra, rb] = await Promise.all([
      queueStatusGet(statusReq("job-similar", { authorization: `Bearer ${TOKEN_A}` })),
      queueStatusGet(statusReq("job-similar", { authorization: `Bearer ${TOKEN_B}` }))
    ])
    expect(ra.status).toBe(200)
    expect(rb.status).toBe(200)
    const owners = m.getStatus.mock.calls.map((c) => c[1])
    expect(owners).toContain("owner-A")
    expect(owners).toContain("owner-B")
    // cada consulta lleva SOLO el userId de su propia identidad (el filtro de dueño es por fila)
  })

  it("dedupe: dos POSTs concurrentes con la misma Idempotency-Key → mismo jobId (flujo único de cola)", async () => {
    m.add.mockResolvedValue({ jobId: "jMismo", position: 1, status: "PENDING", deduped: true })
    const [r1, r2] = await Promise.all([
      analyzePost(analyzeRequest({ headers: { "idempotency-key": KEY } }) as never),
      analyzePost(analyzeRequest({ headers: { "idempotency-key": KEY } }) as never)
    ])
    expect((await r1.json()).jobId).toBe("jMismo")
    expect((await r2.json()).jobId).toBe("jMismo")
    for (const call of m.add.mock.calls) expect(call[0]).toBe("u1") // mismo dueño, sin doble cobro cruzado
  })

  it("fallo de PostgreSQL al consultar estado →500 genérico sin filtrar detalles", async () => {
    m.mockSession.mockResolvedValue(null)
    vi.mocked(validateServiceKey).mockResolvedValue(skIdentity({ scopes: ["analyze:read"] }))
    m.getStatus.mockRejectedValue(new Error("pg down en10.0.0.5:5432"))
    const res = await queueStatusGet(statusReq("j1", { authorization: SK_BEARER }))
    expect(res.status).toBe(500)
    const text = JSON.stringify(await res.json())
    expect(text).not.toContain("5432")
    expect(text).not.toContain("pg down")
  })
})
