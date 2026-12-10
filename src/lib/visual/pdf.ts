/**
 * M3.5.31 — Exportación a PDF del carrusel completo (opcional).
 *
 * Usa `pdf-lib` (dependencia DIRECTA del proyecto, ya usada en
 * scripts/generate-guides-pdf.mjs): embebe los PNGs verificados, una
 * página por diapositiva, tamaño exacto 1080×1350 pt (4:5) — mismas
 * imágenes que las entregadas, sin re-renderizar ni reconvertir texto.
 */

import { PDFDocument } from "pdf-lib"
import fs from "node:fs"
import { THEME } from "./theme"

/**
 * Genera un PDF con una página por imagen (en el orden dado).
 * @param pngPaths rutas absolutas de los PNG en orden de carrusel
 * @param outPath ruta de salida del PDF
 * @param brandName marca para los metadatos (M3.5.32; default histórico)
 * @param editorialStatus M3.5.33: estado editorial en METADATOS (subject),
 *   nunca como etiqueta visible en las páginas.
 */
export async function buildCarouselPdf(
  pngPaths: string[],
  outPath: string,
  brandName = "The Serene Lens",
  editorialStatus?: string
): Promise<{ bytes: number; pages: number }> {
  if (pngPaths.length === 0) throw new Error("buildCarouselPdf: sin imágenes")
  const doc = await PDFDocument.create()
  doc.setTitle(`Carrusel ${brandName}`)
  doc.setProducer(`${brandName} · Growth Engine (M3.5.33)`)
  doc.setCreator(`${brandName} · Growth Engine (M3.5.33)`)
  if (editorialStatus) {
    doc.setSubject(`Estado editorial: ${editorialStatus}`)
  }

  for (const p of pngPaths) {
    const bytes = fs.readFileSync(p)
    const img = await doc.embedPng(bytes)
    const page = doc.addPage([THEME.canvas.width, THEME.canvas.height])
    page.drawImage(img, { x: 0, y: 0, width: THEME.canvas.width, height: THEME.canvas.height })
  }

  const saved = await doc.save()
  fs.writeFileSync(outPath, saved)
  return { bytes: saved.length, pages: pngPaths.length }
}
