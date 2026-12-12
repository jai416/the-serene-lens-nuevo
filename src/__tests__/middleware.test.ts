import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextRequest } from "next/server"
import { readFileSync } from "node:fs"
import { join } from "node:path"

/**
 * PHASE TTFB — El middleware NO debe emitir el cookie `csrf-token` en las
 * rutas públicas cuyo HTML se quiere cachear en el edge (sin `Set-Cookie` la
 * respuesta es cacheable; con él, Cloudflare la marca DYNAMIC).
 *
 * El token sigue disponible: `apiFetch` lo pide bajo demanda a `/api/csrf`.
 */
const { mockGetToken } = vi.hoisted(() => ({ mockGetToken: vi.fn() }))

vi.mock("next-auth/jwt", () => ({ getToken: mockGetToken }))
vi.mock("@/lib/logger", () => ({
  generateCorrelationId: () => "test-correlation-id",
  setCorrelationId: () => {}
}))

import { middleware } from "@/middleware"

function req(pathname: string, cookie?: string) {
  return new NextRequest(`https://the-serene-lens-nuevo.onrender.com${pathname}`, {
    headers: cookie ? { cookie } : {}
  })
}

describe("middleware · cookie CSRF", () => {
  beforeEach(() => {
    mockGetToken.mockReset()
    mockGetToken.mockResolvedValue(null)
  })

  it("no emite cookie CSRF en la home (HTML cacheable en el edge)", async () => {
    const res = await middleware(req("/"))
    expect(res.cookies.get("csrf-token")).toBeUndefined()
  })

  it.each([
    "/about",
    "/pricing",
    "/blog",
    "/products",
    "/guides",
    "/terms",
    "/refunds",
    "/payment-policy",
    "/privacy",
    "/security"
  ])("no emite cookie CSRF en %s", async (pathname) => {
    const res = await middleware(req(pathname))
    expect(res.cookies.get("csrf-token")).toBeUndefined()
  })

  it.each([
    "/blog/mi-articulo",
    "/products/serum-facial",
    "/landing/ai-skincare",
    "/guides/nutrition",
    "/analisis-de-piel-con-ia"
  ])("no emite cookie CSRF en %s (rutas con slug)", async (pathname) => {
    const res = await middleware(req(pathname))
    expect(res.cookies.get("csrf-token")).toBeUndefined()
  })

  it("no emite cookie CSRF en /api/csrf (la ruta emite el suyo)", async () => {
    const res = await middleware(req("/api/csrf"))
    expect(res.cookies.get("csrf-token")).toBeUndefined()
  })

  it.each(["/dashboard", "/community", "/api/feedback", "/login", "/register"])(
    "sigue emitiendo cookie CSRF en %s",
    async (pathname) => {
      const res = await middleware(req(pathname))
      const cookie = res.cookies.get("csrf-token")
      expect(cookie).toBeDefined()
      expect(cookie?.value).toMatch(/^[0-9a-f]{64}$/)
    }
  )

  it("no duplica el cookie si el usuario ya lo tiene", async () => {
    const res = await middleware(req("/dashboard", "csrf-token=" + "a".repeat(64)))
    expect(res.cookies.get("csrf-token")).toBeUndefined()
  })

  it("el cookie CSRF es SameSite=strict y legible por el cliente", async () => {
    const res = await middleware(req("/dashboard"))
    const cookie = res.cookies.get("csrf-token")
    expect(cookie?.sameSite).toBe("strict")
    expect(cookie?.httpOnly).toBe(false)
  })
})

/**
 * INVARIANTE DE LA WHITELIST DE CACHÉ
 *
 * `next.config.mjs` marca como cacheables en el edge una lista de rutas
 * públicas. Para que esas respuestas sean cacheables de verdad **no deben
 * llevar `Set-Cookie`**, así que la lista del `next.config.mjs` tiene que ser
 * exactamente el conjunto de rutas donde el middleware NO emite el cookie
 * CSRF. Este test es el que impide que las dos listas se desincronicen (el
 * fallo sería silencioso: la cabecera `Cache-Control: public` con un
 * `Set-Cookie` ⇒ el CDN no cachea nada).
 */
describe("next.config.mjs · whitelist de caché pública", () => {
  const config = readFileSync(join(process.cwd(), "next.config.mjs"), "utf8")

  function extractPaths(varName: string): string[] {
    const match = config.match(new RegExp(`const ${varName} = \\[([\\s\\S]*?)\\]`))
    if (!match) throw new Error(`No se encuentra ${varName} en next.config.mjs`)
    return Array.from(match[1].matchAll(/"([^"]+)"/g)).map((m) => m[1])
  }

  const sources = [...extractPaths("STATIC_PUBLIC_PATHS"), ...extractPaths("ISR_PUBLIC_PATHS")]

  it("extrae una whitelist no vacía", () => {
    expect(sources.length).toBeGreaterThan(10)
  })

  it.each(sources.map((s) => s.replace(":path*", "ejemplo")))(
    "la ruta cacheable %s no lleva Set-Cookie (el middleware no emite el cookie CSRF)",
    async (pathname) => {
      const res = await middleware(req(pathname))
      expect(res.cookies.get("csrf-token")).toBeUndefined()
      expect(res.headers.get("set-cookie")).toBeNull()
    }
  )

  it("no incluye rutas con sesión ni de API", () => {
    for (const source of sources) {
      expect(source).not.toMatch(/^\/(dashboard|admin|api|login|register|checkout)/)
    }
  })
})
