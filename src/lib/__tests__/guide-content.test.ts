import { describe, it, expect } from "vitest"
import { GUIDE_CONTENT, TOPIC_CONTENT, INGREDIENT_ROLES, resolveGuideContent } from "@/lib/guide-content"

/**
 * Guardián del contenido editorial de las guías.
 *
 * Contexto: los 50 PDFs que se regeneraron en el PR #15 compartían las mismas
 * cinco secciones genéricas. Este test impide que vuelva a colarse texto
 * placeholder o corrupto (caracteres CJK, palabras en inglés incrustadas) y
 * comprueba que cada guía tiene contenido propio y no una plantilla común.
 */

const CJK = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/
const ENGLISH_WORDS = [
  "whom",
  "renewal",
  "support",
  "settings",
  "content",
  "click here",
  "learn more",
  "read more",
  "placeholder",
  "lorem ipsum"
]

function allStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    out.push(value)
  } else if (Array.isArray(value)) {
    for (const item of value) allStrings(item, out)
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) allStrings(item, out)
  }
  return out
}

describe("guide-content · taxonomía", () => {
  it("cada ficha de guía apunta a un tema existente", () => {
    const slugs = Object.keys(GUIDE_CONTENT)
    expect(slugs.length).toBeGreaterThanOrEqual(60)
    for (const slug of slugs) {
      const ficha = GUIDE_CONTENT[slug]
      expect(ficha.topic, `sin topic en ${slug}`).toBeTruthy()
      expect(TOPIC_CONTENT[ficha.topic], `tema inexistente ${ficha.topic} en ${slug}`).toBeTruthy()
    }
  })

  it("cada tema tiene cuerpo propio: intro, claves, mitos y señales", () => {
    for (const [key, topic] of Object.entries(TOPIC_CONTENT)) {
      expect(topic.intro.length, `intro corta en ${key}`).toBeGreaterThan(80)
      expect(topic.clave.length, `sin claves en ${key}`).toBeGreaterThanOrEqual(3)
      expect(topic.mitos.length, `sin mitos en ${key}`).toBeGreaterThanOrEqual(2)
      expect(topic.senales.length, `sin señales en ${key}`).toBeGreaterThanOrEqual(2)
      expect(
        topic.clave.every((c) => c.length > 20),
        `claves vagas en ${key}`
      ).toBe(true)
    }
  })

  it("cada guía declara un foco propio y dos ingredientes extra", () => {
    for (const [slug, ficha] of Object.entries(GUIDE_CONTENT)) {
      expect(ficha.foco.length, `foco corto en ${slug}`).toBeGreaterThan(20)
      expect(ficha.extras.length, `sin extras en ${slug}`).toBeGreaterThanOrEqual(2)
      for (const extra of ficha.extras) {
        expect(INGREDIENT_ROLES[extra], `ingrediente sin ficha: ${extra}`).toBeTruthy()
      }
    }
  })
})

describe("guide-content · integridad del texto", () => {
  it("no hay caracteres CJK ni palabras inglesas incrustadas", () => {
    const strings = allStrings({ GUIDE_CONTENT, TOPIC_CONTENT, INGREDIENT_ROLES })
    for (const value of strings) {
      expect(CJK.test(value), `caracteres CJK en: ${value.slice(0, 60)}`).toBe(false)
      for (const word of ENGLISH_WORDS) {
        expect(
          new RegExp(`\\b${word.replace(/ /g, "\\s+")}\\b`, "i").test(value),
          `palabra "${word}" en: ${value.slice(0, 60)}`
        ).toBe(false)
      }
    }
  })

  it("no hay textos de relleno en los temas", () => {
    for (const [key, topic] of Object.entries(TOPIC_CONTENT)) {
      for (const clave of topic.clave) {
        expect(clave.length, `clave vacía en ${key}`).toBeGreaterThan(20)
      }
      expect(topic.intro).not.toMatch(/lorem|placeholder|\bTODO\b/i)
    }
  })
})

describe("guide-content · no genérico", () => {
  const guias = [
    { slug: "como-tratar-rosacea", title: "Cómo tratar la rosácea", category: "problemas-de-piel", level: "avanzado" },
    {
      slug: "retinoides-guia-definitiva",
      title: "Retinoides: guía definitiva",
      category: "ingredientes",
      level: "avanzado"
    },
    {
      slug: "guia-mascarillas-faciales",
      title: "Guía de mascarillas faciales",
      category: "rutinas",
      level: "avanzado"
    },
    {
      slug: "guia-acne-completa",
      title: "Acné: causas, tratamientos y mitos",
      category: "acne",
      level: "principiante"
    },
    {
      slug: "proteccion-solar-anual",
      title: "Guía de protección solar todo el año",
      category: "proteccion-solar",
      level: "principiante"
    }
  ]

  it("cada guía resuelve un contenido distinto", () => {
    const resueltos = guias.map((g) => resolveGuideContent(g))
    for (const resuelto of resueltos) {
      expect(resuelto.queAprendes.length).toBeGreaterThanOrEqual(3)
      expect(resuelto.ingredientes.length).toBeGreaterThanOrEqual(2)
      expect(resuelto.mitos.length).toBeGreaterThanOrEqual(2)
      expect(resuelto.senales.length).toBeGreaterThanOrEqual(2)
    }
    const focos = resueltos.map((r) => r.queAprendes[0])
    expect(new Set(focos).size, "dos guías comparten el mismo foco").toBe(focos.length)
    const intros = resueltos.map((r) => r.intro)
    expect(new Set(intros).size, "dos guías comparten la misma intro").toBe(intros.length)
  })

  it("el fallback por categoría cubre guías sin ficha propia", () => {
    const resuelto = resolveGuideContent({
      slug: "guia-inexistente-xyz",
      title: "Guía de prueba",
      description: "Una guía de prueba sin ficha.",
      category: "ingredientes"
    })
    expect(resuelto.titulo).toBe("Guía de prueba")
    expect(resuelto.queAprendes.length).toBeGreaterThanOrEqual(3)
    expect(resuelto.intro.length).toBeGreaterThan(80)
  })
})
