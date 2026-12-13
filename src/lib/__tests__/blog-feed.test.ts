import { describe, it, expect, vi, beforeEach } from "vitest"

const { mockFindMany, mockCount, mockLoggerError } = vi.hoisted(() => ({
  mockFindMany: vi.fn(),
  mockCount: vi.fn(),
  mockLoggerError: vi.fn()
}))

vi.mock("@/lib/db", () => ({
  db: {
    blogPost: {
      findMany: mockFindMany,
      count: mockCount
    }
  }
}))

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: mockLoggerError }
}))

import { getBlogFeed, BLOG_POSTS_PER_PAGE } from "@/lib/blog-feed"

describe("getBlogFeed", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("devuelve los posts publicados y el total", async () => {
    mockFindMany.mockResolvedValue([
      {
        id: "p1",
        title: "Vitamina C",
        slug: "vitamina-c-guia-completa",
        excerpt: "Guía",
        image: null,
        category: "Ingredientes",
        readTime: 5,
        views: 10,
        publishedAt: new Date("2026-01-02T10:00:00.000Z")
      }
    ])
    mockCount.mockResolvedValue(38)

    const feed = await getBlogFeed()

    expect(feed.total).toBe(38)
    expect(feed.posts).toHaveLength(1)
    expect(feed.posts[0].publishedAt).toBe("2026-01-02T10:00:00.000Z")
    expect(mockFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { published: true },
        take: BLOG_POSTS_PER_PAGE,
        orderBy: { publishedAt: "desc" }
      })
    )
  })

  it("degrada a un listado vacío si la base de datos falla (el build no puede romperse)", async () => {
    mockFindMany.mockRejectedValue(new Error("timeout exceeded when trying to connect"))
    mockCount.mockRejectedValue(new Error("timeout exceeded when trying to connect"))

    const feed = await getBlogFeed()

    expect(feed).toEqual({ posts: [], total: 0 })
    expect(mockLoggerError).toHaveBeenCalledTimes(1)
  })

  it("no filtra en el log el mensaje del error (puede contener host y usuario de la BD)", async () => {
    mockFindMany.mockRejectedValue(
      new Error("timeout exceeded when trying to connect: host=db.supabase.co user=postgres")
    )
    mockCount.mockRejectedValue(new Error("timeout exceeded when trying to connect"))

    await getBlogFeed()

    const logged = JSON.stringify(mockLoggerError.mock.calls[0]?.[1] ?? {})
    expect(logged).not.toContain("db.supabase.co")
    expect(logged).not.toContain("postgres")
  })
})
