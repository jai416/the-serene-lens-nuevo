/**
 * M3.5.8 — Token Budget Manager + Preflight (conservador, reproducible, puro).
 *
 * Límites CONOCIDOS (sin inventar):
 *  - TPM de Groq = 8.000 → del error REAL de M3.5.6 (HTTP 413:
 *    "tokens per minute (TPM): Limit 8000, Requested 9021").
 *    Ese error es un RATE LIMIT TPM (no un límite de contexto por solicitud
 *    ni de salida). "Requested" = tamaño de la SOLICITUD (input).
 *  - Límite de contexto del modelo: NO documentado en el error → NO se asume.
 *  - Límite de salida: la reserva configurada (maxTokens del writer).
 *
 * Estimador (M3.5.8, sustituye a ceil(chars/3) de M3.5.7):
 *  - NO hay tokenizer compatible en el proyecto (verificado) y NO se instala
 *    ninguno (sin dependencias pesadas ni modelos remotos).
 *  - Estimación POR COMPONENTES, APROXIMADA — nunca es tokenización real:
 *      · URLs                → ceil(len / 2)   (BPE las parte en muchos tokens)
 *      · identificadores     → ceil(len / 2)   (PMIDs, evidence_id hex, SPF50…)
 *      · símbolos no alfanuméricos → 1 token por carácter (⚠, →, °, %, «»…)
 *      · palabras (con acentos)    → ceil(len / 3)  (español real ≈ 4 chars/token)
 *      · espacios           → ceil(len / 3)   (conservador: real es más barato)
 *  - TODAS las tasas son ≥ las de M3.5.7 (1/3 por carácter) ⇒ para cualquier
 *    texto: M3.5.8 ≥ M3.5.7 (monotonía; la estimación nunca baja).
 *  - La segmentación PARTICIONA el texto (cada carácter se cuenta exactamente
 *    una vez), por lo que la suma de ceils ≥ ceil del total.
 *
 * Margen de incertidumbre (configurable): el estimador es una aproximación;
 * se aplica `uncertaintyRatio` (default 10%) SOBRE los componentes cuya tasa
 * PUEDE ser superada por un tokenizador real — URLs, identificadores y
 * símbolos (emoji multi-token, runs de puntuación) — y NO sobre palabras y
 * espacios, cuya tasa len/3 ya incorpora ≥25% de holgura frente al real
 * (≈ len/4): apilar margen sobre holgura existente sería conservadurismo
 * doble (Fase 3: sin doble contabilización de reservas). Cubre además el
 * overhead del template de mensajes del chat.
 * Es DISTINTO del margen de seguridad TPM (que cubre consumo previo de la
 * cuota por otras llamadas + holgura del proveedor): cada uno se cuenta UNA
 * vez, sin doble contabilización.
 *
 * Presupuesto (Fase 3 — magnitudes separadas):
 *  - availableBudget = TPM − safetyMargin        (para ESTA solicitud)
 *  - budgetStrict    = availableBudget − outputReserve  (input que permite READY)
 *  - inputTotal      = inputBase + uncertaintyMargin
 *  - estimatedTotalRequest = inputTotal + outputReserved (≤ TPM ⇒ cabe)
 *  - El presupuesto NUNCA excede la cuota configurada.
 *
 * Estados (Fase 4):
 *  - BLOCKED       : inputTotal > availableBudget, datos de config inválidos,
 *                    o la reserva de sola ya consume el presupuesto.
 *  - NEEDS_REVIEW  : budgetStrict < inputTotal ≤ availableBudget (cabe solo si
 *                    la salida no cuenta en la TPM — no verificable), o
 *                    incertidumbre/cobertura insuficiente. NUNCA se auto-reduce
 *                    evidencia para convertirlo en READY.
 *  - READY         : inputTotal ≤ budgetStrict (estimación conservadora dentro
 *                    del presupuesto seguro). La cobertura estructural jamás
 *                    convierte una generación en científicamente aprobada.
 */

export const KNOWN_LIMITS = {
  /** TPM real observado en producción (error 413 de M3.5.6). */
  GROQ_TPM: 8000,
  /** Margen de seguridad sobre la TPM: cubre consumo previo de la cuota. */
  SAFETY_RATIO: 0.1,
  /** Margen de incertidumbre del ESTIMADOR (no del proveedor). */
  UNCERTAINTY_RATIO: 0.1,
} as const

/** Reserva de salida = maxTokens configurado en el writer (fuente única). */
export const OUTPUT_RESERVE_DEFAULT = 3500

/**
 * Tasas conservadoras en chars/token (≥ la tasa única1/3 de M3.5.7).
 * Sin tokenizer real: son cotas superiores aproximadas, no medición exacta.
 */
export const ESTIMATOR_RATES = {
  /** Palabras en español: el real suele ser ≈4 chars/token → holgura. */
  word: 3,
  /** Tokens con dígitos (PMIDs, evidence_id, "SPF50"): tokenizan peor. */
  identifier: 2,
  /** URLs: el BPE las fragmenta (~2-3 chars/token). */
  url: 2,
  /** Espacios: conservador (real: los runs agrupan barato). */
  whitespace: 3,
  /** Cada símbolo no alfanumérico ≈ 1 token (⚠ puede costar más). */
  symbol: 1,
} as const

export interface TokenComponents {
  words: number
  identifiers: number
  urls: number
  symbols: number
  whitespace: number
}

export interface TokenEstimate {
  /** Suma de componentes (APROXIMADA — no es tokenización real). */
  tokens: number
  components: TokenComponents
  method: string
}

const URL_RE = /https?:\/\/[^\s]+/g
/** Palabra/identificador (con . _ - ' + internos) | espacios | símbolo suelto. */
const SEGMENT_RE = /[A-Za-zÀ-ÿ0-9]+(?:['’\-_.+][A-Za-zÀ-ÿ0-9]+)*|\s+|[^\sA-Za-zÀ-ÿ0-9]/g

/**
 * Estimación conservadora APROXIMADA por componentes (M3.5.8).
 * Determinista: mismo texto → misma estimación. partición total del texto.
 */
export function estimateTokensDetailed(text: string): TokenEstimate {
  const raw = { words: 0, identifiers: 0, urls: 0, symbols: 0, whitespace: 0 }
  if (!text) {
    return { tokens: 0, components: { ...raw }, method: METHOD_NOTE }
  }
  // 1) URLs primero (se retiran del resto para no doble-contabilizar;
  //    sin dejar espacio fantasma: los vecinos ya son no-URL)
  const urls = text.match(URL_RE)
  if (urls) for (const u of urls) raw.urls += u.length
  const rest = text.replace(URL_RE, "")
  // 2) segmentación del resto: partición exacta (todo carácter cuenta 1 vez).
  //    Se acumulan LONGITUDES y se hace ceil POR COMPONENTE al final: un ceil
  //    por palabra inflaría el español (palabras cortas "de","la" = 1 token
  //    cada 2 chars) sin aportar conservadurismo real.
  for (const m of rest.matchAll(SEGMENT_RE)) {
    const seg = m[0]
    if (/^\s+$/.test(seg)) raw.whitespace += seg.length
    else if (/^[A-Za-zÀ-ÿ0-9]/.test(seg)) {
      if (/\d/.test(seg)) raw.identifiers += seg.length
      else raw.words += seg.length
    } else raw.symbols += seg.length
  }
  const components: TokenComponents = {
    words: Math.ceil(raw.words / ESTIMATOR_RATES.word),    identifiers: Math.ceil(raw.identifiers / ESTIMATOR_RATES.identifier),
    urls: Math.ceil(raw.urls / ESTIMATOR_RATES.url),
    symbols: Math.ceil(raw.symbols / ESTIMATOR_RATES.symbol),
    whitespace: Math.ceil(raw.whitespace / ESTIMATOR_RATES.whitespace),
  }
  const tokens =
    components.words + components.identifiers + components.urls + components.symbols + components.whitespace
  return { tokens, components, method: METHOD_NOTE }
}

const METHOD_NOTE =
  "Estimación APROXIMADA por componentes (urls/ids len/2, palabras/espacios len/3, símbolos 1/char) sin tokenizer compatible en el proyecto; NO es tokenización real."

/** Compatibilidad M3.5.7: total estimado (nunca menor que ceil(len/3)). */
export function estimateTokens(text: string): number {
  return estimateTokensDetailed(text).tokens
}

export type PreflightState = "READY" | "NEEDS_REVIEW" | "BLOCKED"

export interface PreflightInput {
  system: string
  packet: string
  /** Informativo: el brief va dentro del packet (no se suma dos veces). */
  briefText?: string
  metadataText?: string
  /** Reserva de salida (default OUTPUT_RESERVE_DEFAULT). */
  outputReserve?: number
  /** TPM conocida (default KNOWN_LIMITS.GROQ_TPM). */
  knownTpm?: number
  /** Margen de incertidumbre del estimador (default 0.1). */
  uncertaintyRatio?: number
}

export interface PreflightTokens {
  // desglose de entrada
  system: number
  packet: number
  brief: number // informativo (dentro del packet; NO se suma)
  metadata: number
  /** Estimación base de entrada (suma de componentes, sin margen). */
  inputBase: number
  /** Margen de incertidumbre del estimador (configurable). */
  uncertaintyMargin: number
  /** inputBase + uncertaintyMargin — lo que se compara con el presupuesto. */
  inputTotal: number
  /** Suma de componentes inciertos (URLs+ids+símbolos) sobre los que aplica
   *  el margen de incertidumbre (palabras/espacios ya llevan holgura). */
  uncertainBase: number
  // reservas y presupuesto (cada magnitud, contada UNA vez)
  outputReserved: number
  safetyMargin: number
  knownTpm: number
  /** TPM − safetyMargin: presupuesto disponible para ESTA solicitud. */
  availableBudget: number
  /** availableBudget − outputReserved: input máximo para READY. */
  budgetStrict: number
  /** Alias de availableBudget (compat M3.5.7). */
  budgetLoose: number
  /** inputTotal + outputReserved: consumo total estimado de la solicitud. */
  estimatedTotalRequest: number
  confidence: "APPROXIMATE"
}

export interface PreflightResult {
  state: PreflightState
  tokens: PreflightTokens
  estimationNote: string
  reasons: string[]
}

export function preflight(input: PreflightInput): PreflightResult {
  const knownTpm = input.knownTpm ?? KNOWN_LIMITS.GROQ_TPM
  const outputReserved = input.outputReserve ?? OUTPUT_RESERVE_DEFAULT
  const uncertaintyRatio = input.uncertaintyRatio ?? KNOWN_LIMITS.UNCERTAINTY_RATIO

  // ── Datos de configuración inválidos → BLOCKED (condición de seguridad) ──
  const invalid =
    !Number.isFinite(knownTpm) ||
    knownTpm <= 0 ||
    !Number.isFinite(outputReserved) ||
    outputReserved < 0 ||
    !Number.isFinite(uncertaintyRatio) ||
    uncertaintyRatio < 0
  if (invalid) {
    return {
      state: "BLOCKED",
      tokens: emptyTokens(knownTpm, outputReserved),
      estimationNote: METHOD_NOTE,
      reasons: [
        `datos de configuración inválidos (TPM=${knownTpm}, reservaSalida=${outputReserved}, incertidumbre=${uncertaintyRatio}): preflight BLOCKED sin estimar.`,
      ],
    }
  }

  const safetyMargin = Math.round(knownTpm * KNOWN_LIMITS.SAFETY_RATIO)
  const availableBudget = knownTpm - safetyMargin
  const budgetStrict = availableBudget - outputReserved
  if (budgetStrict < 0) {
    // La reserva de salida sola ya consume el presupuesto: nada puede ser READY.
    return {
      state: "BLOCKED",
      tokens: emptyTokens(knownTpm, outputReserved),
      estimationNote: METHOD_NOTE,
      reasons: [
        `reserva de salida ${outputReserved} ≥ presupuesto disponible ${availableBudget} (TPM ${knownTpm} − margen ${safetyMargin}): ninguna solicitud puede caber.`,
      ],
    }
  }

  const tSystem = estimateTokensDetailed(input.system)
  const tPacket = estimateTokensDetailed(input.packet)
  const tBrief = estimateTokensDetailed(input.briefText || "")
  const tMeta = estimateTokensDetailed(input.metadataText || "")
  // El brief va DENTRO del packet (informativo en el desglose; NO se suma dos veces)
  const inputBase = tSystem.tokens + tPacket.tokens + tMeta.tokens
  const uncertainOf = (d: TokenEstimate) =>
    d.components.identifiers + d.components.urls + d.components.symbols
  const uncertainBase = uncertainOf(tSystem) + uncertainOf(tPacket) + uncertainOf(tMeta)
  const uncertaintyMargin = Math.ceil(uncertainBase * uncertaintyRatio)
  const inputTotal = inputBase + uncertaintyMargin
  const estimatedTotalRequest = inputTotal + outputReserved

  const reasons: string[] = []
  let state: PreflightState = "READY"

  if (inputTotal > availableBudget) {
    state = "BLOCKED"
    reasons.push(
      `input estimado ${inputTotal} tokens (base ${inputBase} + incertidumbre ${uncertaintyMargin}) > presupuesto disponible ${availableBudget} (TPM conocido ${knownTpm} − margen ${safetyMargin}): la solicitud superaría el límite TPM conocido aunque la salida no contara.`
    )
  } else if (inputTotal > budgetStrict) {
    state = "NEEDS_REVIEW"
    reasons.push(
      `input estimado ${inputTotal} tokens (base ${inputBase} + incertidumbre ${uncertaintyMargin}) cabe en lo disponible (${availableBudget}) pero excede el estricto ${budgetStrict} (disponible − salida ${outputReserved}): presupuesto NO verificable sin saber si la salida cuenta en la TPM.`
    )
  } else {
    reasons.push(
      `input estimado ${inputTotal} tokens (base ${inputBase} + incertidumbre ${uncertaintyMargin}) ≤ presupuesto estricto ${budgetStrict} (TPM ${knownTpm} − salida ${outputReserved} − margen ${safetyMargin}); consumo total estimado ${estimatedTotalRequest} ≤ disponible ${availableBudget}.`
    )
  }

  return {
    state,
    tokens: {
      system: tSystem.tokens,
      packet: tPacket.tokens,
      brief: tBrief.tokens,
      metadata: tMeta.tokens,
      inputBase,
      uncertainBase,
      uncertaintyMargin,
      inputTotal,
      outputReserved,
      safetyMargin,
      knownTpm,
      availableBudget,
      budgetStrict,
      budgetLoose: availableBudget,
      estimatedTotalRequest,
      confidence: "APPROXIMATE",
    },
    estimationNote: `${METHOD_NOTE} Margen de incertidumbre ${Math.round(uncertaintyRatio * 100)}% sobre componentes inciertos (URLs/ids/símbolos; palabras/espacios ya llevan holgura ≥25%). TPM=8000 tomada del error 413 real de M3.5.6; el margen de seguridad cubre además consumo previo de la cuota por otras llamadas.`,
    reasons,
  }
}

function emptyTokens(knownTpm: number, outputReserved: number): PreflightTokens {
  return {
    system: 0,
    packet: 0,
    brief: 0,
    metadata: 0,
    inputBase: 0,
    uncertainBase: 0,
    uncertaintyMargin: 0,
    inputTotal: 0,
    outputReserved,
    safetyMargin: 0,
    knownTpm,
    availableBudget: 0,
    budgetStrict: 0,
    budgetLoose: 0,
    estimatedTotalRequest: 0,
    confidence: "APPROXIMATE",
  }
}
