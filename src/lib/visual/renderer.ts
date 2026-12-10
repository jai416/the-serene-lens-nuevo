/**
 * M3.5.31 — Renderer local de diapositivas (sin proveedores externos).
 *
 * Usa Playwright + Chromium YA instalados en la máquina. Detalle crítico
 * verificado en la inspección: el Chromium por defecto de Playwright
 * (build 1228) NO está descargado; sí lo están los builds 1148 y 1243.
 * Por eso la resolución del binario prueba, en orden:
 *   1. binario por defecto de Playwright (si el entorno lo tiene),
 *   2. PLAYWRIGHT_CHROMIUM_PATH (override explícito),
 *   3. barrido de ~/.cache/ms-playwright/chromium-* (cualquier build).
 *
 * Garantías:
 *  - PNG exacto 1080×1350 (deviceScaleFactor=1, viewport exacto).
 *  - Anti-desborde DETERMINISTA: tras el script de auto-ajuste, se mide cada
 *    bloque `data-fit` y el lienzo; cualquier desborde → error (la
 *    producción FALLA en lugar de entregar texto cortado).
 *  - Sin red: las páginas se cargan desde cadenas HTML (setContent).
 */

import { chromium, type Browser, type Page } from "@playwright/test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { THEME } from "./theme"

/** Resultado de la medición anti-desborde de una página. */
export interface OverflowReport {
  overflow: string[]
  minFontSize: number
}

function candidateBinaries(): string[] {
  const list: string[] = []
  const envPath = process.env.PLAYWRIGHT_CHROMIUM_PATH
  if (envPath) list.push(envPath)
  const cacheDir = path.join(os.homedir(), ".cache", "ms-playwright")
  try {
    const entries = fs.readdirSync(cacheDir).filter((d) => d.startsWith("chromium-") && !d.includes("headless"))
    // Orden numérico descendente (build más reciente primero)
    entries.sort((a, b) => {
      const na = Number(a.split("-")[1]) || 0
      const nb = Number(b.split("-")[1]) || 0
      return nb - na
    })
    for (const d of entries) {
      for (const rel of ["chrome-linux/chrome", "chrome-linux64/chrome"]) {
        const p = path.join(cacheDir, d, rel)
        if (fs.existsSync(p)) list.push(p)
      }
    }
  } catch {
    // cache inexistente → solo defaults
  }
  return list
}

/**
 * Lanza Chromium probando el binario por defecto y luego los candidatos
 * locales. Lanza un error claro si ninguno está disponible.
 */
export async function launchBrowser(): Promise<Browser> {
  try {
    return await chromium.launch({ headless: true })
  } catch {
    // default del paquete no disponible → candidatos locales
  }
  const errors: string[] = []
  for (const exe of candidateBinaries()) {
    try {
      return await chromium.launch({ headless: true, executablePath: exe })
    } catch (e) {
      errors.push(`${path.basename(path.dirname(exe))}: ${e instanceof Error ? e.message.slice(0, 120) : String(e)}`)
    }
  }
  throw new Error(
    "No se encontró un Chromium utilizable. Instálalo con `npx playwright install chromium` o exporta PLAYWRIGHT_CHROMIUM_PATH. " +
      `Intentos: ${errors.join(" | ") || "sin candidatos (sin ~/.cache/ms-playwright)"}`
  )
}

/**
 * Mide desbordes y tamaño de fuente mínimo aplicado tras el auto-ajuste.
 * Ejecuta en el contexto de la página YA renderizada.
 */
async function measureOverflow(page: Page): Promise<OverflowReport> {
  return page.evaluate(() => {
    const overflow: string[] = []
    let minFontSize = Infinity

    // 1) Fuente mínima aplicada tras el auto-ajuste (legibilidad)
    const fits = document.querySelectorAll<HTMLElement>("[data-fit]")
    fits.forEach((el) => {
      const size = parseFloat(window.getComputedStyle(el).fontSize)
      if (Number.isFinite(size)) minFontSize = Math.min(minFontSize, size)
    })

    // 2) Nivel REAL de desborde: el .stage tiene altura fija (flex) y sus
    //    hijos no se encogen (flex:0 0 auto) → scrollHeight acumula el
    //    exceso de TODO el contenido. Un solo punto de medición evita los
    //    falsos positivos por altura auto de los bloques individuales.
    const stage = document.querySelector<HTMLElement>(".stage")
    if (stage && stage.scrollHeight > stage.clientHeight + 1) {
      overflow.push(
        `.stage scrollH=${stage.scrollHeight} > clientH=${stage.clientHeight} (contenido total no cabe)`
      )
    }

    // 3) Documento/lienzo: nada debe salir del viewport1080×1350
    const doc = document.documentElement
    if (doc.scrollHeight > window.innerHeight + 1 || doc.scrollWidth > window.innerWidth + 1) {
      overflow.push(
        `lienzo scroll=${doc.scrollWidth}x${doc.scrollHeight} > viewport=${window.innerWidth}x${window.innerHeight}`
      )
    }

    // 4) Elementos de CONTENIDO fuera del lienzo (las decoraciones .deco
    //    quedan excluidas a propósito: sangran y el overflow del canvas las
    //    recorta). Los bloques de texto deben caber dentro del canvas.
    const canvas = document.getElementById("canvas")
    if (canvas) {
      const cr = canvas.getBoundingClientRect()
      const content = canvas.querySelectorAll<HTMLElement>(".stage h1, .stage p, .stage .panel, .cta-pill, .foot *, .topbar *")
      content.forEach((el) => {
        const r = el.getBoundingClientRect()
        if (r.width === 0 && r.height === 0) return
        if (r.bottom > cr.bottom + 1 || r.right > cr.right + 1 || r.top < cr.top - 1 || r.left < cr.left - 1) {
          overflow.push(
            `elemento fuera del lienzo: <${el.tagName.toLowerCase()} class="${el.className}"> ` +
              `rect=${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}`
          )
        }
      })
    }

    if (!Number.isFinite(minFontSize)) minFontSize = 0
    return { overflow, minFontSize: Math.round(minFontSize * 10) / 10 }
  })
}

/**
 * Renderiza UNA diapositiva a PNG exacto 1080×1350.
 * @throws si hay desborde tras el auto-ajuste (nunca entrega texto cortado).
 */
export async function renderSlidePng(
  page: Page,
  html: string,
  outPath: string
): Promise<OverflowReport> {
  await page.setContent(html, { waitUntil: "load" })
  // Espera a que el script de auto-ajuste termine (max 3s)
  await page.waitForSelector("html[data-fit-done='1']", { timeout: 3000 })
  const report = await measureOverflow(page)
  if (report.overflow.length > 0) {
    throw new Error(
      `Desborde de contenido detectado (la producción se detiene; no se entrega texto cortado): ${report.overflow.join(" · ")}`
    )
  }
  await page.screenshot({
    path: outPath,
    clip: { x: 0, y: 0, width: THEME.canvas.width, height: THEME.canvas.height },
  })
  // Verificación de resolución EXACTA leyendo el header del PNG
  const buf = fs.readFileSync(outPath)
  const w = buf.readUInt32BE(16)
  const h = buf.readUInt32BE(20)
  if (w !== THEME.canvas.width || h !== THEME.canvas.height) {
    throw new Error(`Resolución inesperada en ${outPath}: ${w}x${h} (se esperaba ${THEME.canvas.width}x${THEME.canvas.height})`)
  }
  return report
}

/** Crea la página con viewport y deviceScaleFactor exactos (PNG 1:1). */
export async function newSlidePage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width: THEME.canvas.width, height: THEME.canvas.height },
    deviceScaleFactor: 1,
  })
  return ctx.newPage()
}
