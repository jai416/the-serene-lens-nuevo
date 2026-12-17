/**
 * Ficha propia de cada guía: qué tema editorial le corresponde, qué la
 * distingue y qué ingredientes extra usa.
 *
 * Sin I/O: este módulo es lógica pura y testeable.
 */

export interface GuideContent {
  topic: string
  foco: string
  extras: string[]
  /** Claves propias de esta guía: sustituyen a las del tema cuando la guía
   *  trata de algo más específico (evita que una guía de vitamina C herede
   *  las claves de retinoides o exfoliantes del tema general). */
  claves?: string[]
}

export const GUIDE_CONTENT: Record<string, GuideContent> = {
  "como-elegir-limpiador-facial": {
    topic: "limpieza",
    foco: "Cómo leer la etiqueta de un limpiador y elegir el tipo correcto para tu piel.",
    extras: ["coco-glucosido", "glicerina"]
  },
  "como-identificar-tipo-piel": {
    topic: "tipopiel",
    foco: "El método de las 30 minutos para separar piel grasa de piel deshidratada.",
    extras: ["glicerina", "niacinamida"]
  },
  "errores-comunes-principiantes": {
    topic: "principiantes",
    foco: "Los siete errores que más se repiten al empezar y cómo corregir cada uno.",
    extras: ["niacinamida", "ceramidas"]
  },
  "guia-basica-cuidado-facial": {
    topic: "principiantes",
    foco: "La rutina mínima que sostiene una piel sana durante años.",
    extras: ["ceramidas", "acido-hialuronico"]
  },
  "importancia-hidratacion-diaria": {
    topic: "hidratacion",
    foco: "La diferencia real entre humectante, emoliente y oclusivo.",
    extras: ["glicerina", "escualano"]
  },
  "limpieza-facial-base-cuidado": {
    topic: "limpieza",
    foco: "La diferencia entre quitar sebo y arrasar la piel, y la limpieza doble bien hecha.",
    extras: ["coco-glucosido", "escualano"]
  },
  "skincare-tropical-cuba": {
    topic: "clima",
    foco: "La rutina mínima que funciona con calor, sudor y humedad.",
    extras: ["niacinamida", "zinc-pca"]
  },
  "botiquin-skincare-esencial": {
    topic: "principiantes",
    foco: "Los cuatro productos con los que resuelves el 80% de los problemas.",
    extras: ["escualano", "pantenol"]
  },
  "aceites-faciales-cual-elegir": {
    topic: "ingredientes",
    foco: "Qué hace un aceite facial, qué no hace y cuál elegir según tu tipo de piel.",
    extras: ["escualano", "jojoba"]
  },
  "acido-hialuronico-hidratacion-profunda": {
    topic: "hidratacion",
    foco: "Las dos formas del ácido hialurónico y por qué necesita una capa oclusiva encima.",
    extras: ["acido-hialuronico", "ceramidas"]
  },
  "acido-salicilico-usos-avanzados": {
    topic: "pielgrasa",
    foco: "Por qué el ácido salicílico entra al poro y cómo combinarlo con retinoides.",
    extras: ["acido-salicilico", "niacinamida"]
  },
  "acidos-exfoliantes-guia-completa": {
    topic: "ingredientes",
    foco: "AHA, BHA y PHA con ejemplos reales y el protocolo de frecuencia de cada uno.",
    extras: ["acido-glicolico", "gluconolactona"]
  },
  "antioxidantes-skincare": {
    topic: "ingredientes",
    foco: "La combinación de vitamina C, E y ácido ferúlico, la más documentada.",
    extras: ["vitamina-e", "acido-ferulico"]
  },
  "como-leer-etiquetas-productos": {
    topic: "ingredientes",
    foco: "Qué significan las primeras cinco posiciones de la lista INCI y qué buscar.",
    extras: ["niacinamida", "glicerina"]
  },
  "fitoterapia-aplicada-skincare": {
    topic: "ingredientes",
    foco: "Qué actives botánicos tienen evidencia real y cuáles son marketing.",
    extras: ["aloe", "extracto-te-verde"]
  },
  "guia-completa-acido-glicolico": {
    topic: "ingredientes",
    foco: "El ácido más usado del mundo: mecanismo, concentraciones y límite de seguridad.",
    extras: ["acido-glicolico", "niacinamida"]
  },
  "guia-completa-acido-tranexamico": {
    topic: "melasma",
    foco: "El despigmentante con mejor perfil para manchas, especialmente en piel sensible.",
    extras: ["acido-tranexamico", "niacinamida"]
  },
  "guia-exfoliacion": {
    topic: "textura",
    foco: "Ácidos y peelings: qué exfolia, cómo y cada cuánto.",
    extras: ["acido-glicolico", "acido-salicilico"]
  },
  "ingredientes-activos-explicados": {
    topic: "ingredientes",
    foco: "Qué distingue un activo de un ingrediente de moda y cómo ordenar la compra.",
    extras: ["niacinamida", "acido-hialuronico"]
  },
  "ingredientes-activos": {
    topic: "ingredientes",
    foco: "Retinol, vitamina C y niacinamida: qué hace cada uno y cuándo usarlo.",
    extras: ["retinol", "vitamina-c", "niacinamida"]
  },
  "ingredientes-evitar": {
    topic: "ingredientes",
    foco: "Los ingredientes que más irritan y las alternativas para cada caso.",
    extras: ["alcohol-dena", "oxido-zinc"]
  },
  "niacinamida-ingrediente-multiproposito": {
    topic: "ingredientes",
    foco: "Todo lo que la niacinamida hace y en qué concentración usarla.",
    extras: ["niacinamida", "zinc-pca"]
  },
  "peptidos-ceramidas-barrera-cutanea": {
    topic: "barrera",
    foco: "La estructura de ladrillo y mortero de la piel y la proporción lipídica correcta.",
    extras: ["ceramidas", "peptido-matrikin"]
  },
  "retinoides-guia-definitiva": {
    topic: "antiedad",
    foco: "Las diferencias entre retinol, retinaldehído, tretinoína y adapaleno.",
    extras: ["retinol", "retinaldehido"]
  },
  "retinoides-introduccion-segura": {
    topic: "antiedad",
    foco: "El protocolo de ocho semanas para introducir un retinoid sin daños.",
    extras: ["retinol", "ceramidas"]
  },
  "vitamina-c-beneficios-aplicacion": {
    topic: "ingredientes",
    foco: "Cómo distinguir la vitamina C bien formulada de la que ya está oxidada.",
    extras: ["vitamina-c", "acido-ferulico"],
    claves: [
      "Qué concentración usar: entre el 10 % y el 20 % de L-ascórbico; por debajo no hace falta nada.",
      "L-ascórbico frente a sus derivados: el ácido ascórbico puro es el más estable y el mejor estudiado.",
      "El ácido ferúlico protege la fórmula de la oxidación y potencia la estabilidad de la vitamina C.",
      "La oxidación es el enemigo principal: un suero amarillento o anaranjado ya no sirve.",
      "Se usa por la mañana, antes del protector solar, y con la piel ligeramente húmeda."
    ]
  },
  "eliminar-manchas-30-dias": {
    topic: "manchas",
    foco: "Qué manchas sí responden a un mes y cuáles necesitan meses de protocolo.",
    extras: ["vitamina-c", "niacinamida"]
  },
  "tratar-melasma-manchas": {
    topic: "melasma",
    foco: "El protocolo de doce meses con las tres capas: solar, hormonal y despigmentante.",
    extras: ["acido-tranexamico", "acido-azelaico"]
  },
  "guia-piel-grasa": {
    topic: "pielgrasa",
    foco: "La rutina completa para regular el brillo sin deshidratar la piel.",
    extras: ["niacinamida", "zinc-pca"]
  },
  "como-prevenir-tratar-acne": {
    topic: "acne",
    foco: "El protocolo de prevención que evita la mayoría de los brotes nuevos.",
    extras: ["acido-salicilico", "niacinamida"]
  },
  "como-tratar-cicatrices-acne": {
    topic: "acne",
    foco: "Qué cicatrices mejoran con cosméticos y cuáles necesitan un procedimiento.",
    extras: ["retinol", "acido-hialuronico"],
    claves: [
      "Cicatrices atróficas (hundidas): el retinol y el ácido hialurónico estimulan el colágeno; son las que más responden al cuidado diario.",
      "Cicatrices hipertróficas o quistoides: el silicone y la derivación a dermatología marcan la diferencia.",
      "Lo primero es no crear más acné: una cicatriz nueva es más fácil de prevenir que de tratar."
    ]
  },
  "como-tratar-rosacea": {
    topic: "barrera",
    foco: "Los desencadenantes del rubor y la rutina mínima para piel reactiva.",
    extras: ["acido-azelaico", "niacinamida"]
  },
  "como-tratar-manchas-oscuras": {
    topic: "manchas",
    foco: "El orden correcto de los despigmentantes y los hábitos que mantienen el resultado.",
    extras: ["acido-azelaico", "vitamina-c"]
  },
  "tratar-melasma-manchas-resistentes": {
    topic: "melasma",
    foco: "El protocolo avanzado para manchas que no responden a lo básico.",
    extras: ["acido-glicolico", "acido-tranexamico"]
  },
  "tratamiento-hiperpigmentacion": {
    topic: "manchas",
    foco: "El mapa de la hiperpigmentación y el protocolo según su origen.",
    extras: ["niacinamida", "acido-azelaico"]
  },
  "como-elegir-protector-solar-ideal": {
    topic: "solar",
    foco: "Qué mirar en la etiqueta para elegir protector según tu piel y tu clima.",
    extras: ["oxido-zinc", "oxido-hierro"]
  },
  "guia-avanzada-proteccion-solar": {
    topic: "solar",
    foco: "El índice UV real, la luz visible y el protocolo de reaplicación.",
    extras: ["vitamina-e", "acido-ferulico"]
  },
  "proteccion-solar-anual": {
    topic: "solar",
    foco: "Por qué el UVA existe los 365 días y cuál es la rutina solar de cada estación.",
    extras: ["oxido-zinc", "vitamina-e"]
  },
  "proteccion-solar-mitos-realidades": {
    topic: "solar",
    foco: "Ocho mitos del sol con lo que dice la evidencia en cada caso.",
    extras: ["vitamina-c", "oxido-zinc"]
  },
  "protector-solar-tropico": {
    topic: "clima",
    foco: "Texturas que aguantan el sudor y el calor del trópico.",
    extras: ["oxido-zinc", "niacinamida"]
  },
  "rutina-antiedad-40": {
    topic: "antiedad",
    foco: "Qué cambia en la piel a partir de los cuarenta y cómo tratarlo.",
    extras: ["retinol", "peptido-matrikin"]
  },
  "contorno-ojos-cuidados-especificos": {
    topic: "ojeras",
    foco: "La diferencia entre ojera pigmentada, vascular y bolsa, y su tratamiento.",
    extras: ["peptido-matrikin", "cafeina"]
  },
  "exfoliacion-quimica-vs-fisica": {
    topic: "textura",
    foco: "Qué exfolia de verdad, qué solo raspa y cuál elegir para tu piel.",
    extras: ["gluconolactona", "acido-salicilico"]
  },
  "guia-mascarillas-faciales": {
    topic: "rutinas",
    foco: "Los cuatro tipos de mascarilla y el tiempo máximo de cada una.",
    extras: ["caolin", "glicerina"]
  },
  "guia-serums-tipo-piel": {
    topic: "rutinas",
    foco: "Qué sérum necesita cada tipo de piel, en tabla y con texturas.",
    extras: ["bakuchiol", "niacinamida"]
  },
  "rutina-28-dias-renovar": {
    topic: "rutinas",
    foco: "Un plan de cuatro semanas con fases y qué se espera en cada una.",
    extras: ["niacinamida", "acido-glicolico"]
  },
  "rutina-3-pasos-empezar": {
    topic: "principiantes",
    foco: "Los tres pasos exactos, con producto y cantidad, para empezar hoy.",
    extras: ["acido-hialuronico", "niacinamida"]
  },
  "rutina-principiantes": {
    topic: "principiantes",
    foco: "El orden correcto de los productos y cómo introducir el primer activo.",
    extras: ["acido-hialuronico", "niacinamida"]
  },
  "skin-cycling-rutina-avanzada": {
    topic: "Multiple",
    foco: "El calendario semanal del skin cycling, con los descansos incluidos.",
    extras: ["retinol", "acido-glicolico"]
  },
  "skincare-masculino": {
    topic: "principiantes",
    foco: "Qué cambia de verdad en la piel masculina y qué es publicidad.",
    extras: ["niacinamida", "acido-salicilico"]
  },
  "barrera-cutanea-como-repararla": {
    topic: "barrera",
    foco: "El protocolo de reparación de cuatro a ocho semanas, paso a paso.",
    extras: ["pantenol", "ceramidas"]
  },
  "como-combatir-flacidez-facial": {
    topic: "antiedad",
    foco: "Qué puede hacer el skincare frente a la flacidez y qué no.",
    extras: ["peptido-matrikin", "retinol"]
  },
  "disenar-protocolos-profesionales": {
    topic: "profesional",
    foco: "Cómo se estructura un protocolo: fases, duración y criterios de avance.",
    extras: ["niacinamida", "acido-glicolico"]
  },
  "multiples-activos-sin-irritar": {
    topic: "Multiple",
    foco: "La tabla de compatibilidad entre retinoides, AHA, BHA y vitamina C.",
    extras: ["niacinamida", "ceramidas"]
  },
  "dermatologia-cosmetica-avanzada": {
    topic: "profesional",
    foco: "Qué puede resolver un cosmético y qué necesita receta médica.",
    extras: ["retinol", "acido-glicolico"]
  },
  "estrategias-rejuvenecimiento-facial": {
    topic: "antiedad",
    foco: "Las tres estrategias que funcionan a largo plazo y las que no.",
    extras: ["retinol", "peptido-matrikin"]
  },
  "guia-completa-laser-luz-pulsada": {
    topic: "profesional",
    foco: "Qué puede tratar el láser y la luz pulsada, y cómo se decide el tipo.",
    extras: ["niacinamida", "acido-tranexamico"]
  },
  "guia-ph-formulacion": {
    topic: "profesional",
    foco: "Por qué el pH de una fórmula decide si un activo funciona o irrita.",
    extras: ["vitamina-c", "niacinamida"]
  },
  "microbiota-de-la-piel": {
    topic: "barrera",
    foco: "Qué es el microbioma cutáneo y cómo los productos alteran esa flora.",
    extras: ["inulina", "ceramidas"]
  },
  "peeling-quimicos-en-casa": {
    topic: "profesional",
    foco: "Qué peelings son seguros en casa y cuáles son de consulta.",
    extras: ["acido-glicolico", "acido-lactico"]
  },
  "prescripcion-activos-fototipo": {
    topic: "profesional",
    foco: "La escala de Fitzpatrick y cómo decide los límites de cada activo.",
    extras: ["acido-tranexamico", "acido-azelaico"]
  },
  "protocolos-tratamiento-avanzados": {
    topic: "profesional",
    foco: "La estructura de un protocolo por fases y su criterio de avance.",
    extras: ["ceramidas", "niacinamida"]
  }
}
