/**
 * Fixtures M3.1 — representativas de los datos REALES de producción
 * (leídos en la auditoría M3.0, sin conexión a BD en los tests).
 * Blog:16 títulos reales · Guides: subconjunto real · Knowledge: subconjunto
 * real · Keywords: subconjunto real de las54.
 */
import type { CorpusInput } from "@/lib/editorial/corpus-index"

export const REAL_BLOG: CorpusInput["blog"] = [
  { title: "¿Cómo identificar tu tipo de piel?", slug: "como-identificar-tipo-piel", category: "cuidado-basico", tags: null, published: true },
  { title: "Rutina básica de cuidado facial: Mañana vs Noche", slug: "rutina-basica-cuidado-facial", category: "rutinas", tags: null, published: true },
  { title: "Ingredientes cosméticos: Guía para principiantes", slug: "ingredientes-cosmeticos-principiantes", category: "ingredientes", tags: null, published: true },
  { title: "Protector solar: Todo lo que debes saber", slug: "protector-solar-todo", category: "proteccion-solar", tags: null, published: true },
  { title: "Acné adulto: causas y tratamiento", slug: "acne-adulto-causas-tratamiento", category: "problemas-de-piel", tags: null, published: true },
  { title: "Skincare minimalista: menos es más", slug: "skincare-minimalista", category: "rutinas", tags: null, published: true },
  { title: "Vitamina C: guía completa del antioxidante estrella", slug: "vitamina-c-guia", category: "ingredientes", tags: null, published: true },
  { title: "Retinoides para principiantes: guía completa", slug: "retinoides-principiantes", category: "ingredientes", tags: null, published: true },
  { title: "Hidratación de la piel: mitos y realidades", slug: "hidratacion-piel-mitos", category: "cuidado-basico", tags: null, published: true },
  { title: "Cómo leer etiquetas de cosméticos: guía práctica", slug: "leer-etiquetas-cosmeticos", category: "ingredientes", tags: null, published: true },
  { title: "Cuidado facial en clima tropical: rutina para la humedad", slug: "cuidado-facial-clima-tropical", category: "cuidado-basico", tags: null, published: true },
  { title: "Cómo adaptar tu skincare entre temporada seca y lluviosa", slug: "skincare-temporada-seca-lluviosa", category: "rutinas", tags: null, published: true },
  { title: "Protección solar en el Caribe: lo que funciona realmente", slug: "proteccion-solar-caribe", category: "proteccion-solar", tags: null, published: true },
  { title: "Manchas por el sol: prevención y tratamiento para piel latina", slug: "manchas-por-el-sol", category: "problemas-de-piel", tags: null, published: true },
  { title: "Ácido Hialurónico: Beneficios y Cómo Usarlo para una Hidratación Óptima", slug: "acido-hialuronico-beneficios", category: "ingredientes", tags: null, published: true },
  { title: "Cómo cuidar la piel en verano: guía práctica de protección", slug: "cuidar-piel-verano", category: "proteccion-solar", tags: null, published: true },
  // Ejemplo realista de borrador (el modelo BlogPost lo permite)
  { title: "Borrador: rutina de otoño", slug: "rutina-otono", category: "rutinas", tags: null, published: false },
]

export const REAL_GUIDES: CorpusInput["guides"] = [
  { title: "Acné: causas, tratamientos y mitos", slug: "guia-acne-completa", category: "acne" },
  { title: "Cómo prevenir y tratar el acné", slug: "como-prevenir-tratar-acne", category: "problemas-de-piel" },
  { title: "Cómo tratar cicatrices de acné", slug: "como-tratar-cicatrices-acne", category: "problemas-de-piel" },
  { title: "Barrera cutánea: cómo repararla", slug: "barrera-cutanea-como-repararla", category: "avanzado" },
  { title: "Péptidos y ceramidas: barrera cutánea", slug: "peptidos-ceramidas-barrera-cutanea", category: "ingredientes" },
  { title: "Cómo elegir tu protector solar ideal", slug: "como-elegir-protector-solar-ideal", category: "proteccion-solar" },
  { title: "Guía avanzada de protección solar", slug: "guia-avanzada-proteccion-solar", category: "proteccion-solar" },
  { title: "Protección solar: mitos y realidades", slug: "proteccion-solar-mitos-realidades", category: "proteccion-solar" },
  { title: "Protector solar en el trópico: guía avanzada", slug: "protector-solar-tropico", category: "proteccion-solar" },
  { title: "Niacinamida: el ingrediente multipropósito", slug: "niacinamida-ingrediente-multiproposito", category: "ingredientes" },
  { title: "Errores comunes en principiantes", slug: "errores-comunes-principiantes", category: "cuidado-basico" },
  { title: "Cómo eliminar manchas en 30 días", slug: "eliminar-manchas-30-dias", category: "manchas" },
  { title: "Cómo tratar el melasma y las manchas", slug: "tratar-melasma-manchas", category: "manchas" },
  { title: "Cómo tratar manchas oscuras", slug: "como-tratar-manchas-oscuras", category: "problemas-de-piel" },
]

export const REAL_KNOWLEDGE: CorpusInput["knowledge"] = [
  { title: "Diario de piel", category: "analysis" },
  { title: "Modo Experto: explicaciones detalladas", category: "analysis" },
  { title: "Errores comunes en skincare", category: "product" },
  { title: "Niacinamida: beneficios y uso", category: "product" },
  { title: "Protección solar: guía completa", category: "product" },
  { title: "Retinol: guía para principiantes", category: "product" },
  { title: "Cómo identificar tu tipo de piel en casa", category: "product" },
  { title: "Rutina completa para piel grasa", category: "product" },
  { title: "Cómo leer una etiqueta INCI de ingredientes", category: "product" },
  { title: "¿Cómo funciona el análisis de piel?", category: "analysis" },
]

export const REAL_KEYWORDS: CorpusInput["keywords"] = [
  "protector solar para piel grasa",
  "mejores ingredientes para piel sensible",
  "rutina skincare para piel sensible",
  "cómo saber si tengo piel sensible",
  "cómo reparar la barrera cutánea",
  "cómo reducir los poros abiertos",
  "cómo cerrar poros después de limpiar",
  "niacinamida beneficios para la piel",
  "ácido hialurónico beneficios",
  "retinol para principiantes",
  "cómo eliminar manchas de la piel",
  "cómo eliminar puntos negros",
]

export const REAL_CORPUS: CorpusInput = {
  blog: REAL_BLOG,
  guides: REAL_GUIDES,
  knowledge: REAL_KNOWLEDGE,
  keywords: REAL_KEYWORDS,
}
