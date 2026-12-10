/**
 * M3.5.33/M3.5.34 — Controles de integridad editorial del motor visual.
 *
 * 1) PROMESA DE ELEMENTOS con TRES NIVELES (M3.5.34 reality check):
 *    - DECLARADO (metadata): el título promete "N sustantivo" (`promised`).
 *    - PRESENTE (contenido): el elemento se menciona (títulos/textos).
 *    - DESARROLLADO INDIVIDUALMENTE: existe una DIAPOSITIVA PROPIA cuyo
 *      TÍTULO referencia el elemento (ordinal junto al sustantivo, lista
 *      "1." o "Primero:"), y ese título referencia UN solo elemento.
 *
 *    Reglas fail-closed (M3.5.34):
 *    - Un TÍTULO-de-promesa ("5 errores…") es una DECLARACIÓN: nunca cuenta
 *      como desarrollo (cumplimiento basado solo en lista declarada → prohibido).
 *    - Un título con DOS ordinales ("Errores cuatro y cinco + resumen") es
 *      un RESUMEN: los elementos quedan en `summaryOnly`, NO en `developed`.
 *    - Menciones solo en textos/resúmenes → `summaryOnly` (presente pero no
 *      desarrollado individualmente).
 *    - Ausentes por completo → `missing`.
 *    - `status`: COMPLETE solo con los N individuales; NEEDS_REVIEW si algo
 *      no puede verificarse individualmente (nunca se inventa una
 *      validación); NOT_APPLICABLE sin promesa. `ok` = status ≠ NEEDS_REVIEW.
 *
 *    Heurísticas documentadas (determinista, sin red, sin proveedores):
 *    - La PROMESA se busca solo en TÍTULOS con el número ANTES del
 *      sustantivo ("5 errores"). El título que la contiene se excluye del
 *      escaneo de presencia/desarrollo (es la declaración).
 *    - Desarrollo individual: ordinal ADYACENTE al sustantivo en un título
 *      ("Error uno", "Cuarto error") con un solo elemento, o marcadores de
 *      lista ("1.", "Primero:") en títulos.
 *    - Presencia: cadenas sustantivo+ordinal, ordinal+sustantivo, marcadores
 *      de lista y ventanas de60 caracteres tras el sustantivo SIN cruzar
 *      fin de frase (detecta listas declaradas "errores son: uno, dos…").
 *    - Si no hay promesa → NOT_APPLICABLE (nada que verificar, ok:true).
 *
 * 2) CTA NO REDUNDANTE: si el CTA del borrador ya está sustancialmente
 *    desarrollado en el texto de la diapositiva de cierre, la píldora se
 *    OMITE (el texto ya contiene el llamado a la acción). El CTA completo
 *    se conserva siempre en input.json y en el informe.
 */

import type { EditorialCarouselDraft, ElementPromiseResult } from "./types"

/** Cardinales: SOLO se usan para detectar la promesa (declaración). */
const NUM_WORDS: Record<string, number> = {
  uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5,
  seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
}

/**
 * Todos los ordinales reconocibles para presencia/desarrollo: cardinales +
 * ordinales españoles (primer…décimo, mf) + dígitos. La promesa NO usa este
 * mapa (solo cardinales) para no cambiar la semántica M3.5.33.
 */
const ORDINAL_MAP: Record<string, number> = {
  ...NUM_WORDS,
  primer: 1, primero: 1, primera: 1,
  segundo: 2, segunda: 2,
  tercero: 3, tercera: 3,
  cuarto: 4, cuarta: 4,
  quinto: 5, quinta: 5,
  sexto: 6, sexta: 6,
  septimo: 7, septima: 7,
  octavo: 8, octava: 8,
  noveno: 9, novena: 9,
  decimo: 10, decima: 10,
}

/** Sustantivos de elemento prometibles. */
const ELEMENT_NOUNS = [
  "errores", "pasos", "consejos", "trucos", "razones", "formas", "mitos",
  "habitos", "reglas", "ideas", "tips", "motivos", "ejercicios",
]

const ORD = `(?:${Object.keys(ORDINAL_MAP).join("|")}|\\d{1,2})`
const NOUN_ALT = ELEMENT_NOUNS.join("|")

function toNumber(token: string): number | null {
  const t = token.toLowerCase()
  if (/^\d{1,2}$/.test(t)) return Number(t)
  return ORDINAL_MAP[t] ?? null
}

/** Extrae números de un grupo capturado ("cuatro y cinco" → [4,5]). */
function parseOrdinalChain(captured: string): number[] {
  const out: number[] = []
  for (const tok of captured.split(/\s*,\s*|\s+(?:y|e)\s+/)) {
    const n = toNumber(tok)
    if (n) out.push(n)
  }
  return out
}

/** Todos los ordinales de un texto (para el chequeo "un solo elemento"). */
function ordinalsIn(text: string): number[] {
  const out: number[] = []
  for (const m of text.matchAll(new RegExp(`\\b(${ORD})\\b`, "gi"))) {
    const n = toNumber(m[1])
    if (n) out.push(n)
  }
  return out
}

/**
 * Detecta la promesa de elementos en los TÍTULOS (número antes del
 * sustantivo: "5 errores", "cinco pasos") y clasifica cada elemento en
 * desarrollado individual / solo en resumen / ausente (M3.5.34).
 */
export function checkElementPromise(draft: EditorialCarouselDraft): ElementPromiseResult {
  //──1) PROMESA (declaración en metadata): solo títulos, cardinales ──
  const promiseRe = new RegExp(`\\b(${Object.keys(NUM_WORDS).join("|")}|\\d{1,2})\\s+(${NOUN_ALT})\\b`, "i")
  let promised: number | null = null
  let nounForms: string[] = []
  let promiseSlideIdx = -1
  for (let i = 0; i < draft.slides.length; i++) {
    const m = (draft.slides[i].title ?? "").match(promiseRe)
    if (m) {
      const n = toNumber(m[1])
      if (n && n > 0) {
        promised = n
        const plural = m[2].toLowerCase()
        nounForms = [...new Set([plural, plural.replace(/s$/, ""), plural.replace(/es$/, "")])]
          .filter((f) => f.length >= 3)
        promiseSlideIdx = i
        break
      }
    }
  }
  if (promised === null || nounForms.length === 0) {
    return {
      promised: null, noun: null, present: [], developed: [],
      summaryOnly: [], missing: [], status: "NOT_APPLICABLE", ok: true,
    }
  }

  const nounAlt = nounForms.join("|")
  // Cadena: sustantivo ANTES del ordinal ("errores cuatro y cinco")
  const chainRe = new RegExp(`\\b(?:${nounAlt})\\s+((?:${ORD})(?:\\s*(?:,|y|e)\\s*(?:${ORD}))*)`, "gi")
  // Inversa: ordinal ANTES del sustantivo ("cuarto error", "5 errores")
  const invRe = new RegExp(`\\b(${ORD})\\s+(?:de\\s+los\\s+)?(?:${nounAlt})\\b`, "gi")
  const nounRe = new RegExp(`\\b(?:${nounAlt})\\b`, "gi")
  const ordRe = new RegExp(`\\b(${ORD})\\b`, "gi")

  const present = new Set<number>()
  const individual = new Set<number>()

  function scanPresence(text: string): void {
    for (const m of text.matchAll(chainRe)) for (const n of parseOrdinalChain(m[1])) present.add(n)
    for (const m of text.matchAll(invRe)) {
      const n = toNumber(m[1])
      if (n) present.add(n)
    }
    // Ventana60ch tras el sustantivo SIN cruzar fin de frase → listas
    // declaradas ("errores son: uno, dos, tres…") cuentan como PRESENTES,
    // nunca como desarrollados individualmente.
    for (const m of text.matchAll(nounRe)) {
      const after = text.slice(m.index! + m[0].length)
      const stop = after.search(/[.!?]/)
      const win = stop >= 0 && stop <= 60 ? after.slice(0, stop) : after.slice(0, 60)
      for (const om of win.matchAll(ordRe)) {
        const n = toNumber(om[1])
        if (n) present.add(n)
      }
    }
  }

  //──2) DESARROLLO INDIVIDUAL: título propio con UN solo elemento ──
  for (let i = 0; i < draft.slides.length; i++) {
    const title = draft.slides[i].title ?? ""
    // a) El TÍTULO-de-promesa es la DECLARACIÓN: nunca es desarrollo (M3.5.34)
    if (i !== promiseSlideIdx && !promiseRe.test(title)) {
      const inTitle = new Set<number>()
      for (const m of title.matchAll(chainRe)) for (const n of parseOrdinalChain(m[1])) inTitle.add(n)
      for (const m of title.matchAll(invRe)) {
        const n = toNumber(m[1])
        if (n) inTitle.add(n)
      }
      // Un solo elemento en el título → desarrollo individual; dos+ → resumen
      if (inTitle.size === 1) individual.add([...inTitle][0])
      // Marcadores de lista / ordinales en títulos (sin sustantivo)
      const listM = title.match(/^(\d{1,2})[.º°)]\s/)
      if (listM) individual.add(Number(listM[1]))
      const wordM = title.match(/\b(primero|primera|segundo|segunda|tercero|tercera|cuarto|cuarta|quinto|quinta)\b/i)
      if (wordM && ordinalsIn(title).length === 1) {
        const n = toNumber(wordM[1].toLowerCase())
        if (n) individual.add(n)
      }
    }
    // b) Presencia: textos de TODAS las diapositivas + títulos no-declaración
    if (i !== promiseSlideIdx) scanPresence(title)
    scanPresence(draft.slides[i].text ?? "")
  }

  //──3) Buckets y estado — partición de [1..promised] ──
  // present = escaneo de menciones ∪ individual (un elemento desarrollado
  // individualmente también está presente, aunque su detección no pase por
  // scanPresence — p. ej. listas "1." solo detectadas en títulos).
  const presentAll = new Set<number>([...present, ...individual])
  const inRange = (n: number) => n >= 1 && n <= promised
  const developed = [...individual].filter(inRange).sort((a, b) => a - b)
  const presentSorted = [...presentAll].filter(inRange).sort((a, b) => a - b)
  const summaryOnly = presentSorted.filter((n) => !developed.includes(n))
  const missing: number[] = []
  for (let i = 1; i <= promised; i++) if (!presentAll.has(i)) missing.push(i)

  // Fail-closed: COMPLETE solo con los N individualmente desarrollados;
  // cualquier elemento no verificable individualmente → NEEDS_REVIEW
  // (nunca se inventa una validación a partir de listas o resúmenes).
  // Invariante: developed ∪ summaryOnly ∪ missing = [1..promised].
  const complete = summaryOnly.length === 0 && missing.length === 0
  const status: ElementPromiseResult["status"] = complete ? "COMPLETE" : "NEEDS_REVIEW"

  return {
    promised,
    noun: nounForms[0],
    present: presentSorted,
    developed,
    summaryOnly,
    missing,
    status,
    ok: status !== "NEEDS_REVIEW",
  }
}

//── CTA redundante ──────────────────────────────────────────────────────────

const CTA_STOPWORDS = new Set([
  "esta", "este", "estos", "estas", "para", "como", "donde", "cuando", "sobre",
  "hacia", "desde", "entre", "toda", "todo", "todos", "todas", "unos", "unas",
  "pero", "muy", "mas", "sin", "con", "del", "los", "las", "por", "ese", "esa",
  "eso", "una", "que", "este", "sus", "su", "nuestra", "nuestro",
])

function contentWords(s: string): string[] {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !CTA_STOPWORDS.has(w))
}

/**
 * true si el CTA está sustancialmente contenido en el texto (≥60% de sus
 * palabras contento aparecen allí) → la píldora sería redundante.
 * Heurística documentada: CTAs cortos (<3 palabras contento) se consideran
 * NO redundantes (no se arriesga a ocultar un CTA distinto).
 */
export function isCtaRedundant(closeText: string, cta: string): boolean {
  const ctaWords = contentWords(cta)
  if (ctaWords.length < 3) return false
  const textWords = new Set(contentWords(closeText))
  const hits = ctaWords.filter((w) => textWords.has(w)).length
  return hits / ctaWords.length >= 0.6
}
