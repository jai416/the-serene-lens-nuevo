/**
 * M3.5.31 — CLI del motor de producción visual (Growth Engine).
 *
 * Toma un resultado editorial EXISTENTE (borrador JSON del pipeline) y
 * produce sus recursos visuales: slides PNG 1080×1350, preview y PDF.
 *
 * Uso:
 *   npx tsx scripts/produce-visuals.ts --draft=data/editorial-inputs/mi-carrusel.json
 *
 *   Opcional (propaga el estado de revisión desde la custodia):
 *     --run-dir=data/editorial-artifacts/<runId>   (lee evaluation.json + manifest.json)
 *     --status=NEEDS_REVIEW                        (estado explícito)
 *     --platform=INSTAGRAM --no-pdf --no-preview
 *     --out-root=data/visual-artifacts
 *
 * SIN proveedores externos: Chromium local (Playwright) + pdf-lib.
 * No imprime secretos ni variables de entorno.
 */

import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { produceCarouselVisuals } from "@/lib/visual"
import type { EditorialCarouselDraft, EditorialStatus } from "@/lib/visual"

function flagValue(argv: string[], name: string): string | null {
  const hit = argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  if (!hit) return null
  if (hit === `--${name}`) return ""
  return hit.slice(name.length + 3)
}

function readJson(p: string): unknown {
  return JSON.parse(fs.readFileSync(p, "utf8"))
}

/** Carga el estado editorial desde un runDir de custodia (solo lectura). */
function loadStatusFromRunDir(runDir: string): EditorialStatus {
  const evalPath = path.join(runDir, "evaluation.json")
  const manPath = path.join(runDir, "manifest.json")
  const ev = fs.existsSync(evalPath) ? (readJson(evalPath) as Record<string, unknown>) : {}
  const man = fs.existsSync(manPath) ? (readJson(manPath) as Record<string, unknown>) : {}
  return {
    validationStatus: (ev.validationStatus as string) ?? (man.finalState as string) ?? undefined,
    finalState: (man.finalState as string) ?? undefined,
    runId: (man.runId as string) ?? path.basename(runDir),
    briefId: (man.briefId as string) ?? (ev.briefId as string) ?? undefined,
    model: (man.model as string) ?? (ev.model as string) ?? undefined,
    claimStatuses: (ev.claimStatuses as EditorialStatus["claimStatuses"]) ?? [],
  }
}

export async function main(argv: string[]): Promise<number> {
  try {
    const draftPath = flagValue(argv, "draft")
    if (!draftPath) {
      console.error("Uso: produce-visuals.ts --draft=<ruta.json> [--run-dir=<dir>] [--status=<STATE>] [--platform=INSTAGRAM] [--no-pdf] [--no-preview] [--out-root=<dir>]")
      return 1
    }
    if (!fs.existsSync(draftPath)) {
      console.error(`--draft: el archivo no existe: ${draftPath}`)
      return 1
    }

    const draft = readJson(draftPath) as EditorialCarouselDraft

    // Estado editorial: prioridad a --status explícito, luego --run-dir
    const statusFlag = flagValue(argv, "status")
    const runDir = flagValue(argv, "run-dir")
    let editorialStatus: EditorialStatus | undefined
    if (statusFlag) {
      editorialStatus = { validationStatus: statusFlag }
    } else if (runDir) {
      if (!fs.existsSync(runDir)) {
        console.error(`--run-dir: no existe: ${runDir}`)
        return 1
      }
      editorialStatus = loadStatusFromRunDir(runDir)
    }

    const result = await produceCarouselVisuals(draft, {
      editorialStatus,
      platform: flagValue(argv, "platform") || "INSTAGRAM",
      withPdf: !argv.includes("--no-pdf"),
      withPreview: !argv.includes("--no-preview"),
      outRoot: flagValue(argv, "out-root") || undefined,
    })

    console.log("=== PRODUCCIÓN VISUAL (M3.5.33 · Growth Engine) ===")
    console.log(`ProductionId: ${result.productionId}`)
    console.log(`Estado editorial: ${result.editorialStatus.validationStatus ?? "sin estado"} (conservado, no modificado)`)
    console.log(`Diapositivas: ${result.checks.slideCount} · roles distintos: ${result.checks.distinctRoles} · resolución: ${result.checks.exactResolution ? "1080×1350 ✓" : "✗"} · 4:5 ✓ · sin desbordes: ${result.checks.noOverflow ? "✓" : "✗"} · fuente mín: ${result.checks.minFontSize}px`)
    console.log(`Directorio: ${result.dir}`)
    for (const s of result.slides) {
      console.log(`  - ${s.file} (${s.width}×${s.height}, ${s.bytes} B, rol=${s.role}, sha256 ${s.sha256.slice(0, 12)}…)`)
    }
    if (result.previewPath) console.log(`  - preview: ${path.basename(result.previewPath)}`)
    if (result.pdfPath) console.log(`  - pdf: ${path.basename(result.pdfPath)}`)
    console.log(`  - informe: ${path.basename(result.reportPath)} · estado: ${path.basename(result.statusPath)} · entrada: ${path.basename(result.inputPath)}`)
    for (const w of result.warnings) console.log(`⚠ ${w}`)
    return 0
  } catch (e) {
    console.error(`ERROR: ${e instanceof Error ? e.message : String(e)}`)
    return 1
  }
}

// Ejecución directa SOLO al invocar el script (al importarlo en tests no corre).
const invokedDirectly = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) {
  main(process.argv.slice(2)).then((code) => process.exit(code))
}
