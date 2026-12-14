/**
 * Clusters SEO del blog ("content clusters").
 *
 * Un cluster = una página pilar que responde a UNA intención de búsqueda
 * ("como quitar manchas en la cara", "rutina para piel grasa"…) + un conjunto
 * de artículos de apoyo enlazados a ella. La estructura pillar/support
 * es la que usan los buscadores para entender la relación entre artículos y
 * repartir autoridad interna: cada artículo apunta a su pilar y el pilar
 * enlaza a todos sus artículos.
 *
 * Decisiones de diseño:
 * - La taxonomía es CÓDIGO (esta constante), no filas de BD: así el hub existe
 *   aunque la tabla `BlogPost` no tenga ningún `cluster` asignado todavía.
 * - La columna `BlogPost.cluster` es un *override curado*: si está fijada,
 *   manda sobre la asignación automática por palabras clave.
 * - La asignación automática es determinista y sin I/O (⇒ testeable).
 *
 * `clusterRole`:
 * - `pillar`     → el propio artículo pilar del cluster.
 * - `support`    → artículo de apoyo que responde a una subtarea.
 * - `comparison` → comparativa ("A vs B", "mejores X", "diferencias").
 */

export type ClusterRole = "pillar" | "support" | "comparison"

export interface BlogCluster {
  /** Slug del hub: /blog/topic/<slug> */
  slug: string
  /** Título SEO del hub (pilar). */
  title: string
  /** Meta description del hub. */
  description: string
  /** Intención de búsqueda principal que cubre el cluster. */
  intent: string
  /** Categoría del blog con la que se relaciona (campo `BlogPost.category`). */
  category: string
  /** Palabras clave (en minúsculas, sin acentos) para la asignación automática. */
  keywords: string[]
}

export const BLOG_CLUSTERS: BlogCluster[] = [
  {
    slug: "problemas-de-piel",
    title: "Problemas de piel: guía completa de manchas, acné y ojeras",
    description:
      "Qué hacer con las manchas, el acné, las ojeras, los poros abiertos y las cicatrices: causas, rutinas para tratar cada problema y cuándo consultar a un dermatólogo.",
    intent: "como quitar manchas en la cara / tratar el acné",
    category: "problemas-de-piel",
    keywords: [
      "manchas",
      "acne",
      "ojeras",
      "puntos negros",
      "cicatrices",
      "poros",
      "desinflamar",
      "hinchazon",
      "piel grasa",
      "piel seca",
      "sequedad",
      "mascarilla",
      "melasma"
    ]
  },
  {
    slug: "ingredientes",
    title: "Ingredientes para la piel: niacinamida, retinol, vitamina C y más",
    description:
      "Qué hace cada ingrediente activo en tu piel, para quién funciona y cómo leer una etiqueta de cosméticos sin perderte con promesas vacías.",
    intent: "ingredientes skincare / qué activo me conviene",
    category: "ingredientes",
    keywords: [
      "ingrediente",
      "activo",
      "niacinamida",
      "retinol",
      "retinoide",
      "vitamina c",
      "acido hialuronico",
      "serum",
      "crema",
      "etiqueta",
      "cosmetico",
      "formula"
    ]
  },
  {
    slug: "proteccion-solar",
    title: "Protección solar: la guía para piel latina y clima tropical",
    description:
      "SPF, reaplicación, protector solar para piel grasa, cuidado de la piel al sol directo y cómo prevenir arrugas y manchas por exposición.",
    intent: "protector solar / manchas por el sol",
    category: "proteccion-solar",
    keywords: ["solar", "protector", "spf", "sol", "rayos uv", "arrugas", "verano", "caribe", "directo", "bronceado"]
  },
  {
    slug: "rutinas",
    title: "Rutinas de skincare: la rutina mínima que funciona",
    description:
      "Cómo montar una rutina de limpieza, tratamiento, hidratación y protección que encaje con tu tipo de piel, tu presupuesto y tu clima.",
    intent: "rutina de skincare / rutina para piel grasa",
    category: "rutinas",
    keywords: [
      "rutina",
      "skincare",
      "pasos",
      "minimalista",
      "adaptar",
      "temporada",
      "lluviosa",
      "invierno",
      "verano",
      "orden",
      "capas"
    ]
  },
  {
    slug: "cuidado-basico",
    title: "Cuidado facial básico: limpieza, hidratación y tu tipo de piel",
    description:
      "Los fundamentos: cómo identificar tu tipo de piel, elegir limpiador, entender la hidratación y cuidar tu piel en clima tropical.",
    intent: "cómo cuidar la piel / hidratar la piel",
    category: "cuidado-basico",
    keywords: [
      "limpieza",
      "limpiador",
      "micelar",
      "hidratacion",
      "hidratante",
      "tipo de piel",
      "mixta",
      "clima",
      "tropical",
      "basico",
      "fundamentos"
    ]
  }
]

/** Normaliza texto para comparar sin acentos ni mayúsculas. */
export function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9ñ\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

/** Devuelve el cluster por slug (undefined si no existe). */
export function getCluster(slug: string): BlogCluster | undefined {
  return BLOG_CLUSTERS.find((c) => c.slug === slug)
}

/** Ruta pública del hub de un cluster. */
export function clusterHubPath(slug: string): string {
  return `/blog/topic/${slug}`
}

/** Convierte un texto libre en un slug usable como identificador de cluster. */
export function slugifyCluster(input: string): string {
  return normalizeText(input)
    .replace(/[\s-]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

const COMPARISON_RE = /\b(vs|diferencias|comparativa|comparacion|mejores|mejor|alternativas)\b/

/** Texto relevante de un artículo para puntuar clusters. */
function postSearchText(post: {
  title?: string | null
  excerpt?: string | null
  category?: string | null
  tags?: string | string[] | null
}): string {
  const tags = Array.isArray(post.tags) ? post.tags.join(" ") : post.tags || ""
  return normalizeText([post.title, post.excerpt, post.category, tags].filter(Boolean).join(" "))
}

/**
 * Asigna un artículo a un cluster por palabras clave (determinista, sin I/O).
 *
 * Puntuación: cada coincidencia de keyword suma 1 y coincidir con la
 * categoría del cluster suma 3 (la categoría es la señal más fuerte que
 * tenemos hoy). Si ningún cluster puntúa, devuelve `null` (sin asignar).
 */
export function assignClusterByKeywords(post: {
  title?: string | null
  slug?: string | null
  excerpt?: string | null
  category?: string | null
  tags?: string | string[] | null
}): { cluster: string; clusterRole: ClusterRole } | null {
  const text = postSearchText(post)
  if (!text) return null

  let best: { cluster: string; score: number } | null = null

  for (const cluster of BLOG_CLUSTERS) {
    let score = 0
    if (post.category && normalizeText(post.category) === cluster.category) score += 3
    for (const keyword of cluster.keywords) {
      if (text.includes(normalizeText(keyword))) score += 1
    }
    if (score > 0 && (!best || score > best.score)) best = { cluster: cluster.slug, score }
  }

  if (!best) return null

  return { cluster: best.cluster, clusterRole: roleForPost(post, best.cluster) }
}

/** Rol del artículo dentro de su cluster. */
export function roleForPost(post: { title?: string | null; slug?: string | null }, clusterSlug: string): ClusterRole {
  if (post.slug && post.slug === clusterSlug) return "pillar"
  const title = normalizeText(post.title || "")
  if (COMPARISON_RE.test(title)) return "comparison"
  return "support"
}

/**
 * Resuelve qué artículos pertenecen a un cluster.
 *
 * Regla: manda el `cluster` guardado en la BD (override curado); si está
 * vacío, se usa la asignación automática por palabras clave. Así el hub
 * funciona desde el primer día, sin escribir nada en la base de datos.
 */
export function resolveClusterPosts<
  T extends {
    title?: string | null
    slug?: string | null
    excerpt?: string | null
    category?: string | null
    tags?: string | string[] | null
    cluster?: string | null
    clusterRole?: string | null
  }
>(cluster: BlogCluster, posts: T[]): Array<T & { cluster: string; clusterRole: ClusterRole }> {
  const resolved: Array<T & { cluster: string; clusterRole: ClusterRole }> = []

  for (const post of posts) {
    let clusterSlug: string
    let role: ClusterRole

    if (post.cluster) {
      // Override curado en la BD: si el cluster guardado ya no existe en la
      // taxonomía, el artículo se queda fuera (no lo colgamos de otro hub).
      const stored = getCluster(post.cluster)
      if (!stored) continue
      clusterSlug = stored.slug
      role = (post.clusterRole as ClusterRole | undefined) ?? roleForPost(post, stored.slug)
    } else {
      const auto = assignClusterByKeywords(post)
      if (!auto || auto.cluster !== cluster.slug) continue
      clusterSlug = auto.cluster
      role = auto.clusterRole
    }

    if (clusterSlug !== cluster.slug) continue

    resolved.push({ ...post, cluster: clusterSlug, clusterRole: role })
  }

  return resolved
}
