import { describe, it, expect, vi, afterEach } from "vitest"
import { verifyTurnstileToken } from "@/lib/turnstile"

const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }))

const ORIGINAL_ENV = { ...process.env }

describe("verifyTurnstileToken", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    process.env = { ...ORIGINAL_ENV }
  })

  it("se salta si no hay secreto configurado (sin llamar a la red)", async () => {
    vi.stubGlobal("fetch", mockFetch)
    delete process.env.TURNSTILE_SECRET_KEY
    const r = await verifyTurnstileToken("token")
    expect(r).toEqual({ ok: true, skipped: true })
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it("rechaza sin token aunque el secreto esté (missing_token)", async () => {
    vi.stubGlobal("fetch", mockFetch)
    process.env.TURNSTILE_SECRET_KEY = "test-secret"
    const r = await verifyTurnstileToken("")
    expect(r).toEqual({ ok: false, skipped: false, reason: "missing_token" })
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it("rechaza un token inválido con los parámetros correctos", async () => {
    vi.stubGlobal("fetch", mockFetch)
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ success: false, "error-codes": ["invalid-input-response"] })
    })
    process.env.TURNSTILE_SECRET_KEY = "test-secret"
    const r = await verifyTurnstileToken("BAD-TOKEN", "203.0.113.5")
    expect(r).toEqual({ ok: false, skipped: false, reason: "invalid_token" })
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify")
    const body = init.body as URLSearchParams
    expect(body.get("secret")).toBe("test-secret")
    expect(body.get("response")).toBe("BAD-TOKEN")
    expect(body.get("remoteip")).toBe("203.0.113.5")
  })

  it("acepta un token válido", async () => {
    vi.stubGlobal("fetch", mockFetch)
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ success: true }) })
    process.env.TURNSTILE_SECRET_KEY = "test-secret"
    const r = await verifyTurnstileToken("GOOD-TOKEN")
    expect(r).toEqual({ ok: true, skipped: false })
  })

  it("falla cerrado si la red falla (network_error)", async () => {
    vi.stubGlobal("fetch", mockFetch)
    mockFetch.mockRejectedValue(new Error("network down"))
    process.env.TURNSTILE_SECRET_KEY = "test-secret"
    const r = await verifyTurnstileToken("token")
    expect(r).toEqual({ ok: false, skipped: false, reason: "network_error" })
  })
})
