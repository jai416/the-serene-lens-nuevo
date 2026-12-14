import { describe, it, expect } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

/**
 * Guardián de integridad de los PDFs de `public/guides/`.
 *
 * Contexto: 50 de los 60 ficheros PDF del catálogo eran placeholders de 1 byte
 * (un único `0x00`). El endpoint de descarga sólo comprobaba la EXISTENCIA del
 * fichero, así que un usuario que compraba una guía recibía un PDF roto.
 *
 * Este test falla si algún PDF del catálogo:
 *   - pesa menos de 2 KB (placeholder o truncado),
 *   - no empieza por la cabecera `%PDF-`,
 *   - no termina por el trailer `%%EOF`.
 *
 * Para regenerar los PDFs: `npx tsx scripts/generar-guias-pdf.ts`
 */
const GUIDES_DIR = join(process.cwd(), "public", "guides")
const MIN_VALID_BYTES = 2048

const pdfFiles = readdirSync(GUIDES_DIR).filter((f) => f.toLowerCase().endsWith(".pdf"))

describe("Integridad de los PDFs de guías", () => {
  it("hay PDFs en public/guides", () => {
    expect(pdfFiles.length).toBeGreaterThan(0)
  })

  it("ningún PDF es un placeholder (peso mínimo 2 KB)", () => {
    const rotos = pdfFiles
      .filter((f) => statSync(join(GUIDES_DIR, f)).size < MIN_VALID_BYTES)
      .map((f) => `${f} (${statSync(join(GUIDES_DIR, f)).size} B)`)
    expect(rotos, `PDFs rotos o truncados: ${rotos.join(", ")}`).toEqual([])
  })

  it("cada PDF tiene cabecera %PDF- y trailer %%EOF", () => {
    const invalidos = pdfFiles.filter((f) => {
      const buf = readFileSync(join(GUIDES_DIR, f))
      const head = buf.subarray(0, 5).toString("latin1")
      const tail = buf.subarray(Math.max(0, buf.length - 32)).toString("latin1")
      return head !== "%PDF-" || !tail.includes("%%EOF")
    })
    expect(invalidos, `PDFs con estructura inválida: ${invalidos.join(", ")}`).toEqual([])
  })
})
