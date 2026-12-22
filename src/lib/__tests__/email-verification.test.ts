import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * Tests de la verificación de email por código (fix 10).
 * El código vive en Redis (`emailcode:{userId}`): se mockea `@/lib/redis`.
 */

const m = vi.hoisted(() => ({
  redisGet: vi.fn(),
  redisSet: vi.fn(),
  redisDel: vi.fn()
}))

vi.mock("@/lib/redis", () => ({
  redisGetStrict: m.redisGet,
  redisSetStrict: m.redisSet,
  redisDel: m.redisDel,
  redisGet: m.redisGet,
  redisSet: m.redisSet,
  isRedisConfigured: vi.fn().mockReturnValue(true)
}))

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

import {
  EMAIL_CODE_TTL_SECONDS,
  issueEmailVerificationCode,
  showEmailCodeInResponse,
  verifyEmailCode
} from "@/lib/email-verification"

describe("email-verification", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.redisSet.mockResolvedValue(undefined)
    m.redisDel.mockResolvedValue(undefined)
    process.env.EMAIL_VERIFICATION_SHOW_CODE = undefined
  })

  afterEach(() => {
    delete process.env.EMAIL_VERIFICATION_SHOW_CODE
  })

  it("muestra el código en pantalla por defecto (email stub) y lo oculta con el flag", async () => {
    expect(showEmailCodeInResponse()).toBe(true)
    process.env.EMAIL_VERIFICATION_SHOW_CODE = "false"
    expect(showEmailCodeInResponse()).toBe(false)
  })

  it("emite un código de 6 dígitos y lo guarda en Redis con TTL 10 min", async () => {
    const code = await issueEmailVerificationCode("user_1")
    expect(code).toMatch(/^\d{6}$/)
    expect(m.redisSet).toHaveBeenCalledWith("emailcode:user_1", code, EMAIL_CODE_TTL_SECONDS)
  })

  it("verifica el código correcto y lo consume (una sola vez)", async () => {
    m.redisGet.mockResolvedValue("123456")
    expect(await verifyEmailCode("user_1", "123456")).toEqual({ ok: true })
    expect(m.redisDel).toHaveBeenCalledWith("emailcode:user_1")
    // Tras consumirse ya no hay código
    m.redisGet.mockResolvedValue(undefined)
    expect(await verifyEmailCode("user_1", "123456")).toEqual({ ok: false, reason: "no_code" })
  })

  it("rechaza un código malformado sin tocar Redis", async () => {
    expect(await verifyEmailCode("user_1", "abc")).toEqual({ ok: false, reason: "mismatch" })
    expect(await verifyEmailCode("user_1", "12345")).toEqual({ ok: false, reason: "mismatch" })
    expect(await verifyEmailCode("user_1", "")).toEqual({ ok: false, reason: "mismatch" })
    expect(m.redisGet).not.toHaveBeenCalled()
  })

  it("rechaza un código distinto al almacenado (mismatch, sin consumirlo)", async () => {
    m.redisGet.mockResolvedValue("123456")
    expect(await verifyEmailCode("user_1", "654321")).toEqual({ ok: false, reason: "mismatch" })
    expect(m.redisDel).not.toHaveBeenCalled()
  })

  it("sin Redis configurado no se puede emitir ni verificar (fail-closed)", async () => {
    m.redisSet.mockRejectedValue(new Error("Redis caído"))
    expect(await issueEmailVerificationCode("user_1")).toBeNull()
    m.redisGet.mockRejectedValue(new Error("Redis caído"))
    expect(await verifyEmailCode("user_1", "123456")).toEqual({ ok: false, reason: "no_code" })
  })
})
