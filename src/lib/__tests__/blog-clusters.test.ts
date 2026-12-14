import { describe, it, expect } from "vitest"
import {
  BLOG_CLUSTERS,
  assignClusterByKeywords,
  clusterHubPath,
  getCluster,
  normalizeText,
  resolveClusterPosts,
  roleForPost,
  slugifyCluster
} from "@/lib/blog-clusters"

describe("BLOG_CLUSTERS", () => {
  it("tiene una taxonomía con slugs únicos y metadatos completos", () => {
    const slugs = BLOG_CLUSTERS.map((c) => c.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
    expect(slugs.length).toBeGreaterThanOrEqual(5)

    for (const cluster of BLOG_CLUSTERS) {
      expect(cluster.title.length).toBeGreaterThan(0)
      expect(cluster.description.length).toBeGreaterThan(0)
      expect(cluster.intent.length).toBeGreaterThan(0)
      expect(cluster.keywords.length).toBeGreaterThan(0)
    }
  })

  it("los slugs coinciden con categorías reales del blog", () => {
    const slugs = BLOG_CLUSTERS.map((c) => c.slug)
    expect(slugs).toContain("problemas-de-piel")
    expect(slugs).toContain("ingredientes")
    expect(slugs).toContain("proteccion-solar")
    expect(slugs).toContain("rutinas")
    expect(slugs).toContain("cuidado-basico")
  })
})

describe("normalizeText", () => {
  it("minúsculas, sin acentos y sin puntuación", () => {
    expect(normalizeText("Ácido Hialurónico, ¿cuál?")).toBe("acido hialuronico cual")
  })
})

describe("slugifyCluster", () => {
  it("convierte un título en un slug de hub", () => {
    expect(slugifyCluster("Problemas de Piel")).toBe("problemas-de-piel")
    expect(slugifyCluster("  Protección Solar  ")).toBe("proteccion-solar")
  })
})

describe("getCluster / clusterHubPath", () => {
  it("devuelve la definición del cluster y su ruta de hub", () => {
    expect(getCluster("ingredientes")?.slug).toBe("ingredientes")
    expect(getCluster("no-existe")).toBeUndefined()
    expect(clusterHubPath("ingredientes")).toBe("/blog/topic/ingredientes")
  })
})

describe("assignClusterByKeywords", () => {
  it("usa la categoría como señal dominante", () => {
    const result = assignClusterByKeywords({
      title: "Guía deingredients activos",
      category: "ingredientes"
    })
    expect(result?.cluster).toBe("ingredientes")
  })

  it("asigna el cluster por palabras clave cuando no hay categoría", () => {
    const result = assignClusterByKeywords({
      title: "Cómo eliminar las manchas en la cara",
      excerpt: "Manchas sol piel latina: causas y tratamientos"
    })
    expect(result?.cluster).toBe("problemas-de-piel")
  })

  it("devuelve null si no hay ninguna coincidencia", () => {
    expect(assignClusterByKeywords({ title: "Bitácora de viaje", excerpt: "Nada que ver" })).toBeNull()
  })

  it("el artículo cuyo slug coincide con el cluster es la guía principal (pillar)", () => {
    const result = assignClusterByKeywords({ slug: "ingredientes", title: "Ingredientes activos" })
    expect(result?.clusterRole).toBe("pillar")
  })

  it("detecta comparativas por el título", () => {
    const result = assignClusterByKeywords({
      title: "Piel grasa vs piel deshidratada",
      category: "problemas-de-piel"
    })
    expect(result?.clusterRole).toBe("comparison")
  })
})

describe("roleForPost", () => {
  it("pillar / comparison / support según el slug y el título", () => {
    expect(roleForPost({ slug: "rutinas" }, "rutinas")).toBe("pillar")
    expect(roleForPost({ title: "Los mejores sérums de vitamina C" }, "ingredientes")).toBe("comparison")
    expect(roleForPost({ title: "Rutina básica de limpieza" }, "rutinas")).toBe("support")
  })
})

describe("resolveClusterPosts", () => {
  const posts = [
    { title: "Ingredientes activos", slug: "ingredientes", category: "ingredientes" },
    { title: "Serum de vitamina C", slug: "serum-vitamina-c", category: "ingredientes" },
    { title: "Manchas en la cara", slug: "eliminar-manchas-piel", category: "problemas-de-piel" },
    { title: "Huerfano", slug: "huerfano", category: "desconocida", cluster: "cluster-fantasma" }
  ]

  it("agrupa sólo los artículos del cluster pedido", () => {
    const cluster = getCluster("ingredientes")!
    const resolved = resolveClusterPosts(cluster, posts)

    expect(resolved.map((p) => p.slug)).toEqual(["ingredientes", "serum-vitamina-c"])
    expect(resolved[0].clusterRole).toBe("pillar")
    expect(resolved[1].clusterRole).toBe("support")
  })

  it("respeta el cluster curado guardado en la base de datos", () => {
    const cluster = getCluster("problemas-de-piel")!
    const resolved = resolveClusterPosts(cluster, [
      { title: "Manchas", slug: "manchas", cluster: "problemas-de-piel", clusterRole: "pillar" },
      { title: "Vitamina C", slug: "vitamina-c", cluster: "ingredientes" }
    ])

    expect(resolved).toHaveLength(1)
    expect(resolved[0].slug).toBe("manchas")
  })

  it("deja fuera los artículos con un cluster que ya no existe en la taxonomía", () => {
    const cluster = getCluster("ingredientes")!
    const resolved = resolveClusterPosts(cluster, [
      { title: "Huerfano", slug: "huerfano", cluster: "cluster-fantasma" }
    ])

    expect(resolved).toHaveLength(0)
  })
})
