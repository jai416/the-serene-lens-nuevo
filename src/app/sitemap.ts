import { MetadataRoute } from "next"
import { db } from "@/lib/db"

const BASE_URL = process.env.NEXT_PUBLIC_APP_URL || ""

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticPages: MetadataRoute.Sitemap = [
    { url: BASE_URL, changeFrequency: "weekly" as const, priority: 1.0 },
    { url: `${BASE_URL}/about`, changeFrequency: "monthly" as const, priority: 0.8 },
    { url: `${BASE_URL}/pricing`, changeFrequency: "weekly" as const, priority: 0.9 },
    { url: `${BASE_URL}/analysis`, changeFrequency: "monthly" as const, priority: 0.9 },
    { url: `${BASE_URL}/products`, changeFrequency: "weekly" as const, priority: 0.8 },
    { url: `${BASE_URL}/blog`, changeFrequency: "daily" as const, priority: 0.7 },
    { url: `${BASE_URL}/community`, changeFrequency: "daily" as const, priority: 0.6 },
    { url: `${BASE_URL}/guides`, changeFrequency: "weekly" as const, priority: 0.7 },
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
    { url: `${BASE_URL}/ingredients-analyzer`, changeFrequency: "monthly" as const, priority: 0.7 },
  ]

  try {
    const [blogPosts, products, digitalGuides] = await Promise.all([
      db.blogPost.findMany({ where: { published: true }, select: { slug: true, updatedAt: true } }),
      db.product.findMany({ where: { isActive: true }, select: { slug: true, updatedAt: true } }),
      db.digitalProduct.findMany({ select: { slug: true, updatedAt: true } }),
    ])

    const blogUrls = blogPosts.map((p) => ({
      url: `${BASE_URL}/blog/${p.slug}`,
      lastModified: p.updatedAt,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    }))

    const productUrls = products.map((p) => ({
      url: `${BASE_URL}/products/${p.slug}`,
      lastModified: p.updatedAt,
      changeFrequency: "weekly" as const,
      priority: 0.5,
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
        url: `${BASE_URL}/guides`,
        ...(latestGuideUpdate ? { lastModified: latestGuideUpdate } : {}),
        changeFrequency: "monthly" as const,
        priority: 0.4,
      },
    ]

    return [...staticPages, ...blogUrls, ...productUrls, ...guideUrls]
  } catch {
    return staticPages
  }
}
