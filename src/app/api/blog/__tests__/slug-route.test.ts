import { describe, it, expect, vi, beforeEach } from "vitest"

const { mockFindUnique, mockUpdate, mockServerError } = vi.hoisted(() => ({
  mockFindUnique: vi.fn(),
  mockUpdate: vi.fn(),
  mockServerError: vi.fn()
}))

vi.mock("@/lib/db", () => ({
  db: {
    blogPost: {
      findUnique: mockFindUnique,
      update: mockUpdate
    }
  }
}))

vi.mock("@/lib/api-response", () => ({
  notFound: vi.fn(() => new Response(null, { status: 404 })),
  serverError: mockServerError
}))

import { GET } from "@/app/api/blog/[slug]/route"

const ORIGINAL_UPDATED_AT = new Date("2026-04-15T12:00:00Z")

describe("GET /api/blog/[slug] — contador de vistas", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFindUnique.mockResolvedValue({
      id: "post-1",
      slug: "mi-post",
      published: true,
      views: 10,
      updatedAt: ORIGINAL_UPDATED_AT
    })
    mockUpdate.mockResolvedValue({})
  })

  it("preserva updatedAt al incrementar las vistas", async () => {
    const req = new Request("http://localhost/api/blog/mi-post")
    const res = await GET(req, { params: Promise.resolve({ slug: "mi-post" }) })

    expect(res.status).toBe(200)
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: "post-1" },
      data: {
        views: { increment: 1 },
        updatedAt: ORIGINAL_UPDATED_AT
      }
    })
  })

  it("no fija updatedAt a una fecha nueva (no simula una modificación de contenido)", async () => {
    const req = new Request("http://localhost/api/blog/mi-post")
    await GET(req, { params: Promise.resolve({ slug: "mi-post" }) })

    const data = mockUpdate.mock.calls[0][0].data
    expect(data.updatedAt).toEqual(ORIGINAL_UPDATED_AT)
    // No puede ser "ahora": una visita no es una edición.
    const fiveMinutesAgo = Date.now() - 5 * 60 * 1000
    expect(new Date(data.updatedAt).getTime()).toBeLessThan(fiveMinutesAgo)
  })

  it("responde 404 si el post no existe o no está publicado", async () => {
    mockFindUnique.mockResolvedValue(null)
    const req = new Request("http://localhost/api/blog/no-existe")
    const res = await GET(req, { params: Promise.resolve({ slug: "no-existe" }) })

    expect(res.status).toBe(404)
    expect(mockUpdate).not.toHaveBeenCalled()
  })
})
