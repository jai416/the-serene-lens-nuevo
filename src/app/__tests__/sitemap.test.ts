import { describe, it, expect, vi, beforeEach } from "vitest"

const { mockBlogFindMany, mockProductFindMany, mockDigitalProductFindMany, mockLoggerError } = vi.hoisted(() => ({
  mockBlogFindMany: vi.fn(),
  mockProductFindMany: vi.fn(),
  mockDigitalProductFindMany: vi.fn(),
  mockLoggerError: vi.fn()
}))

vi.mock("@/lib/db", () => ({
  db: {
    blogPost: { findMany: mockBlogFindMany },
    product: { findMany: mockProductFindMany },
    digitalProduct: { findMany: mockDigitalProductFindMany }
  }
}))

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: mockLoggerError }
}))

// `BASE_URL` se resuelve a nivel de módulo al importar `sitemap.ts`, así que
// la variable de entorno debe existir ANTES de cualquier import.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_APP_URL = "https://example.test"
})

import sitemap from "@/app/sitemap"

const BASE = "https://example.test"

function urlOf(entry: { url: string }) {
  return entry.url
}

describe("sitemap", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockBlogFindMany.mockResolvedValue([])
    mockProductFindMany.mockResolvedValue([])
    mockDigitalProductFindMany.mockResolvedValue([])
  })

  it("está configurado para generarse en runtime, no en el build", async () => {
    // Si el sitemap se prerenderizara en el build (la BD no está disponible
    // allí en Render) quedaría congelado con solo las URLs estáticas.
    const mod = await import("@/app/sitemap")
    expect(mod.dynamic).toBe("force-dynamic")
  })

  it("incluye los posts del blog publicados con su lastmod real", async () => {
    const publishedAt = new Date("2026-03-01T10:00:00Z")
    const updatedAt = new Date("2026-04-15T12:00:00Z")
    mockBlogFindMany.mockResolvedValue([{ slug: "post-publicado", publishedAt, updatedAt }])

    const result = await sitemap()

    expect(result.map(urlOf)).toContain(`${BASE}/blog/post-publicado`)
    const entry = result.find((e) => e.url === `${BASE}/blog/post-publicado`)
    expect(entry?.lastModified).toEqual(updatedAt)
  })

  it("usa publishedAt cuando es más reciente que updatedAt", async () => {
    const publishedAt = new Date("2026-05-20T08:00:00Z")
    const updatedAt = new Date("2026-01-01T00:00:00Z")
    mockBlogFindMany.mockResolvedValue([{ slug: "republicado", publishedAt, updatedAt }])

    const result = await sitemap()
    const entry = result.find((e) => e.url === `${BASE}/blog/republicado`)
    expect(entry?.lastModified).toEqual(publishedAt)
  })

  it("solo pide los posts publicados", async () => {
    await sitemap()
    expect(mockBlogFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: { published: true } }))
  })

  it("incluye los productos activos y la entrada de guías", async () => {
    mockProductFindMany.mockResolvedValue([{ slug: "serum-vitamina-c", updatedAt: new Date("2026-02-02T00:00:00Z") }])
    mockDigitalProductFindMany.mockResolvedValue([{ slug: "guia-1", updatedAt: new Date("2026-06-06T00:00:00Z") }])

    const result = await sitemap()
    const urls = result.map(urlOf)

    expect(urls).toContain(`${BASE}/products/serum-vitamina-c`)
    expect(urls).toContain(`${BASE}/guides`)
    const guides = result.filter((e) => e.url === `${BASE}/guides`)
    expect(guides).toHaveLength(1)
    expect(guides[0].lastModified).toEqual(new Date("2026-06-06T00:00:00Z"))
  })

  it("mantiene las páginas estáticas cuando la base de datos falla", async () => {
    mockBlogFindMany.mockRejectedValue(new Error("db unreachable"))

    const result = await sitemap()

    expect(result.map(urlOf)).toContain(`${BASE}/pricing`)
    expect(result.map(urlOf)).toContain(BASE)
    expect(result.map(urlOf)).not.toContain(`${BASE}/blog/ninguno`)
  })

  it("registra el error de la base de datos en el log (no falla en silencio)", async () => {
    mockProductFindMany.mockRejectedValue(new Error("boom"))

    await sitemap()

    expect(mockLoggerError).toHaveBeenCalled()
    const [message, meta] = mockLoggerError.mock.calls[0]
    expect(String(message)).toContain("Sitemap")
    expect(meta).toMatchObject({ errorType: "Error" })
  })

  it("no filtra secretos ni URLs de la base de datos en el log", async () => {
    mockBlogFindMany.mockRejectedValue(
      new Error("password authentication failed for user postgres at host db.internal:5432")
    )

    await sitemap()

    const logged = JSON.stringify(mockLoggerError.mock.calls)
    expect(logged).not.toMatch(/postgres(ql)?:\/\//i)
    expect(logged).not.toMatch(/password/i)
    expect(logged).not.toMatch(/db\.internal/i)
  })
})
