import { notFound } from "next/navigation"
import type { Metadata } from "next"
import Link from "next/link"
import { db } from "@/lib/db"
import { Badge } from "@/components/ui/badge"
import { formatDate } from "@/lib/utils"
import { BLOG_CLUSTERS, clusterHubPath, getCluster, resolveClusterPosts } from "@/lib/blog-clusters"

/**
 * Hub de un cluster SEO ("pilar").
 *
 * Renderizado EN RUNTIME (SSR), nunca en el build: la página consulta la BD
 * (igual que `/blog/[slug]`), y el build de Render no puede permitirse
 * depender de la base de datos (ver el comentario de `/blog/[slug]/page.tsx`).
 */
export const dynamic = "force-dynamic"

const POST_SELECT = {
  id: true,
  title: true,
  slug: true,
  excerpt: true,
  category: true,
  readTime: true,
  publishedAt: true,
  cluster: true,
  clusterRole: true
} as const

export async function generateMetadata({ params }: { params: Promise<{ cluster: string }> }): Promise<Metadata> {
  const { cluster } = await params
  const definition = getCluster(cluster)
  if (!definition) return { title: "Tema no encontrado | The Serene Lens" }
  return {
    title: `${definition.title} | The Serene Lens`,
    description: definition.description,
    alternates: { canonical: clusterHubPath(definition.slug) },
    openGraph: {
      title: definition.title,
      description: definition.description,
      type: "website"
    }
  }
}

export default async function ClusterTopicPage({ params }: { params: Promise<{ cluster: string }> }) {
  const { cluster } = await params
  const definition = getCluster(cluster)
  if (!definition) notFound()

  const posts = await db.blogPost.findMany({
    where: { published: true },
    select: POST_SELECT,
    orderBy: { publishedAt: "desc" }
  })

  const members = resolveClusterPosts(definition, posts)
  const pillars = members.filter((p) => p.clusterRole === "pillar")
  const comparisons = members.filter((p) => p.clusterRole === "comparison")
  const supports = members.filter((p) => p.clusterRole === "support")

  return (
    <div className="min-h-screen pt-24 pb-16 px-4">
      <div className="max-w-3xl mx-auto">
        <nav className="flex items-center gap-2 text-xs text-[#666666] mb-4" aria-label="Breadcrumb">
          <Link href="/" className="hover:text-[#1A1A1A]">
            Inicio
          </Link>
          <span>/</span>
          <Link href="/blog" className="hover:text-[#1A1A1A]">
            Blog
          </Link>
          <span>/</span>
          <Link href="/blog/topic" className="hover:text-[#1A1A1A]">
            Temas
          </Link>
          <span>/</span>
          <span className="text-[#1A1A1A] truncate max-w-[220px]">{definition.title}</span>
        </nav>

        <Badge variant="secondary" className="mb-4 rounded-full px-4 py-1.5">
          {definition.category}
        </Badge>

        <h1 className="font-serif text-3xl sm:text-4xl lg:text-5xl font-semibold leading-tight mb-4">
          {definition.title}
        </h1>

        <p className="text-[#666666] leading-relaxed mb-3">{definition.description}</p>

        <p className="text-sm text-[#666666] mb-8">
          {members.length} {members.length === 1 ? "artículo" : "artículos"} en este tema ·{" "}
          <Link href="/blog/topic" className="underline hover:text-[#1A1A1A]">
            Ver todos los temas
          </Link>
        </p>

        {pillars.length > 0 && (
          <section className="mb-10">
            <h2 className="font-serif text-xl font-semibold mb-4">Guía principal</h2>
            <div className="space-y-4">
              {pillars.map((post) => (
                <PostCard key={post.id} post={post} />
              ))}
            </div>
          </section>
        )}

        {comparisons.length > 0 && (
          <section className="mb-10">
            <h2 className="font-serif text-xl font-semibold mb-4">Comparativas</h2>
            <div className="space-y-4">
              {comparisons.map((post) => (
                <PostCard key={post.id} post={post} />
              ))}
            </div>
          </section>
        )}

        {supports.length > 0 && (
          <section className="mb-10">
            <h2 className="font-serif text-xl font-semibold mb-4">Artículos del tema</h2>
            <div className="space-y-4">
              {supports.map((post) => (
                <PostCard key={post.id} post={post} />
              ))}
            </div>
          </section>
        )}

        {members.length === 0 && (
          <p className="text-[#666666]">Todavía no hay artículos publicados en este tema. Vuelve pronto.</p>
        )}
      </div>
    </div>
  )
}

function PostCard({
  post
}: {
  post: {
    title: string
    slug: string
    excerpt: string | null
    category: string
    readTime: number | null
    publishedAt: Date | null
  }
}) {
  return (
    <article className="border border-[#E8E4DC] rounded-xl p-5 bg-white">
      <div className="flex items-center gap-3 text-xs text-[#666666] mb-2">
        <span className="uppercase tracking-wide">{post.category}</span>
        {post.readTime && <span>· {post.readTime} min</span>}
        {post.publishedAt && <span>· {formatDate(post.publishedAt)}</span>}
      </div>
      <h3 className="font-serif text-lg font-semibold mb-2">
        <Link href={`/blog/${post.slug}`} className="hover:underline">
          {post.title}
        </Link>
      </h3>
      {post.excerpt && <p className="text-sm text-[#666666] leading-relaxed">{post.excerpt}</p>}
    </article>
  )
}
