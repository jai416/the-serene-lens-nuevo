import { describe, it, expect } from "vitest"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

/**
 * Guardas de las 7 correcciones de UX/accesibilidad (Ronda "7 ítems").
 *
 * Estas reglas ya se aplicaron a mano en el repo; este test existe para que
 * el CI no deje volver a colarse:
 *   1. <Link> envolviendo un <Button> (HTML interactivo anidado + foco doble).
 *   2. Overlays modales sin role="dialog" / aria-modal.
 *   3. Botones de cierre de overlay sin nombre accesible.
 *   4. /analysis/results/[id] indexable y /analysis/ fuera de PRIVATE_PATHS.
 *   5. Badge "AHORRA" con descuento <= 0 (publicidad engañosa).
 *   6. Dashboard con métricas inventadas (progressScore) o sin EvolutionChart.
 *   7. Button sin soporte asChild / ausencia de ui/dialog.tsx.
 */

const ROOT = join(process.cwd(), "src")

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) walk(full, out)
    else if (/\.tsx?$/.test(entry)) out.push(full)
  }
  return out
}

const FILES = walk(ROOT)
const TSX_FILES = FILES.filter((f) => f.endsWith(".tsx"))
const rel = (f: string) => f.slice(ROOT.length + 1)

describe("UX — guardas de accesibilidad", () => {
  it("hay código que vigilar", () => {
    expect(FILES.length).toBeGreaterThan(50)
  })

  it("1) ningún <Link> envuelve un <Button>", () => {
    const offenders: string[] = []
    for (const file of TSX_FILES) {
      const src = readFileSync(file, "utf8")
      // <Button ...>…</Button> seguido de </Link> ⇒ Button dentro de Link.
      if (/<\/Button>\s*<\/Link>/.test(src)) offenders.push(rel(file))
    }
    expect(offenders).toEqual([])
  })

  it("2) todo overlay modal declara role=dialog y aria-modal", () => {
    const offenders: string[] = []
    for (const file of TSX_FILES) {
      const src = readFileSync(file, "utf8")
      if (!/aria-modal/.test(src)) continue
      if (!/role=["']dialog["']/.test(src)) offenders.push(rel(file))
    }
    expect(offenders).toEqual([])
  })

  it("3) los overlays con cierre manual tienen nombre accesible", () => {
    const offenders: string[] = []
    for (const file of TSX_FILES) {
      const src = readFileSync(file, "utf8")
      // Un overlay "fixed inset-0" propio debe ser un diálogo con aria-label
      // en el botón de cierre.
      if (!/fixed inset-0/.test(src)) continue
      if (!/role=["']dialog["']/.test(src)) continue
      if (!/aria-label=["'][^"']+["']/.test(src)) offenders.push(rel(file))
    }
    expect(offenders).toEqual([])
  })

  it("4) los resultados de análisis no son indexables y /analysis/ está en PRIVATE_PATHS", () => {
    const layout = join(ROOT, "app", "analysis", "results", "[id]", "layout.tsx")
    expect(existsSync(layout)).toBe(true)
    const layoutSrc = readFileSync(layout, "utf8")
    expect(layoutSrc).toMatch(/index:\s*false/)
    expect(layoutSrc).toMatch(/follow:\s*false/)

    const robots = readFileSync(join(ROOT, "app", "robots.ts"), "utf8")
    expect(robots).toContain("/analysis/")
  })

  it("5) el badge AHORRA sólo se pinta con descuento positivo", () => {
    const pricing = readFileSync(join(ROOT, "lib", "pricing.ts"), "utf8")
    expect(pricing).toContain("annualSavingsPercent")

    const page = readFileSync(join(ROOT, "app", "pricing", "page.tsx"), "utf8")
    expect(page).toMatch(/annualSavingsPercent\([^)]*\)\s*>\s*0/)
    // No queda ningún descuento fijo escrito a mano.
    expect(page).not.toMatch(/AHORRA\s+16\s*%/)
  })

  it("6) el dashboard no inventa métricas y usa el EvolutionChart real", () => {
    const dash = readFileSync(join(ROOT, "app", "dashboard", "page.tsx"), "utf8")
    expect(dash).not.toContain("progressScore")
    expect(dash).toContain("EvolutionChart")
  })

  it("7) Button soporta asChild y existe ui/dialog.tsx", () => {
    const button = readFileSync(join(ROOT, "components", "ui", "button.tsx"), "utf8")
    expect(button).toContain("asChild")
    expect(button).toContain("cloneElement")
    // El Slot de Radix llama a React.createContext en el ámbito del módulo y
    // rompe el build de servidor (RSC): no debe volver a entrar aquí.
    expect(button).not.toContain("@radix-ui/react-slot")

    const dialog = join(ROOT, "components", "ui", "dialog.tsx")
    expect(existsSync(dialog)).toBe(true)
    const dialogSrc = readFileSync(dialog, "utf8")
    expect(dialogSrc).toContain("@radix-ui/react-dialog")
    expect(dialogSrc).toContain("aria-label")
  })
})
