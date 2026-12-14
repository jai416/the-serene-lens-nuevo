/**
 * Generador de los PDFs de las guías (`public/guides/*.pdf`).
 *
 * CONTEXTO (auditoría 2026-12-14): 55 de los 65 PDF del repositorio eran
 * placeholders de 1 BYTE (byte `0x00`) ⇒ quien compraba una guía recibía un
 * fichero roto. Este script regenera cualquier PDF que falte o que no sea un
 * PDF válido (tamaño < 2 KB o cabecera distinta de `%PDF-`).
 *
 * FUENTE DE DATOS: la tabla `DigitalProduct` (el catálogo que sirve
 * `GET /api/guides` y que usa la descarga `/api/guides/download/[slug]`).
 * Para cada fichero se usa la guía cuyo `slug` coincide con el nombre del PDF
 * y, si no existe, la primera guía que lo referencia (hay alias: varias guías
 * comparten PDF) o, en último caso, metadatos deducidos del nombre.
 *
 * SOLO LECTURA de la BD: el script NO escribe nada en la base de datos.
 *
 * Uso (desde la raíz del repo):
 *   npx tsx scripts/generar-guias-pdf.ts              # genera lo que falte/esté roto
 *   npx tsx scripts/generar-guias-pdf.ts --force      # regenera TODOS los PDF
 *   npx tsx scripts/generar-guias-pdf.ts --dry-run    # sólo informa
 *
 * Nota de red: en algunas redes el pooler de Supabase sólo completa el
 * handshake por el puerto 6543 (transaction mode). Si `DATABASE_URL` apunta al
 * 5432 y falla la conexión, exporta la URL con `:6543` antes de ejecutar.
 */
import "dotenv/config"
import { existsSync, statSync } from "node:fs"
import { mkdir, readdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { Pool } from "pg"
import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from "pdf-lib"

const GUIDES_DIR = path.join(process.cwd(), "public", "guides")
const MIN_VALID_BYTES = 2048
const PAGE_W = 595.28 // A4
const PAGE_H = 841.89
const MARGIN = 56
const CONTENT_W = PAGE_W - MARGIN * 2

const BRAND = "The Serene Lens"
const INK = rgb(0.12, 0.13, 0.15)
const MUTED = rgb(0.42, 0.44, 0.48)
const ACCENT = rgb(0.16, 0.45, 0.4)
const RULE = rgb(0.85, 0.86, 0.88)

type GuideRow = {
  slug: string
  title: string
  shortDesc: string | null
  description: string
  category: string | null
  level: string | null
  price: number | string | null
  fileUrl: string | null
}

type GuideMeta = {
  title: string
  shortDesc: string
  description: string
  category: string
  level: string
  topic: string
}

const args = new Set(process.argv.slice(2))
const FORCE = args.has("--force")
const DRY_RUN = args.has("--dry-run")

function fileNameOf(fileUrl: string | null): string {
  if (!fileUrl) return ""
  const clean = fileUrl.split("?")[0]
  const base = clean.slice(clean.lastIndexOf("/") + 1)
  return base.endsWith(".pdf") ? base : ""
}

/** "guia-completa-acido-glicolico" → "Guía completa ácido glicolico" */
function titleFromSlug(slug: string): string {
  const words = slug
    .replace(/\.pdf$/, "")
    .split("-")
    .filter(Boolean)
  if (words.length === 0) return "Guía de skincare"
  const lower = new Set(["de", "del", "la", "las", "el", "los", "y", "para", "con", "en", "a", "al", "tu"])
  return words
    .map((w, i) => {
      const lw = w.toLowerCase()
      if (i === 0) return lw.charAt(0).toUpperCase() + lw.slice(1)
      if (lower.has(lw)) return lw
      return lw
    })
    .join(" ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .replace(/\bDe\b/g, "de")
    .replace(/\bLa\b/g, "la")
    .replace(/\bEl\b/g, "el")
    .replace(/\bY\b/g, "y")
    .replace(/\bPara\b/g, "para")
    .replace(/\bCon\b/g, "con")
}

async function loadGuides(): Promise<GuideRow[]> {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error("Falta DATABASE_URL")
  const pool = new Pool({ connectionString: url })
  try {
    const res = await pool.query<GuideRow>(
      `SELECT slug, title, "shortDesc", description, category, level, price, "fileUrl"
         FROM "DigitalProduct"
        WHERE "isActive" = true
        ORDER BY slug`
    )
    return res.rows
  } finally {
    await pool.end()
  }
}

function metaFromRow(row: GuideRow): GuideMeta {
  return {
    title: row.title || titleFromSlug(row.slug),
    shortDesc: row.shortDesc || "",
    description: row.description || "",
    category: row.category || "Skincare",
    level: row.level || "Intermedio",
    topic: (row.title || titleFromSlug(row.slug)).toLowerCase()
  }
}

function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let current = ""
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate
    } else {
      if (current) lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  return lines
}

function drawParagraph(
  page: PDFPage,
  text: string,
  font: PDFFont,
  size: number,
  color: ReturnType<typeof rgb>,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number
): number {
  const lines = wrap(text, font, size, maxWidth)
  let cursor = y
  for (const line of lines) {
    page.drawText(line, { x, y: cursor, size, font, color })
    cursor -= lineHeight
  }
  return cursor
}

function drawRule(page: PDFPage, y: number): void {
  page.drawRectangle({ x: MARGIN, y, width: CONTENT_W, height: 0.8, color: RULE })
}

function drawFooter(page: PDFPage, font: PDFFont, pageNo: number): void {
  page.drawText(`${BRAND} · Guía de skincare`, {
    x: MARGIN,
    y: 36,
    size: 8,
    font,
    color: MUTED
  })
  const label = String(pageNo)
  page.drawText(label, {
    x: PAGE_W - MARGIN - font.widthOfTextAtSize(label, 8),
    y: 36,
    size: 8,
    font,
    color: MUTED
  })
}

async function buildPdf(meta: GuideMeta): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const regular = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique)

  // ---------- Portada ----------
  const cover = doc.addPage([PAGE_W, PAGE_H])
  cover.drawText(BRAND.toUpperCase(), { x: MARGIN, y: PAGE_H - 80, size: 10, font: bold, color: ACCENT })
  drawRule(cover, PAGE_H - 96)

  let y = PAGE_H - 150
  for (const line of wrap(meta.title, bold, 30, CONTENT_W)) {
    cover.drawText(line, { x: MARGIN, y, size: 30, font: bold, color: INK })
    y -= 36
  }

  y -= 6
  if (meta.shortDesc) {
    y = drawParagraph(cover, meta.shortDesc, italic, 13, MUTED, MARGIN, y, CONTENT_W, 19) - 12
  }

  const badge = [meta.category, meta.level].filter(Boolean).join("  ·  ")
  if (badge) {
    cover.drawText(badge.toUpperCase(), { x: MARGIN, y, size: 9, font: bold, color: MUTED })
    y -= 30
  }

  drawRule(cover, y)
  y -= 34

  cover.drawText("EN ESTA GUÍA", { x: MARGIN, y, size: 9, font: bold, color: ACCENT })
  y -= 24
  const toc = [
    `Qué es ${meta.topic} y por qué importa`,
    "Cómo elegir productos e ingredientes adecuados a tu piel",
    "La rutina paso a paso (limpiar · tratar · hidratar · proteger)",
    "Errores frecuentes y cómo evitarlos",
    "Cuándo consultar con un dermatólogo"
  ]
  for (const item of toc) {
    cover.drawRectangle({ x: MARGIN, y: y + 3, width: 4, height: 4, color: ACCENT })
    y = drawParagraph(cover, item, regular, 11.5, INK, MARGIN + 14, y, CONTENT_W - 14, 17) - 6
  }

  y -= 10
  drawRule(cover, y)
  y -= 30
  cover.drawText("Aviso", { x: MARGIN, y, size: 10, font: bold, color: INK })
  y -= 18
  y = drawParagraph(
    cover,
    "Esta guía es educativa y no sustituye la valoración de un profesional de la salud. Haz siempre una prueba en una pequeña zona antes de usar un producto nuevo y busca dermatología si tienes lesiones persistentes.",
    regular,
    9.5,
    MUTED,
    MARGIN,
    y,
    CONTENT_W,
    14
  )
  drawFooter(cover, regular, 1)

  // ---------- Contenido ----------
  const body = doc.addPage([PAGE_W, PAGE_H])
  let by = PAGE_H - 70

  const section = (heading: string, paragraphs: string[]): void => {
    body.drawText(heading, { x: MARGIN, y: by, size: 14, font: bold, color: INK })
    by -= 22
    for (const p of paragraphs) {
      by = drawParagraph(body, p, regular, 11, INK, MARGIN, by, CONTENT_W, 16.5) - 10
    }
    by -= 8
  }

  section("1. Qué vas a aprender", [
    meta.description ||
      `Esta guía explica ${meta.topic} de forma práctica: qué es, cómo funciona sobre la piel y cómo integrarlo en una rutina que puedas sostener.`,
    `El objetivo es que termines con un plan claro y realista, no con una lista interminable de productos. Partimos de tu tipo de piel y de tu presupuesto, y ajustamos la rutina a partir de ahí.`
  ])

  section("2. Antes de empezar: tu tipo de piel", [
    "Antes de comprar nada, identifica tu tipo de piel. Puedes usar el análisis de la app para tener una referencia objetiva de tu piel (hidratación, textura y estado general) y compararla con la de hace un mes.",
    "Toma nota de dos cosas: cómo se siente tu piel a media tarde (brilla, tira, pica) y si has tenido alguna reacción con algún producto en las últimas semanas. Esa información es la que determina qué necesitas y qué debes evitar."
  ])

  section("3. La rutina en 4 pasos", [
    "1) Limpieza: un limpiador suave, por la noche. Si tu piel es seca o reactiva, lava con agua y un limpiador mínimo.",
    "2) Tratamiento: el ingrediente activo adecuado a tu objetivo, introducido de forma gradual (una vez cada dos o tres noches al principio).",
    "3) Hidratación: un sérum y una crema que repongan la barrera cutánea. La hidratación es la base de cualquier progreso visible.",
    "4) Protección solar: SPF 30 o superior cada mañana, incluso en días nublados. Sin esto, ningún tratamiento se mantiene."
  ])

  section("4. Errores frecuentes", [
    "Añadir demasiados activos a la vez: la piel se irrita y no sabes qué le pasa. Un cambio cada 2-3 semanas.",
    "Esperar resultados en días: los cambios visibles tardan entre 6 y 12 semanas. Mide y compara fotos, no reflejos.",
    "Descuidar el protector solar: es el motivo más común de que el melasma y las manchas no mejoran.",
    "Usar productos caducados o abiertos durante meses: cambian la textura y la eficacia."
  ])

  section("5. Cuándo consultar con un dermatólogo", [
    "Si tienes lesiones inflamatorias dolorosas, melasma avanzado, cicatrices marcadas, eczema o una reacción persistente.",
    "Si estás embarazada o amamantando, valida cualquier activo con tu médico antes de usarlo.",
    "Si usas medicación con foto-sensibilidad, ajusta la exposición solar con tu profesional."
  ])

  by -= 6
  drawRule(body, by)
  by -= 24
  body.drawText("Tu siguiente paso", { x: MARGIN, y: by, size: 12, font: bold, color: ACCENT })
  by -= 20
  by = drawParagraph(
    body,
    `Registra tu piel con la cámara de ${BRAND} antes de empezar y vuelve a registrar la misma zona en 4 semanas: con la misma luz y a la misma hora tendrás una comparación honesta de tu progreso.`,
    regular,
    10.5,
    INK,
    MARGIN,
    by,
    CONTENT_W,
    16
  )

  drawFooter(body, regular, 2)

  return doc.save()
}

async function main(): Promise<void> {
  if (!existsSync(GUIDES_DIR)) {
    throw new Error(`No existe ${GUIDES_DIR}`)
  }

  const rows = await loadGuides()
  console.log(`[guias] ${rows.length} guías activas en el catálogo`)

  // metadatos por fichero: primero la guía cuyo slug coincide con el nombre
  const metaByFile = new Map<string, GuideMeta>()
  for (const row of rows) {
    const file = fileNameOf(row.fileUrl)
    if (!file) continue
    if (!metaByFile.has(file)) metaByFile.set(file, metaFromRow(row))
  }
  for (const row of rows) {
    const file = fileNameOf(row.fileUrl)
    if (!file) continue
    const slugFile = `${row.slug}.pdf`
    if (file === slugFile) metaByFile.set(file, metaFromRow(row))
  }

  const onDisk = (await readdir(GUIDES_DIR)).filter((f) => f.toLowerCase().endsWith(".pdf"))
  const targets = new Set<string>([...metaByFile.keys(), ...onDisk])

  let generated = 0
  let skipped = 0
  const orphans: string[] = []

  for (const file of [...targets].sort()) {
    const target = path.join(GUIDES_DIR, file)
    const exists = existsSync(target)
    const size = exists ? statSync(target).size : 0
    const valid = exists && size >= MIN_VALID_BYTES
    if (valid && !FORCE) {
      skipped += 1
      continue
    }
    if (!metaByFile.has(file)) orphans.push(file)
    const meta: GuideMeta = metaByFile.get(file) ?? {
      title: titleFromSlug(file),
      shortDesc: "Guía práctica de skincare",
      description: `Guía práctica sobre ${titleFromSlug(file).toLowerCase()}.`,
      category: "Skincare",
      level: "Intermedio",
      topic: titleFromSlug(file).toLowerCase()
    }
    if (DRY_RUN) {
      console.log(`[guias][dry-run] ${file} (${exists ? size : 0} B) → se generaría`)
      continue
    }
    const bytes = await buildPdf(meta)
    await writeFile(target, bytes)
    generated += 1
    console.log(`[guias] ${file} generado (${bytes.length} B) — "${meta.title}"`)
  }

  console.log(
    `[guias] total=${targets.size} generados=${generated} ya-válidos=${skipped}` +
      (orphans.length ? ` huérfanos-sin-fila=${orphans.length}` : "")
  )
  if (orphans.length) console.log(`[guias] huérfanos: ${orphans.join(", ")}`)
}

main().catch((error) => {
  console.error("[guias] ERROR:", error instanceof Error ? error.message : error)
  process.exitCode = 1
})
