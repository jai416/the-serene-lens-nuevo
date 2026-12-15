import { describe, it, expect } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { jsonLdString } from "@/lib/json-ld"

/**
 * Guardian de robustez del JSON-LD y de los mensajes de validación.
 *
 * - El JSON-LD va dentro de un <script>: si un texto editable (título de
 *   artículo, nombre de producto) contiene "</script>", el HTML se cierra
 *   antes de tiempo y se puede inyectar contenido. El serializador escapa "<".
 * - Los mensajes de Zod se muestran tal cual al usuario: si van en inglés en
 *   una interfaz en español, el registro falla con un mensaje incomprensible.
 */

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      if (entry === "__tests__") continue
      walk(full, out)
    } else if (/\.tsx?$/.test(full)) out.push(full)
  }
  return out
}

const SRC = join(process.cwd(), "src")

describe("JSON-LD seguro", () => {
  it("escapa '<' para que el contenido no pueda cerrar el <script>", () => {
    const dangerous = { title: "Cierre </script><script>alert(1)</script>" }
    const out = jsonLdString(dangerous)
    expect(out).not.toContain("</script>")
    expect(out).not.toContain("<")
    // sigue siendo JSON válido con el mismo contenido
    expect(JSON.parse(out).title).toBe(dangerous.title)
  })

  it("mantiene el escapado en las páginas que inyectan JSON-LD", () => {
    const offenders: string[] = []
    for (const file of walk(SRC)) {
      const text = readFileSync(file, "utf-8")
      if (!text.includes("application/ld+json")) continue
      if (text.includes("__html: JSON.stringify(")) {
        offenders.push(relative(process.cwd(), file))
      }
    }
    expect(offenders).toEqual([])
  })
})

describe("mensajes de validación en español", () => {
  it("registerSchema explica los errores en español", () => {
    const source = readFileSync(join(SRC, "lib/validations/index.ts"), "utf-8")
    const block = source.slice(source.indexOf("export const registerSchema"))
    const messages = [...block.matchAll(/"([^"]{12,})"/g)].map((m) => m[1])
    const spanish = messages.filter((m) => /[áéíóúñ¿¡]/.test(m) || /Introduce|Escribe|debe tener|demasiad/i.test(m))
    expect(spanish.length).toBeGreaterThanOrEqual(4)
  })
})
