import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const {
  mockQueryRaw,
  mockUserCount,
  mockCacheCount,
  mockRateLimitCount,
  mockAppConfigCount,
  mockGetStats,
  mockCheckPayPalDeep
} = vi.hoisted(() => ({
  mockQueryRaw: vi.fn(),
  mockUserCount: vi.fn(),
  mockCacheCount: vi.fn(),
  mockRateLimitCount: vi.fn(),
  mockAppConfigCount: vi.fn(),
  mockGetStats: vi.fn(),
  mockCheckPayPalDeep: vi.fn()
}))

vi.mock("@/lib/db", () => ({
  db: {
    $queryRaw: mockQueryRaw,
    user: { count: mockUserCount },
    cache: { count: mockCacheCount },
    rateLimit: { count: mockRateLimitCount },
    appConfig: { count: mockAppConfigCount }
  }
}))
vi.mock("@/lib/queue", () => ({ analysisQueue: { getStats: mockGetStats } }))
vi.mock("@/lib/paypal-health", () => ({ checkPayPalDeep: mockCheckPayPalDeep }))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() }
}))

import { GET } from "@/app/api/health/route"

const FAKE_SECRET = "unit-test-paypal-secret-do-not-leak"

describe("GET /api/health — diagnóstico PayPal (PHASE 2)", () => {
  let saved: Record<string, string | undefined>

  beforeEach(() => {
    vi.clearAllMocks()
    saved = {
      PAYPAL_CLIENT_ID: process.env.PAYPAL_CLIENT_ID,
      PAYPAL_CLIENT_SECRET: process.env.PAYPAL_CLIENT_SECRET,
      PAYPAL_API_URL: process.env.PAYPAL_API_URL,
      GROQ_API_KEY: process.env.GROQ_API_KEY,
      QVAPAY_APP_ID: process.env.QVAPAY_APP_ID,
      QVAPAY_APP_SECRET: process.env.QVAPAY_APP_SECRET,
      NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED: process.env.NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED,
      TROPIPAY_CLIENT_ID: process.env.TROPIPAY_CLIENT_ID,
      TROPIPAY_CLIENT_SECRET: process.env.TROPIPAY_CLIENT_SECRET,
      TROPIPAY_WEBHOOK_SECRET: process.env.TROPIPAY_WEBHOOK_SECRET,
      TROPIPAY_SERVER: process.env.TROPIPAY_SERVER,
      NEXT_PUBLIC_TROPIPAY_ENABLED: process.env.NEXT_PUBLIC_TROPIPAY_ENABLED
    }

    mockQueryRaw.mockResolvedValue([])
    mockUserCount.mockResolvedValue(1)
    mockCacheCount.mockResolvedValue(0)
    mockRateLimitCount.mockResolvedValue(0)
    mockAppConfigCount.mockResolvedValue(0)
    mockGetStats.mockResolvedValue({ pending: 0, processing: 0, failed: 0 })

    process.env.GROQ_API_KEY = "test-groq-key"
    process.env.PAYPAL_CLIENT_ID = "test-client-id"
    process.env.PAYPAL_CLIENT_SECRET = FAKE_SECRET
    process.env.PAYPAL_API_URL = "https://api-m.sandbox.paypal.com"
    // Estado QvaPay por defecto = realidad actual (pendiente de aprobación)
    delete process.env.QVAPAY_APP_ID
    delete process.env.QVAPAY_APP_SECRET
    delete process.env.NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED
    // Estado TropiPay por defecto = canal nuevo, aún sin credenciales
    delete process.env.TROPIPAY_CLIENT_ID
    delete process.env.TROPIPAY_CLIENT_SECRET
    delete process.env.TROPIPAY_WEBHOOK_SECRET
    delete process.env.TROPIPAY_SERVER
    delete process.env.NEXT_PUBLIC_TROPIPAY_ENABLED
  })

  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  it("informa sandbox/live y NO expone valores de las credenciales", async () => {
    const res = await GET()
    const body = await res.json()

    expect(body.checks.paypal.status).toBe("ok")
    expect(body.checks.paypal.detail).toContain("sandbox")
    // Jamás se imprimen valores, solo presencia + clasificación de entorno
    expect(JSON.stringify(body)).not.toContain(FAKE_SECRET)
    expect(JSON.stringify(body)).not.toContain("test-client-id")
    expect(res.status).toBe(200)
  })

  it("clasifica como live cuando no hay PAYPAL_API_URL (default de producción)", async () => {
    delete process.env.PAYPAL_API_URL

    const res = await GET()
    const body = await res.json()

    expect(body.checks.paypal.status).toBe("ok")
    expect(body.checks.paypal.detail).toContain("live")
    expect(JSON.stringify(body)).not.toContain(FAKE_SECRET)
  })

  it("degrada el health si falta una variable, listando solo el NOMBRE", async () => {
    delete process.env.PAYPAL_CLIENT_SECRET

    const res = await GET()
    const body = await res.json()

    expect(body.status).toBe("degraded")
    expect(res.status).toBe(503)
    expect(body.checks.paypal.status).toBe("degraded")
    expect(body.checks.paypal.detail).toContain("PAYPAL_CLIENT_SECRET")
    expect(body.checks.paypal.detail).toContain("sandbox")
    expect(JSON.stringify(body)).not.toContain(FAKE_SECRET)
  })

  // ── FASE C ──────────────────────────────────────────────────────────

  it("QvaPay no configurado → 'disabled' SIN degradar el health (estado esperado pendiente de aprobación)", async () => {
    const res = await GET()
    const body = await res.json()

    expect(body.checks.qvapay.status).toBe("disabled")
    expect(body.checks.qvapay.detail).toContain("QVAPAY_APP_ID")
    expect(body.checks.qvapay.detail).toContain("checkout: inactivo")
    // Estar sin QvaPay NO es una incidencia: el health global sigue ok
    expect(body.status).toBe("ok")
    expect(res.status).toBe(200)
  })

  it("QvaPay configurado → ok con estado del checkout y SIN valores de credenciales", async () => {
    process.env.QVAPAY_APP_ID = "fake-qvapay-app-id-para-test"
    process.env.QVAPAY_APP_SECRET = "fake-qvapay-secret-para-test"

    const res = await GET()
    const body = await res.json()

    expect(body.checks.qvapay.status).toBe("ok")
    expect(body.checks.qvapay.detail).toContain("Configurado")
    expect(body.checks.qvapay.detail).toContain("checkout: inactivo")
    const text = JSON.stringify(body)
    expect(text).not.toContain("fake-qvapay-app-id-para-test")
    expect(text).not.toContain("fake-qvapay-secret-para-test")
    expect(res.status).toBe(200)
  })

  // ── TropiPay (tarjeta, EUR) ──────────────────────────────────────────

  it("TropiPay no configurado → 'disabled' SIN degradar el health y avisando del entorno de desarrollo", async () => {
    const res = await GET()
    const body = await res.json()

    expect(body.checks.tropipay.status).toBe("disabled")
    expect(body.checks.tropipay.detail).toContain("TROPIPAY_CLIENT_ID")
    expect(body.checks.tropipay.detail).toContain("TROPIPAY_WEBHOOK_SECRET")
    // Sin TROPIPAY_SERVER el SDK apunta a DESARROLLO → hay que avisar
    expect(body.checks.tropipay.detail).toContain("entorno: desarrollo")
    expect(body.status).toBe("ok")
    expect(res.status).toBe(200)
  })

  it("TropiPay configurado → ok, entorno producción, checkout activo y SIN valores de credenciales", async () => {
    process.env.TROPIPAY_CLIENT_ID = "fake-tropipay-id-para-test"
    process.env.TROPIPAY_CLIENT_SECRET = "fake-tropipay-secret-para-test"
    process.env.TROPIPAY_WEBHOOK_SECRET = "fake-tropipay-webhook-secret-para-test"
    process.env.TROPIPAY_SERVER = "https://tropipay.herokuapp.com"
    process.env.NEXT_PUBLIC_TROPIPAY_ENABLED = "true"

    const res = await GET()
    const body = await res.json()

    expect(body.checks.tropipay.status).toBe("ok")
    expect(body.checks.tropipay.detail).toContain("Configurado")
    expect(body.checks.tropipay.detail).toContain("entorno: producción")
    expect(body.checks.tropipay.detail).toContain("checkout: activo")
    const text = JSON.stringify(body)
    expect(text).not.toContain("fake-tropipay-id-para-test")
    expect(text).not.toContain("fake-tropipay-secret-para-test")
    expect(text).not.toContain("fake-tropipay-webhook-secret-para-test")
    expect(res.status).toBe(200)
  })

  // ── Chequeo profundo (?deep=1) ─────────────────────────────────────────

  it("sin ?deep=1 NO hace el chequeo profundo (health barato y sin red externa)", async () => {
    const res = await GET()
    const body = await res.json()

    expect(body.checks.paypalDeep).toBeUndefined()
    expect(mockCheckPayPalDeep).not.toHaveBeenCalled()
  })

  it("?deep=1 reporta reachable y credentials_valid sin exponer secretos", async () => {
    mockCheckPayPalDeep.mockResolvedValue({
      reachable: true,
      credentials_valid: true,
      api_reachable: true,
      api_authorized: true,
      environment: "sandbox",
      latencyMs: 42
    })

    const req = { nextUrl: { searchParams: new URLSearchParams("deep=1") } } as never
    const res = await GET(req)
    const body = await res.json()

    expect(mockCheckPayPalDeep).toHaveBeenCalledTimes(1)
    expect(body.checks.paypalDeep.status).toBe("ok")
    expect(body.checks.paypalDeep.detail).toContain("reachable=true")
    expect(body.checks.paypalDeep.detail).toContain("credentials_valid=true")
    expect(body.checks.paypalDeep.detail).toContain("sandbox")
    expect(JSON.stringify(body)).not.toContain(FAKE_SECRET)
    expect(JSON.stringify(body)).not.toContain("test-client-id")
    expect(res.status).toBe(200)
  })

  // ── Identificación del build (deploys detectables) ──────────────────

  it("informa del build REAL (fecha ISO + commit), no de una constante", async () => {
    const savedCommit = process.env.RENDER_GIT_COMMIT
    process.env.RENDER_GIT_COMMIT = "abc1234def5678"

    try {
      const res = await GET()
      const body = await res.json()

      // Antes era la constante "2026-07-04-final": era imposible saber si un
      // deploy había entrado en producción (escondió 5 despliegues fallidos).
      expect(body.buildTime).not.toBe("2026-07-04-final")
      expect(body.buildTime).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/)
      expect(Number.isNaN(Date.parse(body.buildTime))).toBe(false)

      expect(body.buildCommit).toBe("abc1234def5678")
      expect(res.status).toBe(200)
    } finally {
      if (savedCommit === undefined) delete process.env.RENDER_GIT_COMMIT
      else process.env.RENDER_GIT_COMMIT = savedCommit
    }
  })

  it("sin RENDER_GIT_COMMIT → buildCommit null (no inventa un commit)", async () => {
    const savedCommit = process.env.RENDER_GIT_COMMIT
    delete process.env.RENDER_GIT_COMMIT

    try {
      const res = await GET()
      const body = await res.json()

      expect(body.buildCommit).toBeNull()
      expect(body.buildTime).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    } finally {
      if (savedCommit !== undefined) process.env.RENDER_GIT_COMMIT = savedCommit
    }
  })

  it("?deep=1 con PayPal inalcanzable → degraded y NO hay falso positivo", async () => {
    mockCheckPayPalDeep.mockResolvedValue({
      reachable: false,
      credentials_valid: false,
      api_reachable: false,
      api_authorized: false,
      environment: "sandbox",
      error: "network_error",
      latencyMs: 8000
    })

    const req = { nextUrl: { searchParams: new URLSearchParams("deep=1") } } as never
    const res = await GET(req)
    const body = await res.json()

    expect(body.checks.paypalDeep.status).toBe("degraded")
    expect(body.checks.paypalDeep.detail).toContain("reachable=false")
    expect(body.checks.paypalDeep.detail).toContain("network_error")
    expect(body.status).toBe("degraded")
    expect(res.status).toBe(503)
    expect(JSON.stringify(body)).not.toContain(FAKE_SECRET)
  })
})

describe("GET /api/health — identificación del build desplegado", () => {
  let savedCommit: string | undefined

  beforeEach(() => {
    vi.clearAllMocks()
    savedCommit = process.env.RENDER_GIT_COMMIT

    mockQueryRaw.mockResolvedValue([])
    mockUserCount.mockResolvedValue(1)
    mockCacheCount.mockResolvedValue(0)
    mockRateLimitCount.mockResolvedValue(0)
    mockAppConfigCount.mockResolvedValue(0)
    mockGetStats.mockResolvedValue({ pending: 0, processing: 0, failed: 0 })
  })

  afterEach(() => {
    if (savedCommit === undefined) delete process.env.RENDER_GIT_COMMIT
    else process.env.RENDER_GIT_COMMIT = savedCommit
  })

  it("informa una fecha REAL de build, no la constante que mentía", async () => {
    const res = await GET()
    const body = await res.json()

    // Antes era "2026-07-04-final" fijo ⇒ era imposible saber si un deploy
    // había entrado en producción (escondió 5 despliegues fallidos seguidos).
    expect(body.buildTime).not.toBe("2026-07-04-final")
    expect(typeof body.buildTime).toBe("string")
    // ISO-8601 con zona horaria explícita.
    expect(body.buildTime).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(Number.isNaN(Date.parse(body.buildTime))).toBe(false)
  })

  it("expone el commit de Render cuando existe y null cuando no", async () => {
    process.env.RENDER_GIT_COMMIT = "abc1234def5678"
    const conCommit = await (await GET()).json()
    expect(conCommit.buildCommit).toBe("abc1234def5678")

    delete process.env.RENDER_GIT_COMMIT
    const sinCommit = await (await GET()).json()
    expect(sinCommit.buildCommit).toBeNull()
  })
})
