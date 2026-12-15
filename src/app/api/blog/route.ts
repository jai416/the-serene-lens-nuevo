import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { serverError } from "@/lib/api-response"

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const limit = Math.min(Math.max(Number(searchParams.get("limit")) || 10, 1), 50)
    const page = Math.max(Number(searchParams.get("page")) || 1, 1)
    const category = searchParams.get("category")
    const search = (searchParams.get("search") || "").trim()

    const where: any = { published: true }
    if (category) where.category = category
    if (search) {
      // Búsqueda real sobre todo el catálogo (no sólo la página cargada).
      where.OR = [
        { title: { contains: search, mode: "insensitive" } },
        { excerpt: { contains: search, mode: "insensitive" } },
        { content: { contains: search, mode: "insensitive" } }
      ]
    }

    const skip = (page - 1) * limit

    const [posts, total, categoryRows] = await Promise.all([
      db.blogPost.findMany({
        where,
        select: {
          id: true,
          title: true,
          slug: true,
          excerpt: true,
          image: true,
          category: true,
          readTime: true,
          views: true,
          publishedAt: true
        },
        skip,
        take: limit,
        orderBy: { publishedAt: "desc" }
      }),
      db.blogPost.count({ where }),
      // Las categorías del filtro salen de TODO el catálogo, no de la página actual.
      db.blogPost.findMany({
        where: { published: true },
        distinct: ["category"],
        select: { category: true },
        orderBy: { category: "asc" }
      })
    ])

    const categories = categoryRows.map((r) => r.category).filter(Boolean)

    const totalPages = Math.ceil(total / limit)

    return NextResponse.json(
      { success: true, data: { posts, total, totalPages, categories } },
      {
        status: 200,
        headers: {
          "Cache-Control": "public, s-maxage=600, stale-while-revalidate=300"
        }
      }
    )
  } catch (e) {
    return serverError(e)
  }
}
