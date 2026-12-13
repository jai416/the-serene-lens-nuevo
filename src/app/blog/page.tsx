import { getBlogFeed, BLOG_POSTS_PER_PAGE } from "@/lib/blog-feed"
import type { Metadata } from "next"
import BlogClient from "./blog-client"
import type { BlogPost } from "./blog-client"

/**
 * ISR: la lista del blog es contenido editorial (no depende de la sesión del
 * usuario), así que se prerenderiza y se regenera cada 5 minutos. Antes era
 * `force-dynamic` ⇒ 2 consultas a Supabase en CADA request y `cache-control:
 * private, no-cache` (imposible de cachear en el edge).
 *
 * La consulta a la BD vive en `@/lib/blog-feed` y es tolerante a fallos: si la
 * BD no responde durante el BUILD, el listado se degrada a vacío en vez de
 * abortar el build (ver `src/app/__tests__/build-db-independence.test.ts`).
 */
export const revalidate = 300

export const metadata: Metadata = {
  title: "Blog de Skincare",
  description: "Artículos sobre cuidado de la piel, ingredientes activos, rutinas y tendencias en skincare.",
  openGraph: {
    title: "Blog de Skincare | The Serene Lens"
  }
}

export default async function BlogPage() {
  const { posts, total } = await getBlogFeed(BLOG_POSTS_PER_PAGE)

  const totalPages = Math.ceil(total / BLOG_POSTS_PER_PAGE) || 1

  return <BlogClient initialPosts={posts as BlogPost[]} initialTotalPages={totalPages} />
}
