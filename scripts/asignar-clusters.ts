/**
 * Asigna el cluster SEO a cada artículo del blog.
 *
 * Contexto: las guías de "clusters" (hubs temáticos en `/blog/topic/<slug>`)
 * funcionan SIN tocar la base de datos (el hub calcula la pertenencia por
 * palabras clave en tiempo de render). Este script existe para **persistir**
 * esa asignación cuando se quiere un reparto curado y estable.
 *
 * Modo por defecto: DRY-RUN (sólo muestra el plan, no escribe nada).
 * Con `--apply` escribe `cluster` y `clusterRole` en `BlogPost`.
 *
 * Uso:
 *   npx tsx scripts/asignar-clusters.ts            # dry-run (no escribe)
 *   npx tsx scripts/asignar-clusters.ts --apply    # escribe en la BD
 *
 * Notas:
 *   - Sólo lee/escribe las columnas `cluster` y `clusterRole` de `BlogPost`.
 *   - La URL de la BD se reescribe al puerto 6543 (transaction mode) del
 *     pooler de Supabase: el 5432 (session mode) no completa el handshake
 *     desde esta red.
 */
import "dotenv/config"
import { Pool } from "pg"
import { assignClusterByKeywords, roleForPost } from "../src/lib/blog-clusters"

function resolveDatabaseUrl(): string {
  const raw = process.env.DATABASE_URL
  if (!raw) throw new Error("DATABASE_URL no está definida")
  const url = new URL(raw)
  if (url.port === "5432") url.port = "6543"
  url.search = ""
  return url.toString()
}

type PostRow = {
  id: string
  title: string
  slug: string
  excerpt: string
  category: string
  tags: string | null
  cluster: string | null
  clusterRole: string | null
  published: boolean
}

async function main() {
  const apply = process.argv.includes("--apply")
  const pool = new Pool({ connectionString: resolveDatabaseUrl() })

  try {
    const { rows } = await pool.query<PostRow>(
      `SELECT id, title, slug, excerpt, category, tags, cluster, "clusterRole", published
         FROM "BlogPost"
        ORDER BY "createdAt" ASC`
    )

    let changed = 0
    const plan: Array<{ slug: string; from: string; to: string; role: string }> = []

    for (const post of rows) {
      const auto = assignClusterByKeywords({
        title: post.title,
        slug: post.slug,
        excerpt: post.excerpt,
        category: post.category,
        tags: post.tags
      })

      if (!auto) continue

      const role = post.cluster ? (post.clusterRole ?? roleForPost(post, post.cluster)) : auto.clusterRole
      if (post.cluster === auto.cluster && post.clusterRole === role) continue

      plan.push({
        slug: post.slug,
        from: post.cluster ?? "(null)",
        to: auto.cluster,
        role
      })
      changed += 1

      if (apply) {
        await pool.query(`UPDATE "BlogPost" SET cluster = $1, "clusterRole" = $2 WHERE id = $3`, [
          auto.cluster,
          role,
          post.id
        ])
      }
    }

    console.log(`Artículos analizados: ${rows.length}`)
    console.log(`Cambios de cluster: ${changed}`)
    for (const item of plan) {
      console.log(`  ${item.slug}: ${item.from} → ${item.to} (${item.role})`)
    }

    if (!apply) {
      console.log("\nDRY-RUN: no se ha escrito nada. Usa --apply para persistir.")
    } else {
      console.log(`\nAPPLIED: ${changed} artículos actualizados.`)
    }
  } finally {
    await pool.end()
  }
}

main().catch((error) => {
  console.error("asignar-clusters:", error instanceof Error ? error.message : String(error))
  process.exit(1)
})
