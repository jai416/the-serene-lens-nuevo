import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * Tests del endpoint de verificación de email (fix 10).
 * POST /api/auth/verify-email: CSRF + sesión + rate-limit + código de 6 dígitos.
 */

const m = vi.hoisted(() => ({
  mockSession: vi.fn(),
  mockValidateCsrf: vi.fn(),
  mockCheckRateLimit: vi.fn(),
  mockVerifyEmailCode: vi.fn(),
  mockUserUpdate: vi.fn()
}))

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(() => m.mockSession())
}))

vi.mock("@/lib/auth", () => ({ authOptions: {} }))

vi.mock("@/lib/csrf-middleware", () => ({
  validateCsrf: vi.fn(() => m.mockValidateCsrf())
}))

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(() => m.mockCheckRateLimit())
}))

vi.mock("@/lib/email-verification", () => ({
  verifyEmailCode: vi.fn((...args: unknown[]) => m.mockVerifyEmailCode(...(args as [string, string]))),
  issueEmailVerificationCode: vi.fn(),
  showEmailCodeInResponse: vi.fn()
}))

vi.mock("@/lib/db", () => ({
  db: {
    user: {
      update: vi.fn((...args: unknown[]) => m.mockUserUpdate(...(args as [unknown])))
    }
  }
}))

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

import { POST } from "@/app/api/auth/verify-email/route"

const USER = { id: "user_1", email: "test@example.com", role: "USER" }

function createRequest(body: unknown): Request {
  return new Request("https://app.example/api/auth/verify-email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  })
}

describe("POST /api/auth/verify-email", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.mockValidateCsrf.mockReturnValue(true)
    m.mockSession.mockReturnValue({ user: USER })
    m.mockCheckRateLimit.mockResolvedValue({ allowed: true, remaining: 9 })
    m.mockUserUpdate.mockResolvedValue({})
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it("rechaza sin CSRF (403)", async () => {
    m.mockValidateCsrf.mockReturnValue(false)
    const res = await POST(createRequest({ code: "123456" }))
    expect(res.status).toBe(403)
  })

  it("rechaza sin sesión (401)", async () => {
    m.mockSession.mockReturnValue(null)
    const res = await POST(createRequest({ code: "123456" }))
    expect(res.status).toBe(401)
  })

  it("rechaza sin código (400)", async () => {
    const res = await POST(createRequest({}))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error?.message).toContain("Código requerido")
  })

  it("rechaza un código inválido con error genérico sin revelar el motivo (400)", async () => {
    m.mockVerifyEmailCode.mockResolvedValue({ ok: false, reason: "no_code" })
    const res = await POST(createRequest({ code: "000000" }))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error?.message).toContain("Código inválido o expirado")
    expect(JSON.stringify(data)).not.toContain("no_code")
    expect(m.mockUserUpdate).not.toHaveBeenCalled()
  })

  it("marca el email como verificado y confirma (200)", async () => {
    m.mockVerifyEmailCode.mockResolvedValue({ ok: true })
    const res = await POST(createRequest({ code: "123456" }))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.verified).toBe(true)
    expect(m.mockVerifyEmailCode).toHaveBeenCalledWith("user_1", "123456")
    expect(m.mockUserUpdate).toHaveBeenCalledWith({
      where: { id: "user_1" },
      data: { emailVerified: expect.any(Date) }
    })
  })

  it("respeta el rate limit (429)", async () => {
    m.mockCheckRateLimit.mockResolvedValue({ allowed: false, remaining: 0 })
    const res = await POST(createRequest({ code: "123456" }))
    expect(res.status).toBe(429)
  })
})
