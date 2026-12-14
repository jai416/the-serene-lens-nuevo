import type { Metadata } from "next"
import Link from "next/link"
import { db } from "@/lib/db"
import { BLOG_CLUSTERS, clusterHubPath, resolveClusterPosts } from "@/lib/blog-clusters"

/**
 * Índice de temas (clusters SEO). Renderizado en runtime: cuenta los
 * artículos publicados por cluster consultando la BD.
 */
export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Temas de cuidado de la piel | The Serene Lens",
  description:
    "Todos los temas de Our Blog de The Serene Lens: problemas de piel, ingredientes, protección solar, rutinas y cuidado básico."
}

export default async function BlogTopicsPage() {
  const posts = await db.blogPost.findMany({
    where: { published: true },
    select: {
      id: true,
      title: true,
      slug: true,
      excerpt: true,
      category: true,
      readTime: true,
      publishedAt: true,
      cluster: true,
      clusterRole: true
    },
    orderBy: { publishedAt: "desc" }
  })

  const clusters = BLOG_CLUSTERS.map((cluster) => ({
    cluster,
    count: resolveClusterPosts(cluster, posts).length
  }))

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
          <span className="text-[#1A1A1A]">Temas</span>
        </nav>

        <h1 className="font-serif text-3xl sm:text-4xl lg:text-5xl font-semibold leading-tight mb-4">
          Temas de cuidado de la piel
        </h1>
        <p className="text-[#666666] leading-relaxed mb-8">
          Cada tema reúne una guía principal y los artículos de apoyo que la complementan. Si tu problema es concreto,
          empieza por su tema y ve bajando hasta el artículo que necesitas.
        </p>

        <div className="space-y-4">
          {clusters.map(({ cluster, count }) => (
            <article key={cluster.slug} className="border border-[#E8E4DC] rounded-xl p-5 bg-white">
              <div className="text-xs uppercase tracking-wide text-[#666666] mb-2">
                {cluster.category} · {count} {count === 1 ? "artículo" : "artículos"}
              </div>
              <h2 className="font-serif text-lg font-semibold mb-2">
                <Link href={clusterHubPath(cluster.slug)} className="hover:underline">
                  {cluster.title}
                </Link>
              </h2>
              <p className="text-sm text-[#666666] leading-relaxed">{cluster.description}</p>
            </article>
          ))}
        </div>
      </div>
    </div>
  )
}
