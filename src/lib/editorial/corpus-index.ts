/**
 * M3.1 (E1) — Corpus Index: índice determinista del contenido existente.
 *
 * FUNCIONAL: puro, sin BD, sin Next/Prisma/Groq, sin fetch, sin secretos.
 * Indexa las4 fuentes reales del proyecto preservando proveniencia:
 *
 *  - BlogPost publicado      → PUBLIC_CONTENT
 *  - BlogPost sin publicar   → UNPUBLISHED_CONTENT
 *  - DigitalProduct (guides) → GUIDE
 *  - BotKnowledge (RAG bot)  → INTERNAL_KNOWLEDGE  (JAMÁS cobertura pública)
 *  - SEO_KEYWORDS            → SEO_KEYWORD         (JAMÁS contenido publicado)
 *
 * Normalización conservadora: minúsculas, sin acentos, puntuación→espacio,
 * tokens con stopword-lite. Sin stemming agresivo ni fuzzy matching.
 * Solo variantes simples seguras (plural/singular) para igualdad de tokens.
 */

export type ContentKind =
  | "PUBLIC_CONTENT"
  | "UNPUBLISHED_CONTENT"
  | "GUIDE"
  | "INTERNAL_KNOWLEDGE"
  | "SEO_KEYWORD"

export interface CorpusItem {
  kind: ContentKind
  /** Título original, tal cual llegó de la fuente. */
  title: string
  /** Título normalizado (minúsculas/sin acentos/puntuación→espacio). */
  normalizedTitle: string
  slug?: string
  category?: string
  tags: string[]
  /** Tokens normalizados de título+categoría+tags (para matching). */
  tokens: string[]
}

export interface CorpusIndex {
  items: CorpusItem[]
  /** Grupos con título normalizado idéntico (inspección de duplicados). */
  duplicates: Array<{ normalizedTitle: string; items: CorpusItem[] }>
  stats: {
    total: number
    skippedEmpty: number
    byKind: Record<ContentKind, number>
  }
}

// ── Entradas planas (el llamador mapea las filas de BD a estas formas) ─────

export interface BlogEntry {
  title: string
  slug?: string | null
  category?: string | null
  tags?: string | string[] | null
  published: boolean
}

export interface GuideEntry {
  title: string
  slug?: string | null
  category?: string | null
}

export interface KnowledgeEntry {
  title: string
  category?: string | null
}

export interface KeywordEntry {
  keyword: string
  slug?: string | null
}

export interface CorpusInput {
  blog: BlogEntry[]
  guides: GuideEntry[]
  knowledge: KnowledgeEntry[]
  keywords: Array<KeywordEntry | string>
}

// ── Normalización determinista ────────────────────────────────────────────

/** Stopword-lite (español/inglés) — evita que partículas casen coberturas. */
const STOP = new Set([
  "para", "con", "los", "las", "del", "una", "unos", "unas", "que", "por", "como",
  "este", "esta", "estos", "estas", "mas", "muy", "sin", "sobre", "entre", "hasta",
  "desde", "cuando", "donde", "cual", "cuales", "todo", "todos", "toda", "todas",
  "the", "and", "for", "with", "from", "into", "your", "how", "what", "when",
])

/** Minúsculas + sin acentos + puntuación→espacio + espacios colapsados. */
export function normalizeText(input: string): string {
  return (input || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ")
}

/** Tokens normalizados, stopword filtrado, longitud ≥3. */
export function tokenize(input: string): string[] {
  return normalizeText(input)
    .split(" ")
    .filter((w) => w.length >= 3 && !STOP.has(w))
}

/**
 * Variante simple SEGURA (plural/singular) para igualdad de tokens:
 *  - "rutinas" → "rutina" (quita 's', len>4)
 *  - "pieles"  → "piel"   (quita 'es', len>5)
 * No reemplaza el token original; solo añade formas equivalentes.
 * Sin stemming agresivo (no toca "analisis"→"analisi" como forma base).
 */
export function foldVariant(token: string): string {
  if (token.length > 5 && token.endsWith("es")) return token.slice(0, -2)
  if (token.length > 4 && token.endsWith("s")) return token.slice(0, -1)
  return token
}

/** Igualdad de tokens con plegado de plural/singular (conservadora). */
export function tokensMatch(a: string, b: string): boolean {
  if (a === b) return true
  return foldVariant(a) === foldVariant(b) || a === foldVariant(b) || foldVariant(a) === b
}

// ── Construcción del índice ───────────────────────────────────────────────

function buildItem(
  kind: ContentKind,
  title: string,
  extra: { slug?: string | null; category?: string | null; tags?: string[] } = {}
): CorpusItem | null {
  const normalizedTitle = normalizeText(title)
  if (!normalizedTitle) return null // sin título → no se indexa (se cuenta)
  const tags = (extra.tags || []).map((t) => normalizeText(t)).filter(Boolean)
  const tokens = Array.from(
    new Set([
      ...tokenize(title),
      ...tokenize(extra.category || ""),
      ...tags.flatMap((t) => tokenize(t)),
    ])
  )
  return {
    kind,
    title: (title || "").trim(),
    normalizedTitle,
    ...(extra.slug ? { slug: extra.slug } : {}),
    ...(extra.category ? { category: extra.category } : {}),
    tags,
    tokens,
  }
}

function parseTags(tags?: string | string[] | null): string[] {
  if (!tags) return []
  if (Array.isArray(tags)) return tags
  return tags.split(",")
}

export function buildCorpusIndex(input: CorpusInput): CorpusIndex {
  const items: CorpusItem[] = []
  let skippedEmpty = 0

  const push = (item: CorpusItem | null) => {
    if (item) items.push(item)
    else skippedEmpty++
  }

  // Blog: el estado real del esquema (published boolean) define el kind
  for (const b of input.blog || []) {
    push(
      buildItem(b.published ? "PUBLIC_CONTENT" : "UNPUBLISHED_CONTENT", b.title, {
        slug: b.slug,
        category: b.category,
        tags: parseTags(b.tags),
      })
    )
  }
  for (const g of input.guides || []) {
    push(buildItem("GUIDE", g.title, { slug: g.slug, category: g.category }))
  }
  for (const k of input.knowledge || []) {
    push(buildItem("INTERNAL_KNOWLEDGE", k.title, { category: k.category }))
  }
  for (const kw of input.keywords || []) {
    const word = typeof kw === "string" ? kw : kw.keyword
    const slug = typeof kw === "string" ? undefined : kw.slug
    push(buildItem("SEO_KEYWORD", word, { slug }))
  }

  // Duplicados: título normalizado idéntico (cualquier kind) — se conservan
  // todos los ítems (son registros reales) y se reportan para inspección.
  const byTitle = new Map<string, CorpusItem[]>()
  for (const it of items) {
    const arr = byTitle.get(it.normalizedTitle) || []
    arr.push(it)
    byTitle.set(it.normalizedTitle, arr)
  }
  const duplicates = [...byTitle.entries()]
    .filter(([, arr]) => arr.length > 1)
    .map(([normalizedTitle, arr]) => ({ normalizedTitle, items: arr }))

  const byKind: Record<ContentKind, number> = {
    PUBLIC_CONTENT: 0,
    UNPUBLISHED_CONTENT: 0,
    GUIDE: 0,
    INTERNAL_KNOWLEDGE: 0,
    SEO_KEYWORD: 0,
  }
  for (const it of items) byKind[it.kind]++

  return {
    items,
    duplicates,
    stats: { total: items.length, skippedEmpty, byKind },
  }
}
