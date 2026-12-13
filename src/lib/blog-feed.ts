import { db } from "@/lib/db"
import { logger } from "@/lib/logger"

export const BLOG_POSTS_PER_PAGE = 9

export interface BlogFeedPost {
  id: string
  title: string
  slug: string
  excerpt: string
  image: string | null
  category: string | null
  readTime: number | null
  views: number
  publishedAt: string | null
}

export interface BlogFeed {
  posts: BlogFeedPost[]
  total: number
}

/**
 * Listado del blog tolerante a un fallo de la base de datos.
 *
 * MOTIVO (incidente real): la página `/blog` se prerenderiza durante
 * `next build` (ISR de 5 minutos). La consulta a la BD estaba dentro de la
 * página y, cuando la BD no respondía durante el build, la excepción abortaba
 * el prerender y el build entero moría con "Export encountered an error on
 * /blog/[slug]/page, exiting the build" ⇒ 5 despliegues fallidos seguidos en
 * Render y ninguna versión nueva en producción.
 *
 * Aquí la consulta queda aislada: si falla, el listado se degrada a vacío y
 * el build continúa. En runtime la página se regenera con los datos reales
 * (la BD sí está disponible cuando se sirve tráfico).
 *
 * Solo se registra el TIPO de error, nunca su mensaje: los errores de
 * conexión de Prisma pueden incluir el host o el usuario de la base de datos.
 */
export async function getBlogFeed(pageSize: number = BLOG_POSTS_PER_PAGE): Promise<BlogFeed> {
  const where = { published: true }

  try {
    const [fetchedPosts, fetchedTotal] = await Promise.all([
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
        take: pageSize,
        orderBy: { publishedAt: "desc" }
      }),
      db.blogPost.count({ where })
    ])

    return {
      posts: fetchedPosts.map((p) => ({
        ...p,
        publishedAt: p.publishedAt ? p.publishedAt.toISOString() : null
      })),
      total: fetchedTotal
    }
  } catch (e) {
    logger.error("Blog feed: fallo al consultar la base de datos, se devuelve el listado vacío", {
      errorType: e instanceof Error ? e.name : "UnknownError"
    })
    return { posts: [], total: 0 }
  }
}
