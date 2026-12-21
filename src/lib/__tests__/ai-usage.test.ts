import { describe, it, expect, vi, beforeEach } from "vitest"

const { mockCheckRateLimit } = vi.hoisted(() => ({
  mockCheckRateLimit: vi.fn()
}))

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: mockCheckRateLimit
}))

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() }
}))

// El import dinámico dentro de maybeAlertGlobalCap no debe ejecutarse en estos
// tests de decisión (se mockea para garantizar que no toca db ni Telegram).
vi.mock("@/lib/db", () => ({ db: { telegramAuth: { findMany: vi.fn() } } }))
vi.mock("@/lib/telegram", () => ({ sendTelegramMessage: vi.fn() }))

import { consumeAiUsage } from "@/lib/ai-usage"

describe("cap de gasto de IA", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    delete process.env.AI_USER_DAILY_LIMIT
    delete process.env.AI_GLOBAL_DAILY_LIMIT
    delete process.env.AI_GLOBAL_WARN_RATIO
    // remaining alto ⇒ gasto usado bajo ⇒ no se cruza el umbral de aviso.
    // Por clave: cubeta de usuario ⇒ 200-1; cubeta global ⇒ 800-1.
    mockCheckRateLimit.mockImplementation(async (key: string) => {
      const isGlobal = key.startsWith("ai:usage:global:")
      return { allowed: true, remaining: (isGlobal ? 800 : 200) - 1 }
    })
  })

  it("usuario bajo el cap ⇒ permitido", async () => {
    const r = await consumeAiUsage("u1")
    expect(r.allowed).toBe(true)
    expect(mockCheckRateLimit).toHaveBeenCalledTimes(2) // usuario + global
    expect(mockCheckRateLimit).toHaveBeenNthCalledWith(
      1,
      expect.stringMatching(/^ai:usage:user:u1:\d{4}-\d{2}-\d{2}$/),
      200,
      24 * 60 * 60 * 1000
    )
  })

  it("cap por usuario alcanzado ⇒ bloquea con reason user_cap (sin llamar a la global)", async () => {
    mockCheckRateLimit.mockResolvedValueOnce({ allowed: false, remaining: 0 })
    const r = await consumeAiUsage("u1")
    expect(r).toEqual({ allowed: false, reason: "user_cap" })
    expect(mockCheckRateLimit).toHaveBeenCalledTimes(1)
  })

  it("cap global alcanzado ⇒ bloquea con reason global_cap", async () => {
    mockCheckRateLimit
      .mockResolvedValueOnce({ allowed: true, remaining: 99 }) // usuario OK
      .mockResolvedValueOnce({ allowed: false, remaining: 0 }) // global llena
    const r = await consumeAiUsage("u1")
    expect(r.allowed).toBe(false)
    expect(r.reason).toBe("global_cap")
  })

  it("guest (userId null) sólo consume la cubeta global", async () => {
    const r = await consumeAiUsage(null)
    expect(r.allowed).toBe(true)
    expect(mockCheckRateLimit).toHaveBeenCalledTimes(1)
    expect(mockCheckRateLimit).toHaveBeenCalledWith(
      expect.stringMatching(/^ai:usage:global:\d{4}-\d{2}-\d{2}$/),
      800,
      24 * 60 * 60 * 1000
    )
  })

  it("los límites se pueden ajustar por variables de entorno", async () => {
    process.env.AI_USER_DAILY_LIMIT = "5"
    process.env.AI_GLOBAL_DAILY_LIMIT = "50"
    await consumeAiUsage("u1")
    expect(mockCheckRateLimit).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining("ai:usage:user:u1:"),
      5,
      24 * 60 * 60 * 1000
    )
    expect(mockCheckRateLimit).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("ai:usage:global:"),
      50,
      24 * 60 * 60 * 1000
    )
  })

  it("la clave de día es UTC y estable dentro del mismo día", async () => {
    await consumeAiUsage("u1")
    await consumeAiUsage("u1")
    const first = mockCheckRateLimit.mock.calls[0][0] as string
    const second = mockCheckRateLimit.mock.calls[2][0] as string
    expect(first).toBe(second)
  })
})
