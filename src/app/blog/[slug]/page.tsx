function sanitizeHtml(html: string): string {
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/ on\w+="[^"]*"/gi, "")
    .replace(/ on\w+='[^']*'/gi, "")
    .replace(/javascript:/gi, "")
}

import { notFound } from "next/navigation"
import { db } from "@/lib/db"
import { formatDate } from "@/lib/utils"
import Link from "next/link"
import Image from "next/image"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Newspaper, ArrowLeft, Clock, Eye, Calendar } from "lucide-react"
import type { Metadata } from "next"
import { assignClusterByKeywords, clusterHubPath, getCluster, resolveClusterPosts } from "@/lib/blog-clusters"
import { jsonLdString } from "@/lib/json-ld"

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

  return (
    <div className="min-h-screen pt-24 pb-16 px-4">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdString(jsonLd) }} />
      <article className="max-w-3xl mx-auto">
        <nav className="flex items-center gap-2 text-xs text-[#666666] mb-4" aria-label="Breadcrumb">
          <Link href="/" className="hover:text-[#1A1A1A]">
            Inicio
          </Link>
          <span>/</span>
          <Link href="/blog" className="hover:text-[#1A1A1A]">
            Blog
          </Link>
          <span>/</span>
          <span className="text-[#1A1A1A] truncate max-w-[200px]">{post.title}</span>
        </nav>

        <Button variant="ghost" size="sm" className="mb-6" asChild>
          <Link href="/blog">
            <ArrowLeft className="w-4 h-4 mr-1.5" />
            Volver al blog
          </Link>
        </Button>

        <div className="flex flex-wrap items-center gap-2 mb-4">
          <Badge variant="secondary" className="rounded-full px-4 py-1.5">
            {post.category}
          </Badge>
          {clusterDefinition && (
            <Link href={clusterHubPath(clusterDefinition.slug)} className="inline-flex">
              <Badge variant="outline" className="rounded-full px-4 py-1.5 hover:bg-[#F3F1EC]">
                Tema: {clusterDefinition.title}
              </Badge>
            </Link>
          )}
        </div>

        <h1 className="font-serif text-3xl sm:text-4xl lg:text-5xl font-semibold leading-tight mb-4">{post.title}</h1>

        <div className="flex items-center gap-4 text-sm text-[#666666] mb-8">
          {post.publishedAt && (
            <span className="flex items-center gap-1">
              <Calendar className="w-4 h-4" />
              {formatDate(post.publishedAt)}
            </span>
          )}
          {post.readTime && (
            <span className="flex items-center gap-1">
              <Clock className="w-4 h-4" />
              {post.readTime} min de lectura
            </span>
          )}
          <span className="flex items-center gap-1">
            <Eye className="w-4 h-4" />
            {post.views} vistas
          </span>
        </div>

        {post.image && (
          <div className="relative w-full h-[300px] sm:h-[400px] rounded-2xl overflow-hidden shadow-sm mb-8">
            <Image
              src={post.image}
              alt={post.title}
              fill
              className="object-cover"
              sizes="(max-width: 768px) 100vw, 768px"
              priority
            />
          </div>
        )}

        <div
          className="prose prose-sm sm:prose-base max-w-none
            prose-headings:font-serif prose-headings:font-semibold
            prose-a:text-[#4F7A3A] prose-a:no-underline hover:prose-a:underline
            prose-img:rounded-2xl prose-img:shadow-sm"
          dangerouslySetInnerHTML={{ __html: sanitizeHtml(post.content) }}
        />

        {relatedPosts.length > 0 && (
          <section className="mt-10" aria-labelledby="relacionado">
            <h2 id="relacionado" className="font-serif text-xl font-semibold mb-4">
              Relacionado: {clusterDefinition?.title}
            </h2>
            <div className="grid gap-4 sm:grid-cols-3">
              {relatedPosts.map((p) => (
                <Link
                  key={p.id}
                  href={`/blog/${p.slug}`}
                  className="block rounded-2xl border border-[#E8E4DC] p-4 transition-colors hover:border-[#88B078]"
                >
                  <span className="text-xs uppercase tracking-wide text-[#888888]">{p.category}</span>
                  <h3 className="font-serif text-base font-semibold mt-1 mb-1">{p.title}</h3>
                  <p className="text-sm text-[#666666]">{p.excerpt}</p>
                </Link>
              ))}
            </div>
            {clusterDefinition && (
              <Link
                href={clusterHubPath(clusterDefinition.slug)}
                className="inline-block mt-4 text-sm text-[#88B078] hover:underline"
              >
                Ver todos los artículos del tema →
              </Link>
            )}
          </section>
        )}

        <hr className="my-8 border-[#E8E8E8]" />
        <p className="text-xs text-[#666666]">
          Este contenido es informativo y no sustituye una consulta médica profesional.
        </p>
      </article>
    </div>
  )
}
