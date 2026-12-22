function sanitizeHtml(html: string): string {
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/ on\w+="[^"]*"/gi, "")
    .replace(/ on\w+='[^']*'/gi, "")
    .replace(/javascript:/gi, "")
}

import { notFound } from "next/navigation"
import { db } from "@/lib/db"
import type { Metadata } from "next"
import { assignClusterByKeywords, getCluster, resolveClusterPosts } from "@/lib/blog-clusters"
import { jsonLdString } from "@/lib/json-ld"
import { BlogPostView, type BlogPostViewData, type RelatedPostViewData } from "./blog-post-view"

/**
 * El artículo se renderiza EN RUNTIME (SSR), nunca en el build.
 *
 * MOTIVO (incidente real): con `revalidate` + `generateStaticParams`, Next
 * prerenderiza los artículos durante `next build`. Desde la red del build de
 * Render la BD no es accesible de forma fiable ⇒ el prerender lanzaba
 * "Error: timeout exceeded when trying to connect" y el build moría con
 * "Export encountered an error on /blog/[slug]/page, exiting the build"
 * ⇒ NINGÚN despliegue llegaba a producción (5 despliegues fallidos seguidos
 * desde el 12-dic) y sólo era visible en el build de Render, no en CI.
 *
 * Con `force-dynamic` el build no toca la BD y el artículo se sirve siempre
 * con datos frescos (la BD está en la misma región que el runtime).
 */
export const dynamic = "force-dynamic"

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params
  const post = await db.blogPost.findUnique({
    where: { slug, published: true },
    select: { title: true, excerpt: true, image: true, slug: true, publishedAt: true }
  })

  if (!post) return { title: "Artículo no encontrado" }

  const url = `${process.env.NEXT_PUBLIC_APP_URL || ""}/blog/${post.slug}`

  return {
    title: post.title,
    description: post.excerpt,
    alternates: { canonical: url },
    openGraph: {
      title: post.title,
      description: post.excerpt,
      type: "article",
      url,
      publishedTime: post.publishedAt?.toISOString(),
      siteName: "The Serene Lens",
      locale: "es_ES",
      images: post.image ? [{ url: post.image, alt: post.title }] : []
    },
    twitter: {
      card: "summary_large_image",
      title: post.title,
      description: post.excerpt,
      images: post.image ? [post.image] : []
    }
  }
}

export default async function BlogPostPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const post = await db.blogPost.findUnique({
    where: { slug, published: true }
  })

  if (!post) notFound()

  // SEO por clusters: el artículo puede declarar su cluster en la BD (curado a
  // mano) o deducirlo por palabras clave. El hub agrupa los artículos del
  // mismo tema para consolidar autoridad interna ("cómo quitar manchas",
  // "rutina para piel grasa"…) y enlazarlos entre sí.
  const publishedPosts = await db.blogPost.findMany({
    where: { published: true },
    select: {
      id: true,
      title: true,
      slug: true,
      excerpt: true,
      category: true,
      tags: true,
      readTime: true,
      publishedAt: true,
      cluster: true,
      clusterRole: true
    },
    orderBy: { publishedAt: "desc" }
  })

  const autoCluster = assignClusterByKeywords({
    title: post.title,
    slug: post.slug,
    excerpt: post.excerpt,
    category: post.category,
    tags: post.tags
  })

  const clusterSlug = post.cluster ?? autoCluster?.cluster ?? null
  const clusterDefinition = clusterSlug ? getCluster(clusterSlug) : undefined

  const relatedPosts = clusterDefinition
    ? resolveClusterPosts(clusterDefinition, publishedPosts)
        .filter((p) => p.slug !== post.slug)
        .slice(0, 3)
    : []

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || ""

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: post.title,
    description: post.excerpt,
    image: post.image || undefined,
    datePublished: post.publishedAt?.toISOString(),
    dateModified: post.updatedAt.toISOString(),
    author: {
      "@type": "Organization",
      name: "The Serene Lens"
    },
    publisher: {
      "@type": "Organization",
      name: "The Serene Lens",
      logo: {
        "@type": "ImageObject",
        url: `${baseUrl}/logo.webp`
      }
    },
    mainEntityOfPage: {
      "@type": "WebPage",
      "@id": `${baseUrl}/blog/${post.slug}`
    }
  }

  const viewPost: BlogPostViewData = {
    id: post.id,
    title: post.title,
    slug: post.slug,
    excerpt: post.excerpt,
    category: post.category,
    content: sanitizeHtml(post.content),
    image: post.image,
    readTime: post.readTime,
    views: post.views,
    publishedAt: post.publishedAt ? post.publishedAt.toISOString() : null
  }

  const viewRelated: RelatedPostViewData[] = relatedPosts.map((p) => ({
    id: p.id,
    title: p.title,
    slug: p.slug,
    excerpt: p.excerpt,
    category: p.category
  }))

  return (
    <div className="min-h-screen pt-24 pb-16 px-4">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdString(jsonLd) }} />
      <BlogPostView post={viewPost} clusterTitle={clusterDefinition?.title || null} clusterSlug={clusterSlug} relatedPosts={viewRelated} />
    </div>
  )
}
