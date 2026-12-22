import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * GET /api/user/guide — "tu siguiente paso".
 *
 * Se comprueba lo importante de un endpoint de datos de usuario:
 *   - sin sesión → 401 (y no se toca la BD);
 *   - rate limit → 429;
 *   - solo se consulta el estado del usuario de la SESIÓN (no hay forma de
 *     pedir la guía de otro usuario: no acepta userId por query);
 *   - estado vacío (usuario al día) → 200 con `steps: []`, no un error;
 *   - usuario inexistente → 404.
 */

const {
  mockGetServerSession,
  mockUserFindUnique,
  mockAnalysisCount,
  mockAnalysisFindFirst,
  mockJobFindFirst,
  mockDiaryCount,
  mockCheckInCount,
  mockPostCount,
  mockChallengeCount,
  mockPaymentCount,
  mockGetUsageInfo,
  mockCheckRateLimit
} = vi.hoisted(() => ({
  mockGetServerSession: vi.fn(),
  mockUserFindUnique: vi.fn(),
  mockAnalysisCount: vi.fn(),
  mockAnalysisFindFirst: vi.fn(),
  mockJobFindFirst: vi.fn(),
  mockDiaryCount: vi.fn(),
  mockCheckInCount: vi.fn(),
  mockPostCount: vi.fn(),
  mockChallengeCount: vi.fn(),
  mockPaymentCount: vi.fn(),
  mockGetUsageInfo: vi.fn(),
  mockCheckRateLimit: vi.fn()
}))

vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/db", () => ({
  db: {
    user: { findUnique: mockUserFindUnique },
    skinAnalysis: { count: mockAnalysisCount, findFirst: mockAnalysisFindFirst },
    analysisJob: { findFirst: mockJobFindFirst },
    skinDiary: { count: mockDiaryCount },
    dailyCheckIn: { count: mockCheckInCount },
    communityPost: { count: mockPostCount },
    userChallenge: { count: mockChallengeCount },
    payment: { count: mockPaymentCount }
  }
}))
vi.mock("@/lib/usage", () => ({ getUsageInfo: mockGetUsageInfo }))
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: mockCheckRateLimit }))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() }
}))

import { GET } from "@/app/api/user/guide/route"

const DAY = 24 * 60 * 60 * 1000

function session(id = "user-session") {
  return { user: { id, email: "a@b.c", role: "USER", plan: "FREE" } }
}

describe("GET /api/user/guide", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetServerSession.mockResolvedValue(session())
    mockCheckRateLimit.mockResolvedValue({ allowed: true, remaining: 59 })
    mockUserFindUnique.mockResolvedValue({
      id: "user-session",
      plan: "FREE",
      trialEndsAt: null,
      createdAt: new Date(Date.now() - 5 * DAY),
      updatedAt: new Date()
    })
    mockAnalysisCount.mockResolvedValue(0)
    mockAnalysisFindFirst.mockResolvedValue(null)
    mockJobFindFirst.mockResolvedValue(null)
    mockDiaryCount.mockResolvedValue(0)
    mockCheckInCount.mockResolvedValue(0)
    mockPostCount.mockResolvedValue(0)
    mockChallengeCount.mockResolvedValue(0)
    mockPaymentCount.mockResolvedValue(0)
    mockGetUsageInfo.mockResolvedValue({
      plan: "FREE",
      isUnlimited: false,
      monthlyLimit: 3,
      monthlyUsed: 0,
      monthlyRemaining: 3,
      packTotal: 0,
      packRemaining: 0,
      totalRemaining: 3
    })
  })

  it("devuelve 401 sin sesión y no consulta la BD", async () => {
    mockGetServerSession.mockResolvedValue(null)

    const res = await GET()

    expect(res.status).toBe(401)
    expect(mockUserFindUnique).not.toHaveBeenCalled()
  })

  it("devuelve 429 cuando se agota el rate limit", async () => {
    mockCheckRateLimit.mockResolvedValue({ allowed: false, remaining: 0 })

    const res = await GET()

    expect(res.status).toBe(429)
    expect(mockUserFindUnique).not.toHaveBeenCalled()
  })

  it("devuelve 404 si el usuario de la sesión ya no existe", async () => {
    mockUserFindUnique.mockResolvedValue(null)

    const res = await GET()

    expect(res.status).toBe(404)
  })

  it("devuelve el paso 'primer análisis' para un usuario nuevo", async () => {
    const res = await GET()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data.steps[0].id).toBe("first_analysis")
    expect(body.data.steps[0].href).toBe("/analysis")
    expect(body.data.state.analysisCount).toBe(0)
    expect(typeof body.data.updatedAt).toBe("string")
  })

  it("estado vacío (usuario al día) → 200 con steps vacío, no un error", async () => {
    mockAnalysisCount.mockResolvedValue(4)
    mockAnalysisFindFirst.mockResolvedValue({
      id: "a4",
      createdAt: new Date(Date.now() - 2 * DAY)
    })
    mockDiaryCount.mockResolvedValue(3)

    const res = await GET()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.data.steps).toEqual([])
    expect(body.data.state.analysisCount).toBe(4)
    expect(body.data.state.hasUsedProFeature).toBe(true)
  })

  it("propone reintentar cuando el último análisis falló, con la causa", async () => {
    mockJobFindFirst.mockResolvedValue({
      id: "job-1",
      error: "ETIMEDOUT analyzing photo",
      createdAt: new Date(Date.now() - 1 * DAY),
      analysisId: null
    })

    const res = await GET()
    const body = await res.json()

    expect(body.data.steps[0].id).toBe("retry_failed_analysis")
    expect(body.data.steps[0].meta.cause).toBe("timeout")
  })

  it("solo consulta el estado del usuario de la sesión (no hay fuga entre usuarios)", async () => {
    await GET()

    expect(mockUserFindUnique).toHaveBeenCalledTimes(1)
    expect(mockUserFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "user-session" } })
    )
    expect(mockAnalysisCount).toHaveBeenCalledWith({ where: { userId: "user-session" } })
    expect(mockAnalysisFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "user-session" } })
    )
    expect(mockJobFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ userId: "user-session" }) })
    )
  })

  it("el rate limit se aplica por usuario de la sesión", async () => {
    await GET()

    expect(mockCheckRateLimit).toHaveBeenCalledWith("guide:user-session", 60, 60_000)
  })

  it("un fallo de la BD devuelve 500 controlado", async () => {
    mockUserFindUnique.mockRejectedValue(new Error("db down"))

    const res = await GET()

    expect(res.status).toBe(500)
  })
})
