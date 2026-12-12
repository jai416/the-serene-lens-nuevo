import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { db } from "@/lib/db"
import { NextRequest, NextResponse } from "next/server"
import { revalidateTag } from "next/cache"
import { revalidateBlogPaths } from "@/lib/blog-revalidate"
import { checkRateLimit } from "@/lib/rate-limit"
import { ok, unauthorized, serverError, error } from "@/lib/api-response"
import { adminBlogPostSchema, adminBlogUpdateSchema, adminDeleteSchema } from "@/lib/validations"
import { validateCsrf } from "@/lib/csrf-middleware"

async function requireAdmin() {
  const session = await getServerSession(authOptions)
  if (!session?.user || session.user.role !== "ADMIN") return null
  return session.user
}

export async function GET() {
  try {
    const admin = await requireAdmin()
    if (!admin) return unauthorized()

    const posts = await db.blogPost.findMany({
      orderBy: { createdAt: "desc" }
    })

    return ok({ posts })
  } catch (e) {
    return serverError(e)
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!validateCsrf(req)) return error("CSRF token inválido", 403)
    const admin = await requireAdmin()
    if (!admin) return unauthorized()

    const body = await req.json()
    const { allowed } = await checkRateLimit(`admin:blog:${admin.id}`, 30, 60000)
    if (!allowed) {
      return NextResponse.json({ success: false, error: "Demasiadas solicitudes" }, { status: 429 })
    }
    const parsed = adminBlogPostSchema.safeParse(body)
    if (!parsed.success) {
      return error(parsed.error.issues.map((i) => i.message).join(", "), 400)
    }

    const data = parsed.data
    const post = await db.blogPost.create({
      data: {
        title: data.title,
        slug: data.slug,
        excerpt: data.excerpt,
        content: data.content,
        image: data.image || "",
        category: data.category,
        tags: data.tags || null,
        published: data.published || false,
        publishedAt: data.published ? new Date() : null,
        readTime: data.readTime || null
      }
    })

    // `revalidateTag("blog-posts")` se conserva por si algún día el blog usa
    // `use cache` + `cacheTag("blog-posts")`; hoy no invalida nada por sí solo.
    revalidateTag("blog-posts", "max")
    // Invalidación real del HTML servido por ISR (listado + ficha del post).
    revalidateBlogPaths([post.slug])

    return ok({ post })
  } catch (e) {
    return serverError(e)
  }
}

export async function PUT(req: NextRequest) {
  try {
    if (!validateCsrf(req)) return error("CSRF token inválido", 403)
    const admin = await requireAdmin()
    if (!admin) return unauthorized()

    const body = await req.json()
    const { allowed } = await checkRateLimit(`admin:blog:${admin.id}`, 30, 60000)
    if (!allowed) {
      return NextResponse.json({ success: false, error: "Demasiadas solicitudes" }, { status: 429 })
    }
    const parsed = adminBlogUpdateSchema.safeParse(body)
    if (!parsed.success) {
      return error(parsed.error.issues.map((i) => i.message).join(", "), 400)
    }

    const { id, ...data } = parsed.data
    const updateData: Record<string, unknown> = { ...data }
    if (data.published === true) {
      updateData.publishedAt = new Date()
    }

    // Slug anterior (se lee ANTES de actualizar): si el admin renombra el post,
    // la URL vieja también debe dejar de servirse desde la caché ISR.
    const previous = await db.blogPost.findUnique({
      where: { id },
      select: { slug: true }
    })

    const post = await db.blogPost.update({
      where: { id },
      data: updateData
    })

    revalidateTag("blog-posts", "max")
    // Invalida la ficha nueva y (si cambió) la antigua.
    revalidateBlogPaths([post.slug, previous?.slug])

    return ok({ post })
  } catch (e) {
    return serverError(e)
  }
}

export async function DELETE(req: NextRequest) {
  try {
    if (!validateCsrf(req)) return error("CSRF token inválido", 403)
    const admin = await requireAdmin()
    if (!admin) return unauthorized()

    const body = await req.json()
    const { allowed } = await checkRateLimit(`admin:blog:${admin.id}`, 30, 60000)
    if (!allowed) {
      return NextResponse.json({ success: false, error: "Demasiadas solicitudes" }, { status: 429 })
    }
    const parsed = adminDeleteSchema.safeParse(body)
    if (!parsed.success) {
      return error(parsed.error.issues.map((i) => i.message).join(", "), 400)
    }

    // `select` devuelve el slug del post borrado para poder invalidar su ficha.
    const deleted = await db.blogPost.delete({
      where: { id: parsed.data.id },
      select: { slug: true }
    })

    revalidateTag("blog-posts", "max")
    revalidateBlogPaths([deleted.slug])

    return ok({ deleted: true })
  } catch (e) {
    return serverError(e)
  }
}
