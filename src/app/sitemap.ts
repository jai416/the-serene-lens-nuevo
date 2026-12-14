import { MetadataRoute } from "next"
import { db } from "@/lib/db"
import { logger } from "@/lib/logger"
import { BLOG_CLUSTERS } from "@/lib/blog-clusters"

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || ""

/**
 * El sitemap se genera SIEMPRE en runtime, nunca en el build.
 *
 * Motivo: en el build de Render la base de datos no es accesible (la variable
 * de conexión vive solo en el dashboard del servicio), así que una generación
 * estática congelaba el sitemap con únicamente las 20 URLs estáticas y los
 * artículos del blog/productos nunca llegaban a aparecer. `force-dynamic`
 * garantiza que la consulta se ejecute contra la BD viva, que sí está
 * disponible cuando se sirve tráfico real.
 */
export const dynamic = "force-dynamic"

/**
 * Entrada única de /guides.
 *
 * Las guías se sirven como PDF desde esa página (no existe una ruta HTML por
 * guía), así que el sitemap emite UNA sola entrada con la fecha real de la
 * guía más reciente. Antes esta URL estaba a la vez en el array estático y en
 * el bloque dinámico: el sitemap devolvía la misma URL dos veces.
 */
const guideEntry = {
  url: `${BASE_URL}/guides`,
  changeFrequency: "weekly" as const,
  priority: 0.7
}

/**
 * Fecha de última modificación REAL del contenido de un post.
 *
 * `updatedAt` se auto-actualiza en CUALQUIER update de la fila, incluido el
 * incremento de `views` (contador de visitas), por lo que usarlo tal cual
 * haría que el `lastmod` cambiase en cada visita y Google vería contenido
 * "cambiando" eternamente. La visita no es una modificación de contenido, así
 * que los incrementos de vistas preservan `updatedAt` explícitamente.
 *
 * `publishedAt` marca la publicación; `updatedAt` marca la última edición del
 * contenido. La señal correcta es la más reciente de las dos.
 */
function latestChange(publishedAt: Date | null, updatedAt: Date): Date {
  if (publishedAt && publishedAt > updatedAt) return publishedAt
  return updatedAt
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticPages: MetadataRoute.Sitemap = [
    { url: BASE_URL, changeFrequency: "weekly" as const, priority: 1.0 },
    { url: `${BASE_URL}/about`, changeFrequency: "monthly" as const, priority: 0.8 },
    { url: `${BASE_URL}/pricing`, changeFrequency: "weekly" as const, priority: 0.9 },
    { url: `${BASE_URL}/analysis`, changeFrequency: "monthly" as const, priority: 0.9 },
    { url: `${BASE_URL}/products`, changeFrequency: "weekly" as const, priority: 0.8 },
    { url: `${BASE_URL}/blog`, changeFrequency: "daily" as const, priority: 0.7 },
    { url: `${BASE_URL}/blog/topic`, changeFrequency: "weekly" as const, priority: 0.6 },
    { url: `${BASE_URL}/community`, changeFrequency: "daily" as const, priority: 0.6 },
    { url: `${BASE_URL}/contact`, changeFrequency: "yearly" as const, priority: 0.4 },
    { url: `${BASE_URL}/payment-policy`, changeFrequency: "yearly" as const, priority: 0.3 },
    { url: `${BASE_URL}/refunds`, changeFrequency: "yearly" as const, priority: 0.3 },
    { url: `${BASE_URL}/terms`, changeFrequency: "yearly" as const, priority: 0.3 },
    { url: `${BASE_URL}/privacy`, changeFrequency: "yearly" as const, priority: 0.3 },
    { url: `${BASE_URL}/security`, changeFrequency: "yearly" as const, priority: 0.3 },
    // Landing pages SEO (tienen metadata propia y son el objetivo de búsqueda)
    { url: `${BASE_URL}/analisis-de-piel-con-ia`, changeFrequency: "monthly" as const, priority: 0.8 },
    { url: `${BASE_URL}/analizar-piel-gratis`, changeFrequency: "monthly" as const, priority: 0.8 },
    { url: `${BASE_URL}/test-tipo-de-piel`, changeFrequency: "monthly" as const, priority: 0.7 },
    { url: `${BASE_URL}/como-saber-mi-tipo-de-piel`, changeFrequency: "monthly" as const, priority: 0.7 },
    { url: `${BASE_URL}/rutina-skincare-personalizada`, changeFrequency: "monthly" as const, priority: 0.7 },
    { url: `${BASE_URL}/ingredients-analyzer`, changeFrequency: "monthly" as const, priority: 0.7 }
  ]

  try {
    const [blogPosts, products, digitalGuides] = await Promise.all([
      db.blogPost.findMany({
        where: { published: true },
        select: { slug: true, publishedAt: true, updatedAt: true }
      }),
      db.product.findMany({ where: { isActive: true }, select: { slug: true, updatedAt: true } }),
      db.digitalProduct.findMany({ select: { slug: true, updatedAt: true } })
    ])

    const blogUrls = blogPosts.map((p) => ({
      url: `${BASE_URL}/blog/${p.slug}`,
      lastModified: latestChange(p.publishedAt, p.updatedAt),
      changeFrequency: "monthly" as const,
      priority: 0.6
    }))

    // Hubs SEO por cluster ("cómo quitar manchas", "rutina para piel grasa"…):
    // cada hub es una página que agrupa los artículos de un tema y enlaza al
    // resto, reforzando la autoridad interna del cluster.
    const clusterUrls: MetadataRoute.Sitemap = BLOG_CLUSTERS.map((c) => ({
      url: `${BASE_URL}/blog/topic/${c.slug}`,
      changeFrequency: "weekly" as const,
      priority: 0.6
    }))

    const productUrls = products.map((p) => ({
      url: `${BASE_URL}/products/${p.slug}`,
      lastModified: p.updatedAt,
      changeFrequency: "weekly" as const,
      priority: 0.5
    }))

    // Las guías se sirven como PDF desde /guides (no existe ruta HTML por guía):
    // se emite UNA sola entrada, con la fecha real de la guía más reciente, en
    // lugar de N entradas duplicadas con la misma URL.
    const latestGuideUpdate = digitalGuides.reduce<Date | undefined>(
      (max, g) => (!max || g.updatedAt > max ? g.updatedAt : max),
      undefined
    )

    const guideUrls: MetadataRoute.Sitemap = [
      {
        ...guideEntry,
        ...(latestGuideUpdate ? { lastModified: latestGuideUpdate } : {})
      }
    ]

    return [...staticPages, ...blogUrls, ...clusterUrls, ...productUrls, ...guideUrls]
  } catch (e) {
    // NO se traga el error en silencio: si la BD no está disponible el sitemap
    // se degrada a las páginas estáticas, pero queda registrado en el log para
    // poder diagnosticarlo (antes fallaba sin dejar rastro).
    //
    // Solo se registra el TIPO de error, nunca su mensaje: los errores de
    // conexión de Prisma pueden incluir el host o el usuario de la base de
    // datos, y el sitemap se sirve a terceros (Google).
    logger.error("Sitemap: fallo al consultar la base de datos, se devuelven solo las páginas estáticas", {
      errorType: e instanceof Error ? e.name : "UnknownError"
    })
    return [...staticPages, guideEntry]
  }
}
