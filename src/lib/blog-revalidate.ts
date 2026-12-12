import { revalidatePath } from "next/cache"

/**
 * Revalidación on-demand del blog.
 *
 * CONTEXTO (por qué existe):
 * Desde la fase de optimización de TTFB las páginas públicas se sirven con ISR:
 *   - `/blog`        → `export const revalidate = 300`
 *   - `/blog/[slug]` → `export const revalidate = 300` + `generateStaticParams()`
 * Sin una invalidación explícita, un post nuevo o editado tarda hasta 5 minutos
 * en verse en la web.
 *
 * Antes de esto la ruta de admin ya llamaba `revalidateTag("blog-posts", "max")`,
 * pero ESA ETIQUETA NO APUNTABA A NADA: ninguna consulta del blog está
 * envuelta en `use cache` + `cacheTag("blog-posts")`, así que la etiqueta no
 * invalidaba ninguna caché. El resultado era que el admin publicaba y el
 * listado/ficha seguían sirviendo la copia ISR vieja.
 *
 * `revalidatePath` marca la ruta para revalidar; la regeneración ocurre en la
 * siguiente visita a esa ruta (docs Next.js 16, Route Handlers).
 *
 * Semántica de Next.js 16 que se respeta aquí:
 *   - Path literal (`/blog`, `/blog/mi-post`) → se omite el parámetro `type`.
 *   - Path con segmento dinámico (`/blog/[slug]`) → el parámetro `type` es
 *     OBLIGATORIO y debe ser `"page"`.
 */
export function revalidateBlogPaths(slugs: (string | null | undefined)[] = []): void {
  // 1) Listado: la primera página que ve el usuario en /blog.
  revalidatePath("/blog")

  // 2) Ficha de cada post afectado (path literal → sin parámetro `type`).
  //    Se deduplican para no revalidar dos veces el mismo slug.
  const seen = new Set<string>()
  for (const slug of slugs) {
    const clean = typeof slug === "string" ? slug.trim() : ""
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    revalidatePath(`/blog/${clean}`)
  }

  // 3) Todas las fichas del blog (`/blog/[slug]`, patrón + type obligatorio).
  //    Cubre los renombrados de slug: la URL antigua también queda invalidada.
  revalidatePath("/blog/[slug]", "page")

  // ────────────────────────────────────────────────────────────────────────────
  // FUTURO — PURGA DEL CDN (solo si algún día hay dominio propio + Cloudflare)
  //
  // `revalidatePath` solo invalida la caché del SERVIDOR de Next.js. La caché
  // del BORDE (Cloudflare) NO soporta revalidación on-demand: seguiría
  // sirviendo el HTML viejo hasta expirar su TTL (1 h en las páginas estáticas,
  // 5 min en las ISR).
  //
  // Cuando se compre el dominio y se active la regla "Cache Everything" de
  // Cloudflare, este es el sitio EXACTO donde purgar el edge: después de las
  // llamadas de arriba y sin que un fallo del CDN pueda tumbar la publicación.
  //
  //   const zone = process.env.CLOUDFLARE_ZONE_ID
  //   const token = process.env.CLOUDFLARE_API_TOKEN
  //   if (zone && token) {
  //     const base = process.env.NEXT_PUBLIC_APP_URL
  //     const files = ["/blog", ...Array.from(seen)].map((p) => `${base}/blog/${p}`)
  //     await fetch(`https://api.cloudflare.com/client/v4/zones/${zone}/purge_cache`, {
  //       method: "POST",
  //       headers: {
  //         Authorization: `Bearer ${token}`,
  //         "Content-Type": "application/json",
  //       },
  //       body: JSON.stringify({ files }),
  //     }).catch(() => undefined) // nunca debe hacer fallar el post
  //   }
  //
  // Requisitos: token de Cloudflare con permiso "Cache Purge" + la zona del
  // dominio. El token nunca debe imprimirse ni aparecer en logs.
  // ────────────────────────────────────────────────────────────────────────────
}
