import { describe, it, expect } from "vitest"
import fs from "node:fs"
import path from "node:path"

/**
 * GUARDIA DE BUILD — el build de producción NO puede depender de la base de datos.
 *
 * INCIDENTE REAL (13-dic-2026): `next build` prerenderiza las páginas estáticas
 * y las que consultan la BD. Desde la red del build de Render la BD no es
 * accesible de forma fiable, así que el prerender de los artículos del blog
 * lanzaba "timeout exceeded when trying to connect" y el build moría con
 * "Export encountered an error on /blog/[slug]/page, exiting the build".
 * Resultado: 5 despliegues fallidos seguidos y ninguna versión nueva en
 * producción. En CI no se reproducía porque la base de datos efímera del runner
 * está VACÍA ⇒ no hay filas ⇒ no hay nada que prerenderizar.
 *
 * REGLA que impone este test:
 *   1. Una página que consulta la BD (`db.`) DEBE declararse dinámica
 *      (`export const dynamic = "force-dynamic"`) ⇒ nunca se prerenderiza.
 *   2. Una página NO puede generar rutas estáticas a partir de la BD
 *      (`generateStaticParams` + `db.` = consulta en tiempo de build).
 *   3. El sitemap se genera en runtime, nunca en el build.
 *
 * Las páginas que consultan la BD de forma tolerante (que degradan a vacío si
 * falla) pueden aislar la consulta en un helper de `src/lib/` y no tocar `db.`
 * desde la página: así la regla 1 sigue siendo mecánica y verificable.
 */
const APP_DIR = path.join(process.cwd(), "src", "app")

const FORCE_DYNAMIC = /export\s+const\s+dynamic\s*=\s*["']force-dynamic["']/

function collectPages(dir: string): string[] {
  const found: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) found.push(...collectPages(full))
    else if (entry.name === "page.tsx") found.push(full)
  }
  return found
}

/** Elimina comentarios para no contar menciones a `db.` dentro de la documentación. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1")
}

function relative(file: string): string {
  return path.relative(process.cwd(), file)
}

const pages = collectPages(APP_DIR)

describe("el build no depende de la base de datos", () => {
  it("hay páginas que analizar", () => {
    expect(pages.length).toBeGreaterThan(10)
  })

  it("ninguna página consulta la BD sin declararse dinámica", () => {
    const offenders = pages.filter((file) => {
      const source = stripComments(fs.readFileSync(file, "utf-8"))
      if (!/\bdb\./.test(source)) return false
      return !FORCE_DYNAMIC.test(source)
    })

    expect(offenders.map(relative)).toEqual([])
  })

  it("ninguna página genera rutas estáticas a partir de la BD", () => {
    const offenders = pages.filter((file) => {
      const source = stripComments(fs.readFileSync(file, "utf-8"))
      return source.includes("generateStaticParams") && /\bdb\./.test(source)
    })

    expect(offenders.map(relative)).toEqual([])
  })

  it("el sitemap se genera en runtime, no en el build", () => {
    const source = fs.readFileSync(path.join(APP_DIR, "sitemap.ts"), "utf-8")
    expect(FORCE_DYNAMIC.test(source)).toBe(true)
  })
})
