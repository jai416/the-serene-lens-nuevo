import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const {
  mockQueryRaw,
  mockUserCount,
  mockCacheCount,
  mockRateLimitCount,
  mockAppConfigCount,
  mockGetStats,
} = vi.hoisted(() => ({
  mockQueryRaw: vi.fn(),
  mockUserCount: vi.fn(),
  mockCacheCount: vi.fn(),
  mockRateLimitCount: vi.fn(),
  mockAppConfigCount: vi.fn(),
  mockGetStats: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  db: {
    $queryRaw: mockQueryRaw,
    user: { count: mockUserCount },
    cache: { count: mockCacheCount },
    rateLimit: { count: mockRateLimitCount },
    appConfig: { count: mockAppConfigCount },
  },
}))
vi.mock("@/lib/queue", () => ({ analysisQueue: { getStats: mockGetStats } }))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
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
})
