/**
 * Entorno de los tests del motor visual (M3.5.31-33).
 *
 * Estos tests tienen dos dependencias EXTERNAS al repo:
 *
 *  1. **Chromium de Playwright** (para las mediciones geométricas reales y la
 *     producción de PNG/PDF). En CI se instala con
 *     `npx playwright install --with-deps chromium`; en una máquina sin
 *     navegador los bloques afectados se saltan (visibles como `skipped`, no
 *     como un falso "passed").
 *  2. **Los artefactos editoriales de M3.5.30** (`data/editorial-inputs/` y
 *     `data/editorial-artifacts/`). El directorio `data/` está en
 *     `.gitignore` a propósito (son artefactos de producción, no código), así
 *     que **no existe en CI ni en un clon limpio**. Los tests que dependen de
 *     él se saltan si no está.
 *
 * Regla: un test que depende del entorno se SALTA de forma explícita; nunca
 * se convierte en un "passed" que no ha probado nada.
 */

import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { chromium } from "@playwright/test"

/** Fixture editorial real de M3.5.30 (borrador de entrada). */
export const M3530_DRAFT_PATH = path.join(
  process.cwd(),
  "data",
  "editorial-inputs",
  "primer-carrusel-protector-solar.json"
)

/** Carpeta de artefactos del run real de M3.5.30. */
export const M3530_RUN_PATH = path.join(process.cwd(), "data", "editorial-artifacts", "2026-11-26T14-22-35-797Z-2c10b9")

/** ¿Existe el borrador editorial de M3.5.30? */
export function hasEditorialFixture(): boolean {
  return fs.existsSync(M3530_DRAFT_PATH)
}

/** ¿Existe la carpeta de artefactos del run de M3.5.30? */
export function hasEditorialRun(): boolean {
  return fs.existsSync(M3530_RUN_PATH)
}

/**
 * ¿Hay un Chromium utilizable?
 *
 * Mismo orden de resolución que `src/lib/visual/renderer.ts`:
 *   1. el binario por defecto de Playwright (si el entorno lo tiene),
 *   2. `PLAYWRIGHT_CHROMIUM_PATH`,
 *   3. barrido de `~/.cache/ms-playwright/chromium-*`.
 */
export function hasChromium(): boolean {
  const envPath = process.env.PLAYWRIGHT_CHROMIUM_PATH
  if (envPath && fs.existsSync(envPath)) return true

  try {
    const p = chromium.executablePath()
    if (p && fs.existsSync(p)) return true
  } catch {
    // Playwright no tiene ningún navegador registrado.
  }

  const cacheDir = path.join(os.homedir(), ".cache", "ms-playwright")
  try {
    for (const d of fs.readdirSync(cacheDir)) {
      if (!d.startsWith("chromium-") || d.includes("headless")) continue
      for (const rel of ["chrome-linux/chrome", "chrome-linux64/chrome"]) {
        if (fs.existsSync(path.join(cacheDir, d, rel))) return true
      }
    }
  } catch {
    // no hay caché de Playwright
  }

  return false
}
