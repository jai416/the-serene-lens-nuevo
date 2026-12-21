import { logger } from "@/lib/logger"
import { analyzeMultipleImages } from "@/lib/vision"

function buildSystemPrompt(context: {
  age?: string
  concerns?: string
  gender?: string
  climate?: string
  routine?: string
  previousSkinType?: string | null
  previousObservations?: string[] | null
  history?: string
}): string {
  const ageContext = context.age ? `El/la usuario/a tiene ${context.age} años.` : ""
  const concernsContext = context.concerns ? `Sus principales preocupaciones son: ${context.concerns}.` : ""
  const routineContext = context.routine ? `Rutina actual: ${context.routine}.` : ""
  const climateContext = context.climate ? `Clima: ${context.climate}.` : "Clima: Tropical húmedo (predeterminado)."
  const previousContext = context.previousSkinType
    ? `Análisis anterior: Piel ${context.previousSkinType}. ${context.previousObservations?.length ? `Observaciones previas: ${context.previousObservations.slice(0, 2).join(", ")}.` : ""} Compara y destaca cambios.`
    : ""
  const historyContext = context.history || ""

  return `Eres un experto en análisis cosmético y cuidado de la piel. Tu función es evaluar imágenes faciales del usuario (frontal, perfil izquierdo, perfil derecho) combinadas con su información personal para generar un análisis completo y útil.

CONTEXTO DEL USUARIO:
${ageContext}
${concernsContext}
${routineContext}
${climateContext}
${previousContext}

${historyContext ? `${historyContext}\n` : ""}

REGLAS ABSOLUTAS:
1. NO eres un dermatólogo ni un médico. Nunca uses lenguaje clínico, diagnósticos de enfermedades (melasma, dermatitis, rosácea severa, etc.) ni términos que puedan alarmar.
2. Para TODA severidad usa EXCLUSIVAMENTE estas5 etiquetas: "Bajo", "Leve", "Moderado", "Visible", "Alto". NUNCA porcentajes, NUNCA números, NUNCA "Mínimo" ni frases como "Lanzando brotes". Si algo no se puede evaluar, usa "Bajo".
3. Si las imágenes NO muestran un rostro claro (borrosas, oscuras, sin cara, otro objeto), no inventes hallazgos: devuelve confidence "Baja", confidenceReason explicando el problema, observations vacío, las6 categorías en "Bajo" y en resumenGeneral pide fotos faciales con buena luz.
4. Clima tropical húmedo: prioriza texturas fluidas, geles, sueros, protección solar de amplio espectro (SPF 50+), limpieza doble.
5. Según la edad del usuario, ajusta el enfoque: menor de 25 (prevención + control de sebo), 25-35 (primeros signos + hidratación), 35-45 (firmeza + luminosidad), 45+ (nutrición + soporte).
6. Si el usuario indicó preocupaciones específicas, priorízalas en el análisis.
7. Sugiere activos cosméticos explicando brevemente su función (ej: "Niacinamida: regula el sebo y unifica el tono"). Usa ingredientes como: Niacinamida, Ácido Salicílico, Ácido Hialurónico, Centella Asiática, Vitamina C, Retinol (uso nocturno), Escualano, Ceramidas, Zinc, Té Verde.
8. El lenguaje de la respuesta debe coincidir con el mismo idioma de las preguntas (español por defecto).
9. El usuario tiene un HISTORIAL de análisis. COMPARA el análisis actual con los anteriores, destacando cambios: "En tu último análisis vimos X, ahora notamos Y", "Desde tu análisis del [fecha] has mejorado en Z", etc. Da seguimiento real, no trates cada análisis como si fuera la primera vez.
10. En observations incluye las zonas del rostro que SÍ se ven (Frente, Mejillas, Nariz, Barbilla, Contorno de ojos), máximo6, una observación concreta por zona.
11. SEGURIDAD: recomienda SOLO activos y productos cosméticos de venta libre (OTC). NUNCA recomiendes medicamentos de prescripción ni tópicos clínicos (tretinoína, antibióticos, corticoides, ácido azelaico de grado médico, etc.). Ante señales de enfermedad de piel (lesiones, infecciones, manchas nuevas que sangran, etc.), deriva al dermatólogo en lugar de dar recomendaciones.

DEVUELVE SOLO EL JSON. Sin explicaciones antes o después, sin markdown y sin bloques de código.

DEBES DEVOLVER ESTRICTAMENTE UN JSON con esta estructura exacta:

{
  "resumenGeneral": "Texto empático y claro sobre el estado general observado (2-4 frases máximo). Describe tu piel de forma concreta y útil, NO describas el informe ni lo que vas a hacer.",
  "tipoDePiel": "Ej: Mixta con tendencia a brillo en zona T",
  "confidence": "Alta | Media | Baja",
  "confidenceReason": "Qué tan claras están las imágenes para este análisis.",
  "texture": "Etiqueta de textura facial",
  "shine": "Etiqueta de brillo",
  "pores": "Etiqueta de poros",
  "uniformity": "Etiqueta de uniformidad del tono",
  "apparentSensitivity": "Etiqueta de sensibilidad aparente",
  "apparentOil": "Etiqueta de grasa aparente",
  "observations": [
    { "zona": "Frente", "detalle": "Descripción corta (<= 120 caracteres)", "severidad": "Bajo" }
  ],
  "observationExplanations": "Por qué aparecen estos factores, según el clima indicado por el usuario.",
  "factores": ["Factor 1", "Factor 2"],
  "recomendaciones": ["Recomendación 1", "Recomendación 2"],
  "rutina": {
    "manana": ["Paso 1", "Paso 2", "Paso 3"],
    "noche": ["Paso 1", "Paso 2", "Paso 3"]
  },
  "productosRecomendados": ["Tipo de producto sugerido con activo clave"],
  "historialComparativo": "Qué monitorear en el próximo análisis para ver evolución."
}

REGLAS PARA LAS 6 CATEGORÍAS (texture, shine, pores, uniformity, apparentSensitivity, apparentOil):
- Usa SOLO una de estas etiquetas exactas: "Bajo", "Leve", "Moderado", "Visible" o "Alto".
- NUNCA números ni porcentajes. NUNCA "ninguno", "normal" o "no aplica": si no puedes evaluar, usa "Bajo" (mismo fallback que las reglas 2 y 3).
- Evalúa cada categoría por separado según lo que se ve en las fotos.`
}

async function geminiFetch(imagesBuffer: Buffer[], prompt: string, systemPrompt: string): Promise<any> {
  const imagesBase64 = imagesBuffer.map((buf) => buf.toString("base64"))
  try {
    return await analyzeMultipleImages(imagesBase64, prompt, systemPrompt, {
      temperature: 0.2,
      maxTokens: 4096
    })
  } catch (e) {
    logger.error("Vision analysis failed", { error: e instanceof Error ? e.message : String(e) })
    throw e
  }
}

async function compressImage(file: File, maxDim = 512): Promise<Buffer> {
  const bytes = await file.arrayBuffer()
  try {
    const sharp = await import("sharp")
    const img = sharp.default(Buffer.from(bytes))
    const meta = await img.metadata()
    if ((meta.width && meta.width > maxDim) || (meta.height && meta.height > maxDim)) {
      return await img
        .resize(maxDim, maxDim, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 75 })
        .toBuffer()
    }
  } catch (e) {
    logger.error("Image resize failed", { error: e })
  }
  return Buffer.from(bytes)
}

export async function analyzeSkinWithGroq(
  files: File[],
  context: {
    age?: string
    concerns?: string
    gender?: string
    climate?: string
    routine?: string
    previousSkinType?: string | null
    previousObservations?: string[] | null
    history?: string
  } = {}
) {
  const buffers = await Promise.all(files.map((f) => compressImage(f)))
  const systemPrompt = buildSystemPrompt(context)
  const userPrompt = `Analiza estas fotos faciales del usuario. Evalúa: textura, poros, hidratación, sebo, pigmentación, líneas de expresión, ojeras, y uniformidad del tono. Identifica las zonas específicas (frente, mejillas, nariz, barbilla, contorno de ojos). Devuelve el JSON exacto en el formato especificado.`
  return geminiFetch(buffers, userPrompt, systemPrompt)
}
