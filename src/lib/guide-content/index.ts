/**
 * Resolución del contenido de una guía (M3.5.34).
 *
 * Une tres fuentes: los metadatos de la guía (título, descripción, precio,
 * nivel), su ficha específica (`guides.ts`) y el cuerpo del tema (`topics.ts`).
 * El resultado es el texto que se imprime en el PDF.
 *
 * Sin I/O: lógica pura y testeable.
 */

import { GUIDE_CONTENT } from "./guides"
import { TOPIC_CONTENT } from "./topics"

export { GUIDE_CONTENT } from "./guides"
export { TOPIC_CONTENT } from "./topics"
export type { GuideContent } from "./guides"
export type { TopicContent } from "./topics"

/** Papel de cada ingrediente en la rutina (una línea por ingrediente). */
export const INGREDIENT_ROLES: Record<string, string> = {
  "alcohol-dena":
    "alcohol denat. que disuelve grasa y residuos pero reseca la piel y daña la barrera: conviene evitarlo en la rutina diaria",
  "acido-hialuronico": "Retiene agua en la capa superficial de la piel.",
  "acido-azelaico": "Antiinflamatorio y despigmentante, con muy buena tolerancia.",
  "acido-ferulico": "Estabiliza la vitamina C y amplía la protección antioxidant.",
  "acido-glicolico": "El AHA de referencia: renueva la superficie y tonifica.",
  "acido-lactico": "AHA muy suave, indicado para piel sensible.",
  "acido-salicilico": "Entra en el poro y reduce la obstrucción y la inflamación.",
  "acido-tranexamico": "Actúa sobre la producción de melanina sin exfoliar.",
  aloe: "Calma la irritación y ayuda a la hidratación.",
  bakuchiol: "Alternativa vegetal al retinoid, más suave y sin fotosensibilidad.",
  cafeina: "Vasoconstricción suave que reduce la bolsa y el rubor matinal.",
  caolin: "Arcilla que absorbe el exceso de sebo sin resecar.",
  ceramidas: "Reconstruyen la barrera y reducen la pérdida de agua.",
  "coco-glucosido": "Surfactante suave que limpia sin arrastrar los lípidos.",
  escualano: "Emoliente ligero que sella la humedad sin sensación grasa.",
  "extracto-te-verde": "Antioxidante y calmante con efecto seborregulador suave.",
  glicerina: "Humectante barato y bien tolerado que retiene agua.",
  gluconolactona: "PHA: el exfoliante más suave, apto para piel reactiva.",
  inulina: "Prebiótico que alimenta a la flora beneficiosa de la piel.",
  jojoba: "Imita el sebo: emoliente ligero y poco comedogénico.",
  niacinamida: "Regula el sebo, calma, refuerza la barrera y unifica el tono.",
  "oxido-hierro": "Filtra la luz visible, la que más aporta a las manchas.",
  "oxido-zinc": "Filtro mineral estable, con buena protección y sin irritar.",
  pantenol: "Calma y acelera la reparación de la piel irritada.",
  "peptido-matrikin": "Peptido de señal que mejora firmeza y tersura.",
  retinaldehido: "Retinoide de nueva generación: potente y mejor tolerado.",
  retinol: "El activo con más evidencia: textura, líneas, manchas y acné.",
  "vitamina-c": "Antioxidante diurno y despigmentante; se oxida con el aire.",
  "vitamina-e": "Estabiliza los filtros y amplía la protección solar.",
  "zinc-pca": "Seborregulador suave y no irritante."
}

/** Dos ingredientes representativos de cada tema (completan los de la guía). */
export const TOPIC_INGREDIENTS: Record<string, string[]> = {
  acne: ["acido-salicilico", "niacinamida"],
  barrera: ["ceramidas", "pantenol"],
  clima: ["niacinamida", "zinc-pca"],
  Multiple: ["niacinamida", "ceramidas"],
  hidratacion: ["acido-hialuronico", "ceramidas"],
  ingredientes: ["niacinamida", "vitamina-c"],
  limpieza: ["coco-glucosido", "glicerina"],
  manchas: ["vitamina-c", "niacinamida"],
  melasma: ["acido-tranexamico", "niacinamida"],
  pielgrasa: ["niacinamida", "zinc-pca"],
  profesional: ["niacinamida", "ceramidas"],
  resultados: ["niacinamida", "acido-hialuronico"],
  solar: ["oxido-zinc", "oxido-hierro"],
  textura: ["acido-glicolico", "niacinamida"],
  tipopiel: ["glicerina", "niacinamida"],
  antiedad: ["retinol", "vitamina-c"],
  ojeras: ["peptido-matrikin", "cafeina"],
  principiantes: ["niacinamida", "glicerina"],
  rutinas: ["acido-hialuronico", "niacinamida"]
}

export interface GuideInput {
  slug: string
  title: string
  description?: string | null
  shortDesc?: string | null
  category?: string | null
  level?: string | null
  price?: number | null
}

export interface ResolvedGuide {
  titulo: string
  tema: string
  intro: string
  queAprendes: string[]
  ingredientes: [string, string][]
  mitos: [string, string][]
  manana: string[]
  noche: string[]
  senales: string[]
}

function capitalizar(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

function nombreIngrediente(key: string): string {
  const mapa: Record<string, string> = {
    "acido-hialuronico": "Ácido hialurónico",
    "acido-azelaico": "Ácido azelaico",
    "acido-ferulico": "Ácido ferúlico",
    "acido-glicolico": "Ácido glicólico",
    "acido-lactico": "Ácido láctico",
    "acido-salicilico": "Ácido salicílico",
    "acido-tranexamico": "Ácido tranexámico",
    aloe: "Aloe vera",
    bakuchiol: "Bakuchiol",
    cafeina: "Cafeína",
    caolin: "Arcilla de caolín",
    ceramidas: "Ceramidas",
    "coco-glucosido": "Coco-glucósido",
    escualano: "Escualano",
    "extracto-te-verde": "Extracto de té verde",
    glicerina: "Glicerina",
    gluconolactona: "Gluconolactona (PHA)",
    inulina: "Inulina",
    jojoba: "Aceite de jojoba",
    niacinamida: "Niacinamida",
    "oxido-hierro": "Óxido de hierro",
    "oxido-zinc": "Óxido de zinc",
    pantenol: "Pantenol",
    "peptido-matrikin": "Péptidos matrikine",
    retinaldehido: "Retinaldehído",
    retinol: "Retinol",
    "vitamina-c": "Vitamina C",
    "vitamina-e": "Vitamina E",
    "zinc-pca": "Zinc PCA"
  }
  return mapa[key] ?? capitalizar(key.replace(/-/g, " "))
}

function papelIngrediente(key: string): string {
  const rol = INGREDIENT_ROLES[key]
  if (rol && rol !== "Ceramideas") return rol
  if (rol === "Ceramideas") return "Reconstruyen la barrera y reducen la pérdida de agua."
  return "Componente de la rutina, con evidencia para este problema."
}

/**
 * Resuelve el contenido completo de una guía.
 * Si la guía no tiene ficha propia, se usa el tema de su categoría y un foco
 * derivado de su descripción (nunca un texto genérico vacío).
 */
export function resolveGuideContent(guide: GuideInput): ResolvedGuide {
  const ficha = GUIDE_CONTENT[guide.slug]
  const topicKey = ficha?.topic ?? categoriaATema(guide.category)
  const topic = TOPIC_CONTENT[topicKey] ?? TOPIC_CONTENT.ingredientes

  const foco = ficha?.foco ?? guiaFoco(guide)
  const extras = ficha?.extras ?? []

  const ingredientesKeys: string[] = []
  for (const key of [...extras, ...(TOPIC_INGREDIENTS[topicKey] ?? [])]) {
    if (!ingredientesKeys.includes(key)) ingredientesKeys.push(key)
  }

  // Las claves propias de la ficha mandan sobre las del tema (guías con un
  // tema propio: vitamina C, cicatrices, etc.).
  const claves = ficha?.claves && ficha.claves.length > 0 ? ficha.claves : topic.clave
  const queAprendes = [foco, ...claves].slice(0, 5)

  const descripcion = (guide.description ?? "").trim()

  return {
    titulo: guide.title,
    tema: topic.titulo,
    intro: descripcion ? `${descripcion} ${topic.intro}` : `${foco}. ${topic.intro}`,
    queAprendes,
    ingredientes: ingredientesKeys
      .slice(0, 4)
      .map((key) => [nombreIngrediente(key), papelIngrediente(key)] as [string, string]),
    mitos: topic.mitos,
    manana: topic.manana ?? [],
    noche: topic.noche ?? [],
    senales: topic.senales
  }
}

/** Mapea la categoría de la BD al tema editorial más cercano. */
function categoriaATema(category?: string | null): string {
  const mapa: Record<string, string> = {
    acne: "acne",
    avanzado: "profesional",
    "cuidado-basico": "principiantes",
    ingredientes: "ingredientes",
    manchas: "manchas",
    "piel-grasa": "pielgrasa",
    "problemas-de-piel": "acne",
    "proteccion-solar": "solar",
    rutinas: "rutinas",
    clima: "clima"
  }
  return mapa[(category ?? "").toLowerCase()] ?? "ingredientes"
}

/** Foco derivado de los metadatos cuando la guía no tiene ficha propia. */
function guiaFoco(guide: GuideInput): string {
  const short = (guide.shortDesc ?? "").trim()
  if (short) return short
  const desc = (guide.description ?? "").trim()
  if (desc) return desc.split(/(?<=\.)\s/)[0]
  return `Qué es ${guide.title.toLowerCase()}, por qué ocurre y qué hacer al respecto.`
}
