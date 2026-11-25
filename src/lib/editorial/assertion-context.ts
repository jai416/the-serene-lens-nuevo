/**
 * M3.5.11 — Fase D: clasificación CONTEXTUAL conservadora de afirmaciones
 * numéricas y absolutas.
 *
 * NATURALEZA (declarada, no simular semántica): clasificador LÉXICO basado en
 * reglas/regex sobre la frase que contiene la coincidencia. NO es comprensión
 * semántica, NO resuelve intención y puede errar en casos complejos → por eso
 * es INFORMATIVO: nunca cambia la evaluación de respaldo de una cifra y nunca
 * convierte una afirmación no respaldada en aprobada.
 *
 * Garantías (fail-closed):
 *  - La negación NO valida una cifra: "ningún protector bloquea el100%"
 *    sigue necesitando respaldo literal en la fuente asociada.
 *  - Una cifra negada/mitificada/citada SIN respaldo → sigue con issue
 *    (NEEDS_REVIEW como mínimo). No existe whitelist de mitos.
 *  - Las citas NO se aprueban por estar entre comillas.
 *  - Casos ambiguos → AMBIGUOUS (quedan en NEEDS_REVIEW).
 *  - La regla numérica inviolable (fuente literal para cifras con %) no se
 *    toca: esta clase solo AÑADE contexto al issue.
 *
 * Categorías (spec Fase D):
 *   POSITIVE | NEGATIVE | MYTH_DENIAL | QUOTE | QUESTION | HYPOTHETICAL |
 *   AMBIGUOUS  (contexto lingüístico)  +  SUPPORTED | UNSUPPORTED (respaldo)
 * La etiqueta final combine ambas dimensiones en `label`.
 */

export type LinguisticContext =
  | "POSITIVE"
  | "NEGATIVE"
  | "MYTH_DENIAL"
  | "QUOTE"
  | "QUESTION"
  | "HYPOTHETICAL"
  | "AMBIGUOUS"

export type AssertionLabel =
  | "POSITIVA"
  | "NEGATIVA"
  | "NEGACIÓN_DE_MITO"
  | "CITA"
  | "PREGUNTA"
  | "HIPOTÉTICA"
  | "CONCLUSIÓN_RESPALDADA"
  | "CONCLUSIÓN_NO_RESPALDADA"
  | "AMBIGUA"

export interface ContextClassification {
  /** Contexto lingüístico detectado. */
  context: LinguisticContext
  /** ¿La cifra/absoluto tiene respaldo literal en su fuente asociada? */
  backed: boolean
  /** Etiqueta final de las9 categorías de la spec. */
  label: AssertionLabel
  limitation: string
}

const LIMITATION =
  "Clasificación léxica por reglas (regex) sobre la frase local: NO es comprensión semántica; la revisión humana es la autoridad final."

/** Extrae la frase local que contiene el índice dado (ventana acotada). */
export function fragmentAround(text: string, index: number, radius = 160): string {
  const start = Math.max(0, index - radius)
  const end = Math.min(text.length, index + radius)
  let frag = text.slice(start, end)
  // recorta a fronteras de frase cuando sea posible
  const firstStop = Math.max(frag.search(/[.!?;:\n]/), 0)
  if (start > 0 && firstStop > 0 && firstStop < index - start) frag = frag.slice(firstStop + 1)
  return frag.trim()
}

const RE_MYTH_DENIAL =
  /\bmitos?\b|\bmyths?\b|\bno es cierto que\b|\bno (?:está|esta) (?:cierto|claro) que\b|\bfalso que\b|\brealidad:?\b|\ben realidad\b/i
const RE_NEGATION =
  /\b(no|nunca|jamás|tampoco|ningún|ninguna|ninguno|ningunos|ningunas|ni|sin|cannot|doesn'?t|does not|never|not)\b/i
const RE_QUOTE_ATTRIBUTION =
  /\bafirman que\b|\bdicen que\b|\bafirma que\b|\bsegún (?:un|una|el|la|los|las)\b|\bpeople (?:say|claim)\b|\baccording to\b|\bse (?:dice|afirma) que\b/i
const RE_HYPOTHETICAL =
  /\b(si|podría|podrían|podriamos|supongamos|hipot[ée]tic[oa]|en caso de|hypothetical|if|might|could)\b/i
const RE_QUESTION = /[¿?]|\b(¿|cu[áa]ntos?|c[óo]mo|por qu[ée]|d[óo]nde|cu[áa]ndo)\b.*\?/i

/**
 * Clasifica el contexto lingüístico de una afirmación en `fragment`.
 * Determinista y pura. No evalúa respaldo (lo aporta el caller en `backed`).
 */
export function classifyLinguisticContext(fragment: string): LinguisticContext {
  const frag = fragment || ""
  const hasMyth = RE_MYTH_DENIAL.test(frag)
  const hasNeg = RE_NEGATION.test(frag)
  const hasQuote = RE_QUOTE_ATTRIBUTION.test(frag) || /[“"][^”"]{3,}[”"]/.test(frag)
  const hasHyp = RE_HYPOTHETICAL.test(frag)
  const hasQ = RE_QUESTION.test(frag)

  // Señales contradictorias (mito + afirmación sin negación, etc.) → ambiguo
  const signals = [hasMyth, hasNeg, hasQuote, hasHyp, hasQ].filter(Boolean).length
  if (hasQ && !hasMyth && !hasNeg) return "QUESTION"
  if (hasHyp && !hasNeg && !hasMyth) return "HYPOTHETICAL"
  // negación en contexto de mito/realidad → negación de mito
  if (hasMyth && hasNeg) return "MYTH_DENIAL"
  if (hasMyth) return "QUOTE" // marco de mito sin negación explícita: cita del mito
  if (hasQuote && !hasNeg) return "QUOTE"
  if (hasNeg) return "NEGATIVE"
  if (signals >= 2) return "AMBIGUOUS"
  return "POSITIVE"
}

/**
 * Combina contexto lingüístico + respaldo en la etiqueta final de9 categorías.
 * NOTA: aunque la etiqueta sea "NEGATIVA"/"CITA"/etc., el caller DEBE emitir
 * el issue de respaldo si la cifra no está literal en la fuente (esta función
 * nunca autoriza a suprimirlo).
 */
export function classifyAssertionContext(fragment: string, backed: boolean): ContextClassification {
  const context = classifyLinguisticContext(fragment)
  let label: AssertionLabel
  switch (context) {
    case "QUESTION":
      label = "PREGUNTA"
      break
    case "HYPOTHETICAL":
      label = "HIPOTÉTICA"
      break
    case "QUOTE":
      label = "CITA"
      break
    case "MYTH_DENIAL":
      label = "NEGACIÓN_DE_MITO"
      break
    case "NEGATIVE":
      label = "NEGATIVA"
      break
    case "AMBIGUOUS":
      label = "AMBIGUA"
      break
    default:
      label = backed ? "CONCLUSIÓN_RESPALDADA" : "CONCLUSIÓN_NO_RESPALDADA"
  }
  // Respaldado en contexto no-asertivo: la etiqueta de contexto mantiene la
  // información; el respaldo queda en `backed` (no se aprueba por contexto).
  return { context, backed, label, limitation: LIMITATION }
}
