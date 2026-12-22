"use client"

/**
 * Vista del artículo (client) para que el chrome de la página respete el
 * selector de idioma. El CONTENIDO del post (título, excerpt, categoría,
 * HTML) viene de la BD y NO se traduce — solo la UI alrededor.
 */
import Link from "next/link"
import Image from "next/image"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { ArrowLeft, Clock, Eye, Calendar } from "lucide-react"
import { formatDate } from "@/lib/utils"
import { clusterHubPath } from "@/lib/blog-clusters"
import { t } from "@/lib/locale/translations"
import { useLocale } from "@/lib/locale/locale-context"

export interface BlogPostViewData {
  id: string
  title: string
  slug: string
  excerpt: string
  category: string
  content: string
  image: string | null
  readTime: number | null
  views: number
  publishedAt: string | null
}

export interface RelatedPostViewData {
  id: string
  title: string
  slug: string
  excerpt: string
  category: string
}

interface Props {
  post: BlogPostViewData
  clusterTitle: string | null
  clusterSlug: string | null
  relatedPosts: RelatedPostViewData[]
}

export function BlogPostView({ post, clusterTitle, clusterSlug, relatedPosts }: Props) {
  const { locale } = useLocale()
  const T = (key: Parameters<typeof t>[0]) => t(key, locale)

  return (
    <article className="max-w-3xl mx-auto">
      <nav className="flex items-center gap-2 text-xs text-[#666666] mb-4" aria-label="Breadcrumb">
        <Link href="/" className="hover:text-[#1A1A1A]">
          {T("nav.home")}
        </Link>
        <span>/</span>
        <Link href="/blog" className="hover:text-[#1A1A1A]">
          {T("nav.blog")}
        </Link>
        <span>/</span>
        <span className="text-[#1A1A1A] truncate max-w-[200px]">{post.title}</span>
      </nav>

      <Button variant="ghost" size="sm" className="mb-6" asChild>
        <Link href="/blog">
          <ArrowLeft className="w-4 h-4 mr-1.5" />
          {T("blog.backToBlog")}
        </Link>
      </Button>

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <Badge variant="secondary" className="rounded-full px-4 py-1.5">
          {post.category}
        </Badge>
        {clusterTitle && (
          <Link href={clusterHubPath(clusterSlug || "")} className="inline-flex">
            <Badge variant="outline" className="rounded-full px-4 py-1.5 hover:bg-[#F3F1EC]">
              {T("blog.topic").replace("{topic}", clusterTitle)}
            </Badge>
          </Link>
        )}
      </div>

      <h1 className="font-serif text-3xl sm:text-4xl lg:text-5xl font-semibold leading-tight mb-4">{post.title}</h1>

      <div className="flex items-center gap-4 text-sm text-[#666666] mb-8">
        {post.publishedAt && (
          <span className="flex items-center gap-1">
            <Calendar className="w-4 h-4" />
            {formatDate(new Date(post.publishedAt))}
          </span>
        )}
        {post.readTime && (
          <span className="flex items-center gap-1">
            <Clock className="w-4 h-4" />
            {T("blog.readTime").replace("{n}", String(post.readTime))}
          </span>
        )}
        <span className="flex items-center gap-1">
          <Eye className="w-4 h-4" />
          {T("blog.views").replace("{n}", String(post.views))}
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
        dangerouslySetInnerHTML={{ __html: post.content }}
      />

      {relatedPosts.length > 0 && (
        <section className="mt-10" aria-labelledby="relacionado">
          <h2 id="relacionado" className="font-serif text-xl font-semibold mb-4">
            {T("blog.related").replace("{topic}", clusterTitle || "")}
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
          {clusterTitle && (
            <Link
              href={clusterHubPath(clusterSlug || "")}
              className="inline-block mt-4 text-sm text-[#88B078] hover:underline"
            >
              {T("blog.viewAllTopic")}
            </Link>
          )}
        </section>
      )}

      <hr className="my-8 border-[#E8E8E8]" />
      <p className="text-xs text-[#666666]">{T("blog.disclaimer")}</p>
    </article>
  )
}
