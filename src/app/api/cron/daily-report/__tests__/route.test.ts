import { describe, it, expect, vi } from "vitest"

const { mockCount, mockAggregate, mockTelegramAuthFindMany, mockSendTelegramMessage, mockVerifyCronSecret } =
  vi.hoisted(() => ({
    mockCount: vi.fn(),
    mockAggregate: vi.fn(),
    mockTelegramAuthFindMany: vi.fn(),
    mockSendTelegramMessage: vi.fn(),
    mockVerifyCronSecret: vi.fn()
  }))

vi.mock("@/lib/db", () => ({
  db: {
    user: { count: mockCount },
    skinAnalysis: { count: mockCount },
    transferPayment: { count: mockCount },
    contactMessage: { count: mockCount },
    payment: { aggregate: mockAggregate, count: mockCount },
    analysisJob: { count: mockCount },
    telegramAuth: { findMany: mockTelegramAuthFindMany }
  }
}))

vi.mock("@/lib/cron-auth", () => ({
  verifyCronSecret: mockVerifyCronSecret
}))

vi.mock("@/lib/telegram", () => ({
  sendTelegramMessage: mockSendTelegramMessage
}))

import { GET } from "@/app/api/cron/daily-report/route"

/**
 * El orden del Promise.all es fijo, así que en lugar de contar llamadas los
 * mocks responden según el `where` de cada consulta (independiente del orden):
 * - `status: { in: ["FAILED","ERROR"] }` ⇒ fallos de análisis (10ª consulta)
 * - `status: "failed"` ⇒ pagos fallidos (11ª consulta)
 * - resto ⇒ 0
 */
function mockCountsByWhere({ failedJobs = 0, failedPayments = 0 } = {}) {
  mockCount.mockReset()
  mockCount.mockImplementation((args: { where?: { status?: unknown } }) => {
    const where = args?.where ?? {}
    if (
      where.status &&
      typeof where.status === "object" &&
      "in" in (where.status as Record<string, unknown>) &&
      Array.isArray((where.status as { in: unknown[] }).in)
    ) {
      return Promise.resolve(failedJobs)
    }
    if (where.status === "failed") return Promise.resolve(failedPayments)
    return Promise.resolve(0)
  })
}

describe("cron daily-report (alertas proactivas)", () => {
  it("401 sin secreto de cron", async () => {
    mockVerifyCronSecret.mockReturnValue(false)
    const res = await GET(new Request("https://app.example/api/cron/daily-report"))
    expect(res.status).toBe(401)
  })

  it("sin alertas cuando los fallos están bajo los umbrales", async () => {
    mockVerifyCronSecret.mockReturnValue(true)
    mockCountsByWhere({ failedJobs: 0, failedPayments: 0 })
    mockAggregate.mockReset()
    mockAggregate.mockResolvedValue({ _sum: { amount: 12.34 } })
    mockTelegramAuthFindMany.mockResolvedValue([{ chatId: "111" }])
    mockSendTelegramMessage.mockClear().mockResolvedValue(undefined)

    const res = await GET(new Request("https://app.example/api/cron/daily-report"))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.sent).toBe(1)
    expect(data.failedJobs24h).toBe(0)
    expect(data.failedPayments24h).toBe(0)
  })

  it("incluye líneas ⚠️ cuando los fallos superan los umbrales", async () => {
    mockVerifyCronSecret.mockReturnValue(true)
    mockCountsByWhere({ failedJobs: 9, failedPayments: 3 })
    mockAggregate.mockReset()
    mockAggregate.mockResolvedValue({ _sum: { amount: 0 } })
    mockTelegramAuthFindMany.mockResolvedValue([{ chatId: "222" }])
    mockSendTelegramMessage.mockClear().mockResolvedValue(undefined)

    const res = await GET(new Request("https://app.example/api/cron/daily-report"))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.failedJobs24h).toBe(9)
    expect(data.failedPayments24h).toBe(3)
    // Se enviaron a los admins: el mensaje contiene las dos alertas
    const message = mockSendTelegramMessage.mock.calls[0]?.[1] as string
    expect(message).toContain("ALERTA")
    expect(message).toContain("análisis fallidos")
    expect(message).toContain("pagos fallidos")
  })
})
