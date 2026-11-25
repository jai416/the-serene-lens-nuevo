import { describe, it, expect } from "vitest"
import {
  buildCorpusIndex,
  normalizeText,
  tokenize,
  foldVariant,
  tokensMatch,
} from "@/lib/editorial/corpus-index"
import { REAL_CORPUS } from "./fixtures/editorial-corpus"

describe("normalización determinista", () => {
  it("minúsculas, acentos, puntuación y espacios", () => {
    expect(normalizeText("Ácido Hialurónico: ¡Cubre la piel!")).toBe("acido hialuronico cubre la piel")
    expect(normalizeText("  Rutina   Básica  ")).toBe("rutina basica")
    expect(normalizeText("¿Cómo leer INCI?")).toBe("como leer inci")
    expect(normalizeText("")).toBe("")
    expect(normalizeText(null as unknown as string)).toBe("")
  })

  it("tokens: stopword-lite y longitud ≥3", () => {
    expect(tokenize("Rutina para la piel grasa")).toEqual(["rutina", "piel", "grasa"])
    expect(tokenize("pH de la piel")).toEqual(["piel"]) // 'pH'→'ph' (2) y stopwords fuera
  })

  it("variantes simples seguras (plural/singular), sin stemming agresivo", () => {
    expect(foldVariant("rutinas")).toBe("rutina")
    expect(foldVariant("pieles")).toBe("piel")
    expect(foldVariant("analisis")).toBe("analisi") // solo como variante añadida; el token base se conserva
    expect(tokensMatch("rutinas", "rutina")).toBe(true)
    expect(tokensMatch("acne", "acné")).toBe(false) // normalización va por normalizeText, no por fold
    expect(tokensMatch("manchas", "mancha")).toBe(true)
  })
})

describe("buildCorpusIndex — clasificación y proveniencia", () => {
  const index = buildCorpusIndex(REAL_CORPUS)

  it("indexa las4 fuentes con los kinds correctos", () => {
    expect(index.stats.byKind.PUBLIC_CONTENT).toBe(16)
    expect(index.stats.byKind.UNPUBLISHED_CONTENT).toBe(1)
    expect(index.stats.byKind.GUIDE).toBe(14)
    expect(index.stats.byKind.INTERNAL_KNOWLEDGE).toBe(10)
    expect(index.stats.byKind.SEO_KEYWORD).toBe(12)
    expect(index.stats.total).toBe(16 + 1 + 14 + 10 + 12)
  })

  it("BlogPost.published=false → UNPUBLISHED_CONTENT, jamás público", () => {
    const draft = index.items.find((i) => i.title === "Borrador: rutina de otoño")
    expect(draft?.kind).toBe("UNPUBLISHED_CONTENT")
    expect(index.items.filter((i) => i.title.startsWith("Borrador:"))).toHaveLength(1)
  })

  it("BotKnowledge NUNCA se marca como PUBLIC_CONTENT", () => {
    const knowledge = index.items.filter((i) => i.kind === "INTERNAL_KNOWLEDGE")
    expect(knowledge.length).toBe(10)
    expect(knowledge.every((i) => i.kind !== "PUBLIC_CONTENT")).toBe(true)
    const errores = index.items.find((i) => i.title === "Errores comunes en skincare")
    expect(errores?.kind).toBe("INTERNAL_KNOWLEDGE") // NO es artículo público
  })

  it("SEO_KEYWORD NUNCA se marca como artículo", () => {
    const kw = index.items.find((i) => i.title === "cómo reparar la barrera cutánea")
    expect(kw?.kind).toBe("SEO_KEYWORD")
    expect(kw?.kind).not.toBe("PUBLIC_CONTENT")
    expect(kw?.kind).not.toBe("UNPUBLISHED_CONTENT")
  })

  it("conserva título original, slug y categoría", () => {
    const post = index.items.find((i) => i.slug === "proteccion-solar-caribe")
    expect(post?.title).toBe("Protección solar en el Caribe: lo que funciona realmente")
    expect(post?.normalizedTitle).toBe("proteccion solar en el caribe lo que funciona realmente")
    expect(post?.category).toBe("proteccion-solar")
  })

  it("tags: acepta string CSV y array", () => {
    const i = buildCorpusIndex({
      blog: [
        { title: "Post con tags", published: true, tags: "piel, tipos de piel" },
        { title: "Post con array", published: true, tags: ["acné", "tratamiento"] },
      ],
      guides: [], knowledge: [], keywords: [],
    })
    expect(i.items[0].tags).toEqual(["piel", "tipos de piel"])
    expect(i.items[1].tags).toEqual(["acne", "tratamiento"])
    // los tags alimentan los tokens de matching
    expect(i.items[1].tokens).toContain("acne")
  })

  it("elementos sin título → excluidos y contados", () => {
    const i = buildCorpusIndex({
      blog: [{ title: "   ", published: true }, { title: "", published: false }],
      guides: [], knowledge: [{ title: " " }], keywords: [""],
    })
    expect(i.stats.total).toBe(0)
    expect(i.stats.skippedEmpty).toBe(4)
  })

  it("títulos duplicados: se conservan ambos (registros reales) y se reportan", () => {
    const i = buildCorpusIndex({
      blog: [{ title: "Acné adulto: causas y tratamiento", slug: "a", published: true }],
      guides: [{ title: "Acné adulto: causas y tratamiento", slug: "b" }],
      knowledge: [], keywords: [],
    })
    expect(i.items).toHaveLength(2)
    expect(i.duplicates).toHaveLength(1)
    expect(i.duplicates[0].items.map((x) => x.kind).sort()).toEqual(["GUIDE", "PUBLIC_CONTENT"])
  })

  it("las categorías del esquema real se preservan", () => {
    const cats = new Set(index.items.filter((i) => i.kind === "GUIDE").map((i) => i.category))
    expect(cats.has("proteccion-solar")).toBe(true)
    expect(cats.has("manchas")).toBe(true)
  })

  it("idempotencia: misma entrada → mismo índice", () => {
    const again = buildCorpusIndex(REAL_CORPUS)
    expect(JSON.stringify(again)).toBe(JSON.stringify(index))
  })
})
