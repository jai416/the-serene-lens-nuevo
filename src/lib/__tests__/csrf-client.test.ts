import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/**
 * PHASE TTFB — `apiFetch` debe obtener el token CSRF bajo demanda cuando la
 * página se sirvió desde la caché del edge (es decir, sin cookie `csrf-token`).
 */
const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }))

vi.stubGlobal("fetch", mockFetch)

import { apiFetch, ensureCsrfToken, getCsrfToken } from "@/lib/csrf-client"

function setCookie(value: string) {
  ;(globalThis as unknown as { document: { cookie: string } }).document = { cookie: value }
}

describe("csrf-client · token bajo demanda", () => {
  beforeEach(() => {
    mockFetch.mockReset()
    setCookie("")
  })

  afterEach(() => {
    delete (globalThis as unknown as { document?: unknown }).document
  })

  it("devuelve el token existente sin pedirlo", async () => {
    const token = "b".repeat(64)
    setCookie(`csrf-token=${token}`)
    mockFetch.mockResolvedValue(new Response("{}"))

    await expect(ensureCsrfToken()).resolves.toBe(token)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it("pide el token a /api/csrf cuando no hay cookie y usa el recibido", async () => {
    const token = "c".repeat(64)
    mockFetch.mockImplementation(async (_url: string) => {
      // El servidor emite el cookie: el navegador lo aplica antes de resolver.
      setCookie(`csrf-token=${token}`)
      return new Response(JSON.stringify({ ok: true }))
    })

    await expect(ensureCsrfToken()).resolves.toBe(token)
    expect(mockFetch).toHaveBeenCalledWith("/api/csrf", expect.objectContaining({ cache: "no-store" }))
  })

  it("no lanza si /api/csrf falla (devuelve token vacío)", async () => {
    mockFetch.mockRejectedValue(new Error("offline"))
    await expect(ensureCsrfToken()).resolves.toBe("")
  })

  it("apiFetch adjunta x-csrf-token en mutaciones", async () => {
    const token = "d".repeat(64)
    setCookie(`csrf-token=${token}`)
    mockFetch.mockResolvedValue(new Response("{}"))

    await apiFetch("/api/payments/create", { method: "POST", body: "{}" })

    const init = mockFetch.mock.calls[0][1] as RequestInit
    const headers = init.headers as Headers
    expect(headers.get("x-csrf-token")).toBe(token)
    expect(headers.get("Content-Type")).toBe("application/json")
  })

  it("apiFetch pide el token si falta y luego muta", async () => {
    const token = "e".repeat(64)
    mockFetch.mockImplementation(async (url: string) => {
      if (url === "/api/csrf") {
        setCookie(`csrf-token=${token}`)
        return new Response(JSON.stringify({ ok: true }))
      }
      return new Response("{}")
    })

    await apiFetch("/api/payments/create", { method: "POST", body: "{}" })

    expect(mockFetch).toHaveBeenCalledTimes(2)
    const init = mockFetch.mock.calls[1][1] as RequestInit
    expect((init.headers as Headers).get("x-csrf-token")).toBe(token)
  })

  it("apiFetch en GET no pide token ni lo adjunta", async () => {
    setCookie("")
    mockFetch.mockResolvedValue(new Response("{}"))

    await apiFetch("/api/user/subscription")

    expect(mockFetch).toHaveBeenCalledTimes(1)
    const init = mockFetch.mock.calls[0][1] as RequestInit
    expect((init.headers as Headers).get("x-csrf-token")).toBeNull()
  })

  it("getCsrfToken devuelve vacío sin document (SSR)", async () => {
    delete (globalThis as unknown as { document?: unknown }).document
    expect(getCsrfToken()).toBe("")
    await expect(ensureCsrfToken()).resolves.toBe("")
  })
})
