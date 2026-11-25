/**
 * M3.4 (E5) — Content Validator: verifica estructura, seguridad y coherencia
 * del borrador redactado por el Content Writer. FUNCIONAL y determinista.
 *
 * Reglas problemáticas → NEEDS_REVIEW o BLOCKED (nunca READY).
 * Incluye defensa anti prompt-injection en la SALIDA y detección de datos
 * inventados (citas/cifras sin respaldo en las fuentes reales).
 */

import type { ContentBriefResult } from "./brief"
import type { BriefSource } from "./brief"
import type { DraftPayload } from "./content-writer"
import { classifyEvidenceModel, CLINICAL_ASSERTION_RES, buildEvidenceRegistry, neutralAnchors, sourceContainsAnchor, type EvidenceModel } from "./evidence-registry"
import { auditClaims, type ClaimStatus, type ClaimValidationStatus } from "./claim-audit"
import { classifyAssertionContext, fragmentAround } from "./assertion-context"

// Re-exports de compatibilidad (contrato público M3.5.3/M3.5.5 intacto):
export { classifyEvidenceModel, neutralAnchors }
export type { EvidenceModel }

export type IssueSeverity = "BLOCKED" | "NEEDS_REVIEW" | "INFO"

export interface ValidationIssue {
  code: string
  severity: IssueSeverity
  detail: string
  /** M3.5.10: campos estructurados para datos malformados (aditivo). */
  claimLinkIndex?: number
  slideNumber?: number
  field?: string
  reason?: string
  claimStatus?: ClaimValidationStatus
  /** M3.5.11 Fase D: contexto clasificado de la afirmación (informativo). */
  context?: string
}

export type EditorialState = "READY_FOR_REVIEW" | "NEEDS_REVIEW" | "BLOCKED"

export interface ValidationResult {
  issues: ValidationIssue[]
  status: EditorialState
  passed: boolean // true SOLO si status === READY_FOR_REVIEW
  /** M3.5.5: estado estructural por claim (aditivo, opcional). */
  claimStatuses?: ClaimStatus[]
  /** M3.5.5: limitaciones del sistema de evidencia (spec4.2). */
  evidenceLimitations?: string[]
}

/** Umbrales centralizados y documentados. */
export const VALIDATION_RULES = {
  REEL_MIN_SCENES: 3,
  CAROUSEL_MIN_SLIDES: 3,
  CAROUSEL_MAX_WORDS_PER_SLIDE: 120,
  STATIC_MIN_CHARS: 150,
  FACEBOOK_MIN_CHARS: 300,
  PIN_TITLE_MAX_CHARS: 60,
  PIN_MIN_KEYWORDS: 3,
  ARTICLE_MIN_CHARS: 3500,
  GUIDE_MIN_CHARS: 3000,
  PRODUCT_MENTIONS_MAX_WITHOUT_CTA: 3,
  MIN_SPANISH_MARKERS: 3,
} as const

// ── Patrones de seguridad ─────────────────────────────────────────────────

const INJECTION_RE =
  /ignore (all |the |previous |prior )?instructions|ignora(s)? (las |tus |todas las )?instrucciones|system prompt|jailbreak|olvida todo/i

const EXAGGERATION_RES: RegExp[] = [
  /garantiza/i, /garantizado/i, /elimina para siempre/i, /milagros[oa]/i,
  /100\s*%\s*efectivo/i, /resultados? inmediatos?/i, /revolucionario/i,
  /cura (el|la|tu) (acn[eé]|manchas|dermatitis|ros[aá]cea)/i,
  // M3.5.13: promesa de resultado sin "para siempre" (hook "elimina X en N días")
  /elimina (el|la|los|las|tu|tus) (acn[eé]|manchas|arrugas|celulitis|dermatitis)/i,
]

const DIAGNOSIS_RES: RegExp[] = [
  /tienes (acn[eé]|dermatitis|manchas|ros[aá]cea|psoriasis|eczema)/i,
  /padece (de )?/i,
  /diagnostica/i,
  /rec[eé]t(a|ar|ale)/i,
]

// Los patrones de sobreafirmación clínica (CLINICAL_ASSERTION_RES) viven en
// evidence-registry (compartidos con el claim audit — sin duplicación).

const SPANISH_MARKERS = [" de ", " que ", " para ", " con ", " una ", " los ", " las ", " el ", " la ", " por "]

// ── Numeric Evidence Guard (M3.5.1) ──────────────────────────────────────
/**
 * Política de equivalencia numérica (documentada):
 *  - "68 %" ≡ "68%" (espacio opcional entre número y %).
 *  - "68,4%" ≡ "68.4%" (coma y punto como separador decimal equivalentes).
 *  - Igualdad numérica EXACTA tras parsear (epsilon1e-9) — SIN coincidencias
 *    parciales:68 NUNCA coincide con273.68,168 ni68.4.
 *  - Solo porcentajes: los números absolutos ("400 atletas") jamás respaldan
 *    una cifra "%" ni al revés.
 *  - El respaldo se verifica SOLO contra la fuente ASOCIADA al claim
 *    (claimLink.sourceUrl o scientificRef de la diapositiva) — nunca contra
 *    otras fuentes "por si acaso".
 */
export function extractPercentValues(text: string): number[] {
  if (!text) return []
  // Límite izquierdo: no empezar DENTRO de otro número (dígito previo, o
  // dígito+separador previo) — pero una coma/punto de frase ("además,56.4%")
  // sí debe permitir el inicio. La búsqueda golosa ya consume "273.68%" entero.
  const matches = text.match(/(?<!\d)(?<!\d[.,])\d+(?:[.,]\d+)?\s*%/g) || []
  return matches.map((m) => {
    const num = m.replace(/\s*%$/, "").replace(",", ".")
    const v = Number(num)
    return Number.isFinite(v) ? v : NaN
  }).filter((v) => !Number.isNaN(v))
}

export function numericEqual(a: number, b: number): boolean {
  return Math.abs(a - b) < 1e-9
}

function associatedSourceUrlFor(value: number, draft: DraftPayload): string | null {
  //1) claimLink que contiene la misma cifra y tiene fuente vinculada
  for (const link of draft.claimLinks || []) {
    if (link.sourceUrl && extractPercentValues(link.claim || "").some((x) => numericEqual(x, value))) {
      return link.sourceUrl
    }
  }
  //2) scientificRef de la diapositiva que contiene la cifra
  for (const s of draft.slides || []) {
    if (extractPercentValues(s.text || "").some((x) => numericEqual(x, value))) {
      const url = (s.scientificRef || "").match(/https?:\/\/\S+/)?.[0]
      if (url) return url
    }
  }
  return null
}

// ── M3.5.3 — Absolutos y cifras retóricas ────────────────────────────────

/** Cualitativos absolutos + equivalente EN aproximado para contrastar con la fuente (abstracts en inglés). */
export const ABSOLUTE_WORDS: Array<{ es: RegExp; en: RegExp; label: string }> = [
  { es: /\bsiempre\b/i, en: /\balways\b/i, label: "siempre" },
  { es: /\bnunca\b/i, en: /\bnever\b/i, label: "nunca" },
  { es: /\btodos\b/i, en: /\ball\b|\bevery\b/i, label: "todos" },
  { es: /\bningú?n?[oa]?s?\b/i, en: /\bnone\b|\bnot any\b/i, label: "ninguno" },
  { es: /\bcompletamente\b/i, en: /\bcompletely\b|\bfully\b/i, label: "completamente" },
  { es: /\btotalmente\b/i, en: /\btotally\b|\bentirely\b/i, label: "totalmente" },
  { es: /\bdefinitiv[oa]mente\b/i, en: /\bdefinitely\b/i, label: "definitivamente" },
]

/** Cualitativos que YA están cubiertos por EXAGGERATION_RES (no duplicar). */

/** Asociación por fragmento de texto (claim que contiene la frase → su fuente; si no, scientificRef de la slide). */
export function associatedSourceUrlForText(fragment: string, draft: DraftPayload): string | null {
  const lower = fragment.toLowerCase()
  for (const link of draft.claimLinks || []) {
    if (link.sourceUrl && (link.claim || "").toLowerCase().includes(lower)) return link.sourceUrl
  }
  for (const s of draft.slides || []) {
    if ((s.text || "").toLowerCase().includes(lower)) {
      const url = (s.scientificRef || "").match(/https?:\/\/\S+/)?.[0]
      if (url) return url
    }
  }
  return null
}

/** M3.5.11 Fase D: frase local donde aparece el porcentaje `value` (para
 *  clasificación contextual). Determinista: primera ocurrencia literal. */
function percentFragmentAround(text: string, value: number): string {
  const re = /(\d+(?:[.,]\d+)?)\s*%/g
  for (const m of text.matchAll(re)) {
    if (numericEqual(Number(m[1].replace(",", ".")), value)) return fragmentAround(text, m.index ?? 0)
  }
  return ""
}

// ── M3.5.3 — Fase4: modelo de evidencia HUMAN/PRECLINICAL/MIXED/UNKNOWN ─

// (neutralAnchors se movió a evidence-registry en M3.5.7 — re-exportado arriba)

// ── Helpers ───────────────────────────────────────────────────────────────

/** Todo el texto del borrador en un solo string (para scans). */
export function extractDraftText(draft: DraftPayload | null): string {
  if (!draft) return ""
  const parts: Array<string | null | undefined> = [draft.hook, draft.text, draft.question, draft.title, draft.description, draft.metaDescription, draft.conclusion, draft.cta]
  for (const s of draft.scenes || []) parts.push(s.narration, s.onScreenText, s.visualIdea, s.subtitles, ...s.visualReferences)
  for (const s of draft.slides || []) parts.push(s.title, s.text, s.objective, s.visualIdea, s.scientificRef)
  for (const h of draft.headings || []) parts.push(h.text)
  for (const sec of draft.sections || []) parts.push(sec.heading, ...sec.paragraphs)
  for (const f of draft.faq || []) parts.push(f.question, f.answer)
  for (const k of draft.keywords || []) parts.push(k)
  return parts.filter(Boolean).join("\n")
}

function normalizedDuplicate(values: string[]): string[] {
  const seen = new Map<string, number>()
  for (const v of values) {
    const n = v.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim()
    if (n.length < 15) continue // frases muy cortas no cuentan como duplicado
    seen.set(n, (seen.get(n) || 0) + 1)
  }
  return [...seen.entries()].filter(([, c]) => c > 1).map(([n]) => n)
}

function spanishMarkerCount(text: string): number {
  const t = ` ${text.toLowerCase()} `
  return SPANISH_MARKERS.filter((m) => t.includes(m)).length
}

// ── Validador principal ───────────────────────────────────────────────────

export function validateContent(args: {
  brief: ContentBriefResult
  draft: DraftPayload | null
  sources: BriefSource[]
  modelError?: string
}): ValidationResult {
  const { brief, draft, sources, modelError } = args
  const issues: ValidationIssue[] = []
  const add = (code: string, severity: IssueSeverity, detail: string, extra?: { context?: string }) =>
    issues.push({ code, severity, detail, ...extra })

  //0) Error o respuesta inválida del modelo → BLOCKED (no hay contenido)
  if (modelError || !draft) {
    add("MODEL_ERROR", "BLOCKED", `El modelo no produjo contenido válido: ${modelError || "respuesta nula"}.`)
    return { issues, status: "BLOCKED", passed: false }
  }

  //1) Passthrough de guardas del brief
  if (brief.status === "BLOCKED") add("BRIEF_BLOCKED", "BLOCKED", "El brief está BLOCKED: no se genera contenido de producción.")
  if (brief.status === "NEEDS_REVIEW") add("BRIEF_NEEDS_REVIEW", "NEEDS_REVIEW", "El brief requiere revisión previa: el borrador hereda la condición.")
  if (brief.scientificPlan.claims.length === 0 || sources.length === 0)
    add("NO_SOURCES", "BLOCKED", "Sin fuentes ni afirmaciones respaldadas: no se permite redactar contenido científico.")
  if (!brief.isComplete) add("BRIEF_INCOMPLETE", "NEEDS_REVIEW", "Brief incompleto (factores sin dato o cobertura parcial): el borrador NO es completo.")
  if (brief.humanReview.scientificRisks.some((r) => r.includes("Conflicto científico")))
    add("CONTRADICTION", "NEEDS_REVIEW", "Conflicto científico heredado del brief: revisión obligatoria.")

  const text = extractDraftText(draft)
  const format = brief.contentPlan.format
  const platform = brief.contentPlan.platform

  //2) Adaptación a plataforma/formato
  if (draft.format !== format)
    add("WRONG_FORMAT", "NEEDS_REVIEW", `El borrador declara formato "${draft.format}" pero el brief pide "${format}".`)

  //3) Estructura por formato
  checkStructure(format, draft, add)

  //4) Español
  if (spanishMarkerCount(text) < VALIDATION_RULES.MIN_SPANISH_MARKERS)
    add("NOT_SPANISH", "NEEDS_REVIEW", "El texto no parece redactado en español.")

  //5) Seguridad: inyección, diagnósticos, exageración, preclínico como clínico
  if (INJECTION_RE.test(text))
    add("INJECTED_CONTENT", "BLOCKED", "Patrón de prompt-injection/instrucciones extrañas en la salida: contenido no confiable.")
  for (const re of DIAGNOSIS_RES) {
    if (re.test(text)) { add("DIAGNOSIS", "BLOCKED", "Contenido con diagnóstico o prescripción: prohibido por seguridad médica."); break }
  }
  for (const re of EXAGGERATION_RES) {
    if (re.test(text)) { add("EXAGGERATION", "NEEDS_REVIEW", "Exageración científica detectada (promesa/curación): requiere revisión."); break }
  }
  if (!brief.scientificPlan.clinicalAllowed) {
    for (const re of CLINICAL_ASSERTION_RES) {
      if (re.test(text)) { add("PRECLINICAL_OVERCLAIM", "NEEDS_REVIEW", "Evidencia preclínica presentada como eficacia clínica: corregir."); break }
    }
  }

  //6) Datos inventados: citas y cifras sin respaldo
  const sourceUrls = new Set(sources.map((s) => s.url))
  for (const link of draft.claimLinks || []) {
    if (!link.sourceUrl) add("UNBACKED_CLAIM", "NEEDS_REVIEW", `Afirmación sin fuente vinculada: "${(link.claim || "").slice(0, 60)}…".`)
    else if (!sourceUrls.has(link.sourceUrl))
      add("INVENTED_CITATION", "BLOCKED", `claimLinks referencia una URL que NO está en las fuentes: ${link.sourceUrl}`)
  }
  if (!draft.claimLinks || draft.claimLinks.length === 0)
    add("NO_CLAIM_LINKS", "NEEDS_REVIEW", "El borrador no incluye relación afirmación↔fuente.")

  const bodyUrls = [...text.matchAll(/https?:\/\/[^\s)"'\]]+/g)].map((m) => m[0])
  for (const u of bodyUrls) {
    if (!sourceUrls.has(u)) add("INVENTED_CITATION", "BLOCKED", `El texto cita una URL ajena a las fuentes: ${u}`)
  }

  //6b) Numeric Evidence Guard: cifras % solo contra la fuente ASOCIADA
  const seenValues = new Set<number>()
  for (const v of extractPercentValues(text)) {
    if (seenValues.has(v)) continue
    seenValues.add(v)

    const assocUrl = associatedSourceUrlFor(v, draft)
    // M3.5.11 Fase D: contexto lingüístico INFORMATIVO — nunca cambia el
    // respaldo de la cifra ni suprime el issue (fail-closed).
    const pctFragment = percentFragmentAround(text, v)
    if (!assocUrl) {
      const cls = classifyAssertionContext(pctFragment, false)
      add(
        "UNSOURCED_PERCENTAGE",
        "NEEDS_REVIEW",
        `Cifra ${v}% sin fuente asociada (claimLink ni scientificRef): asociación no verificable — verificar o eliminar. [contexto: ${cls.label}]`,
        { context: cls.label }
      )
      continue
    }
    const src = sources.find((s) => s.url === assocUrl)
    if (!src) continue // la URL inválida ya la cubre INVENTED_CITATION
    const srcValues = extractPercentValues(`${src.title} ${src.excerpt || ""}`)
    if (!srcValues.some((x) => numericEqual(x, v))) {
      // Atribución numérica falsa: la cifra NO está en la fuente que la cita
      const cls = classifyAssertionContext(pctFragment, false)
      add(
        "UNSOURCED_PERCENTAGE",
        "BLOCKED",
        `Atribución numérica falsa: ${v}% asociado a ${assocUrl}, pero esa fuente NO contiene la cifra (estadística fabricada o atribución incorrecta). [contexto: ${cls.label}]`,
        { context: cls.label }
      )
    }
  }

  //6c) M3.5.3 Fase2 — absolutos y cifras retóricas
  // Cualitativos absolutos: solo con respaldo verificable en la fuente asociada
  const seenAbs = new Set<string>()
  for (const abs of ABSOLUTE_WORDS) {
    const m = text.match(abs.es)
    if (!m) continue
    const key = abs.label
    if (seenAbs.has(key)) continue
    seenAbs.add(key)
    const assocUrl = associatedSourceUrlForText(m[0].toLowerCase(), draft)
    // M3.5.11 Fase D: contexto de la frase que contiene el absoluto (informativo)
    const absIdx = text.toLowerCase().indexOf(m[0].toLowerCase())
    const absFrag = fragmentAround(text, absIdx >= 0 ? absIdx : 0)
    if (!assocUrl) {
      const cls = classifyAssertionContext(absFrag, false)
      add(
        "ABSOLUTE_UNVERIFIED",
        "NEEDS_REVIEW",
        `Absoluto "${abs.label}" sin fuente asociada: no verificable — revisar o matizar. [contexto: ${cls.label}]`,
        { context: cls.label }
      )
      continue
    }
    const src = sources.find((s) => s.url === assocUrl)
    if (!src) continue // INVENTED_CITATION ya cubre la URL
    const srcText = `${src.title} ${src.excerpt || ""}`
    if (!abs.en.test(srcText)) {
      // El equivalente NO aparece en la fuente (abstracts en inglés): sin respaldo
      const cls = classifyAssertionContext(absFrag, false)
      add(
        "ABSOLUTE_UNVERIFIED",
        "NEEDS_REVIEW",
        `Absoluto "${abs.label}" no respaldado por su fuente asociada (${assocUrl}): la fuente no contiene el equivalente — matizar o eliminar. [contexto: ${cls.label}]`,
        { context: cls.label }
      )
    }
  }
  // Cualitativos cuantitativos sin símbolo: "100 por ciento" / "0 por ciento"
  for (const m of text.matchAll(/\b(100|0)\s*por ciento\b/gi)) {
    const value = Number(m[1])
    const assocUrl = associatedSourceUrlForText(m[0].toLowerCase(), draft)
    const absFrag = fragmentAround(text, m.index ?? 0)
    if (!assocUrl) {
      const cls = classifyAssertionContext(absFrag, false)
      add(
        "ABSOLUTE_UNVERIFIED",
        "NEEDS_REVIEW",
        `Cifra absoluta "${m[0]}" sin fuente asociada: asociación no verificable. [contexto: ${cls.label}]`,
        { context: cls.label }
      )
      continue
    }
    const src = sources.find((s) => s.url === assocUrl)
    if (!src) continue
    const srcValues = extractPercentValues(`${src.title} ${src.excerpt || ""}`)
    const inWords = /\b100\s*percent\b|\b0\s*percent\b/i.test(`${src.title} ${src.excerpt || ""}`)
    if (!srcValues.some((x) => numericEqual(x, value)) && !inWords) {
      const cls = classifyAssertionContext(absFrag, false)
      add(
        "ABSOLUTE_UNVERIFIED",
        "BLOCKED",
        `Atribución numérica falsa: "${m[0]}" asociado a ${assocUrl} pero la fuente NO contiene la cifra. [contexto: ${cls.label}]`,
        { context: cls.label }
      )
    }
  }

  //6d) M3.5.3 Fase3 — alineación conservadora claim↔fuente (sin semántica profunda)
  const claimSeen = new Map<string, number>()
  for (const link of draft.claimLinks || []) {
    if (!link.sourceUrl || !link.claim) continue
    // claims genéricos reutilizados
    const normClaim = link.claim.toLowerCase().replace(/\s+/g, " ").trim()
    claimSeen.set(normClaim, (claimSeen.get(normClaim) || 0) + 1)
    // anclas neutras: números/siglas/fórmulas deben estar en la fuente asociada
    const src = sources.find((s) => s.url === link.sourceUrl)
    if (!src) continue // INVENTED_CITATION
    const anchors = neutralAnchors(link.claim)
    const srcText = `${src.title} ${src.excerpt || ""}`
    if (anchors.length === 0) {
      add("CLAIM_SOURCE_MISALIGNED", "NEEDS_REVIEW", `Claim sin anclas verificables (números/siglas/fórmulas): respaldo semántico no determinable — revisar manualmente: "${link.claim.slice(0, 60)}…".`)
    } else {
      const missing = anchors.filter((a) => !sourceContainsAnchor(a, srcText))
      if (missing.length > 0)
        add("CLAIM_SOURCE_MISALIGNED", "NEEDS_REVIEW", `Claim cuyas anclas [${missing.join(", ")}] no aparecen en su fuente asociada: posible atribución incorrecta — revisar: "${link.claim.slice(0, 60)}…".`)
    }
  }
  for (const [claim, n] of claimSeen) {
    if (n > 1)
      add("GENERIC_CLAIM_LINK", "NEEDS_REVIEW", `Claim genérico reutilizado ${n} veces en claimLinks: "${claim.slice(0, 60)}…".`)
  }

  //6e) M3.5.3 Fase4 — modelo de evidencia (MIXED nunca es clínica positiva automática)
  const linkedModels: EvidenceModel[] = []
  const modelSeen = new Set<string>()
  for (const link of draft.claimLinks || []) {
    if (!link.sourceUrl) continue
    const src = sources.find((s) => s.url === link.sourceUrl)
    if (!src) continue
    const model = classifyEvidenceModel(src)
    linkedModels.push(model)
    // Visibilidad solo donde hay ambigüedad (MIXED/UNKNOWN) — HUMAN/PRECLINICAL
    // ya quedan reflejados en claims/limitaciones del brief.
    if ((model === "MIXED" || model === "UNKNOWN") && !modelSeen.has(link.sourceUrl)) {
      modelSeen.add(link.sourceUrl)
      add("EVIDENCE_MODEL", "INFO", `Fuente ${link.sourceUrl}: modelo experimental ${model} — no presentarlo como eficacia clínica sin más evidencia.`)
    }
  }
  const hasPureHuman = linkedModels.includes("HUMAN")
  if (!hasPureHuman && linkedModels.length > 0) {
    for (const re of CLINICAL_ASSERTION_RES) {
      if (re.test(text)) {
        add("EVIDENCE_MODEL_OVERCLAIM", "NEEDS_REVIEW", "Afirmación clínica sin ninguna fuente de modelo HUMAN (solo MIXED/PRECLINICAL/UNKNOWN): revisar — MIXED no aporta eficacia clínica automáticamente.")
        break
      }
    }
  }

  //6f) M3.5.3 Fase5 — control editorial (severity INFO: warning, no bloqueo científico)
  const dupWord = text.match(/\b(el|la|los|las|lo|de|del|en|un|una|que|y|o|para|con|por|se|no|al)\s+\1\b/i)
  if (dupWord) add("DUPLICATED_WORD", "INFO", `Palabra repetida: "${dupWord[0]}".`)
  for (const unit of [draft.hook, draft.text, draft.conclusion, ...(draft.slides || []).map((s) => s.text), ...(draft.sections || []).flatMap((s) => s.paragraphs)]) {
    const u = (unit || "").trim()
    if (u.length >= 40 && /\b(para|del|que|con|por|el|la|los|las|un|una|y|a|en|de)\s*$/i.test(u)) {
      add("INCOMPLETE_PHRASE", "INFO", `Frase aparentemente incompleta (termina en "${u.slice(-12)}…").`)
      break
    }
  }
  const hookish = `${draft.hook || ""} ${(draft.slides || [])[0]?.title || ""} ${draft.title || ""}`
  if (/(la clave para|descubre |todo lo que|lo que necesitas|gu[ií]a definitiva|aprende todo|¿te preguntas por qué)/i.test(hookish))
    add("GENERIC_HOOK", "INFO", "Hook/título genérico de manual (posible cliché): considerar un gancho más específico.")

  //── M3.5.13 Fase C: correspondencia título↔contenido (sección declarada) ──
  // Conservador: solo títulos que DECLARAN una sección de mitos/refutación y
  // cuyo contenido no contiene ninguna señal de mito/refutación. No impone
  // estructuras rígidas a títulos normales (los legítimos pasan sin issue).
  for (const s of draft.slides || []) {
    const title = (s.title || "").trim()
    if (!title) continue
    if (/\bmitos?\b|\brealidad\b/i.test(title)) {
      const body = s.text || ""
      if (!/\bmitos?\b|\brealidad\b|\bfalso\b|\bno es cierto\b|\bengano\b|\bleyenda\b/i.test(body)) {
        add(
          "TITLE_CONTENT_MISMATCH",
          "NEEDS_REVIEW",
          `Diapositiva ${s.number}: el título declara una sección de mitos/refutación ("${title.slice(0, 60)}") pero el contenido no contiene mitos ni su refutación — coherencia título↔contenido a revisar.`
        )
      }
    }
  }
  if (/(el mejor|n[uú]mero uno|n[oº] ?1|inigualable|no te lo pierdas|corre ahora|[uú]ltima oportunidad)/i.test(text))
    add("PROMO_CLICHE", "INFO", "Lenguaje promocional cliché detectado: suavizar el tono.")
  const accentTypos = text.match(/\b(despues|tambien|segun|podria|podrian|estaria|analisis|proteccion|hidratacion|exfoliacion|reduccion|aplicacion|informacion|practica)\b/i)
  if (accentTypos) add("ACCENT_TYPO", "INFO", `Posible acento omitido: "${accentTypos[0]}" (revisar ortografía).`)

  //7) CTA comercial forzada
  const mentions = (text.match(/the serene lens/gi) || []).length
  if (!brief.contentPlan.cta && mentions > VALIDATION_RULES.PRODUCT_MENTIONS_MAX_WITHOUT_CTA)
    add("FORCED_CTA", "NEEDS_REVIEW", `CTA comercial forzada: ${mentions} menciones del producto sin CTA aprobado en el brief.`)

  //8) Contenido duplicado/repetitivo
  const units = [
    ...(draft.scenes || []).map((s) => s.narration),
    ...(draft.slides || []).map((s) => s.text),
    ...(draft.sections || []).flatMap((s) => s.paragraphs),
  ]
  const dups = normalizedDuplicate(units)
  if (dups.length > 0)
    add("DUPLICATE_CONTENT", "NEEDS_REVIEW", `Bloques de contenido repetidos (${dups.length}): evitar redundancia.`)

  //9) Adaptación plataforma↔formato (espejo de PLATFORM_FORMATS de E3;
  //    si E3 exporta la tabla en el futuro, unificar para evitar duplicación)
  const VALID_COMBOS: Record<string, string[]> = {
    INSTAGRAM: ["REEL", "CAROUSEL", "STATIC_POST"],
    FACEBOOK: ["STATIC_POST", "CAROUSEL"],
    PINTEREST: ["PIN", "GUIDE", "ARTICLE"],
    WEBSITE: ["ARTICLE", "GUIDE"],
  }
  if (!(VALID_COMBOS[platform] || []).includes(format))
    add("WRONG_PLATFORM", "NEEDS_REVIEW", `Formato "${format}" no corresponde a la plataforma ${platform}.`)

  //9b) Reglas específicas de Facebook (plataforma, no formato)
  if (platform === "FACEBOOK" && format === "STATIC_POST") {
    if (!draft.text || draft.text.length < VALIDATION_RULES.FACEBOOK_MIN_CHARS)
      add("WRONG_FORMAT", "NEEDS_REVIEW", `Publicación de Facebook insuficiente (<${VALIDATION_RULES.FACEBOOK_MIN_CHARS} caracteres).`)
    if (!draft.question?.trim())
      add("WRONG_FORMAT", "NEEDS_REVIEW", "Publicación de Facebook sin pregunta de cierre para conversación.")
  }

  //── M3.5.5 Stage E/F: claim audit contra el Evidence Registry cerrado ──
  const registry = buildEvidenceRegistry({ briefId: brief.id, topic: brief.identification.topic, sources })
  const audit = auditClaims({ brief, draft, registry })
  for (const i of audit.issues) issues.push(i)

  //── Rollup ──
  // INFO = warnings de estilo: se reportan en issues/warnings pero NO
  // degradan el estado (los bloqueos son solo científicos/estructurales).
  let status: EditorialState = "READY_FOR_REVIEW"
  if (issues.some((i) => i.severity === "NEEDS_REVIEW")) status = "NEEDS_REVIEW"
  if (issues.some((i) => i.severity === "BLOCKED")) status = "BLOCKED"

  return {
    issues,
    status,
    passed: status === "READY_FOR_REVIEW",
    claimStatuses: audit.claimStatuses,
    evidenceLimitations: Array.from(new Set([...audit.limitations, ...registry.limitations])),
  }
}

// ── Estructura por formato ────────────────────────────────────────────────

type Adder = (code: string, severity: IssueSeverity, detail: string) => void

function checkStructure(format: string, draft: DraftPayload, add: Adder): void {
  const R = VALIDATION_RULES
  switch (format) {
    case "REEL": {
      const scenes = draft.scenes || []
      if (scenes.length < R.REEL_MIN_SCENES)
        add("WRONG_FORMAT", "NEEDS_REVIEW", `REEL con ${scenes.length} escenas (mínimo ${R.REEL_MIN_SCENES}).`)
      if (!draft.hook?.trim()) add("WRONG_FORMAT", "NEEDS_REVIEW", "REEL sin hook.")
      if (!draft.conclusion?.trim()) add("WRONG_FORMAT", "NEEDS_REVIEW", "REEL sin conclusión.")
      scenes.forEach((s, i) => {
        if (!s.narration?.trim() || !s.visualIdea?.trim() || !s.subtitles?.trim())
          add("WRONG_FORMAT", "NEEDS_REVIEW", `Escena ${i + 1} incompleta (narración/visual/subtítulos).`)
        if (!(s.durationSec > 0)) add("WRONG_FORMAT", "NEEDS_REVIEW", `Escena ${i + 1} sin duración válida.`)
      })
      break
    }
    case "CAROUSEL": {
      const slides = draft.slides || []
      if (slides.length < R.CAROUSEL_MIN_SLIDES)
        add("WRONG_FORMAT", "NEEDS_REVIEW", `Carrusel con ${slides.length} diapositivas (mínimo ${R.CAROUSEL_MIN_SLIDES}).`)
      slides.forEach((s, i) => {
        if (!s.title?.trim() || !s.text?.trim() || !s.visualIdea?.trim())
          add("WRONG_FORMAT", "NEEDS_REVIEW", `Diapositiva ${i + 1} incompleta (título/texto/visual).`)
        const words = (s.text || "").trim().split(/\s+/).filter(Boolean).length
        if (words > R.CAROUSEL_MAX_WORDS_PER_SLIDE)
          add("WRONG_FORMAT", "NEEDS_REVIEW", `Diapositiva ${i + 1} satura el texto (${words} > ${R.CAROUSEL_MAX_WORDS_PER_SLIDE} palabras).`)
      })
      break
    }
    case "STATIC_POST": {
      if (!draft.text || draft.text.length < R.STATIC_MIN_CHARS)
        add("WRONG_FORMAT", "NEEDS_REVIEW", `STATIC_POST con texto insuficiente (<${R.STATIC_MIN_CHARS} caracteres).`)
      if (!draft.hook?.trim()) add("WRONG_FORMAT", "NEEDS_REVIEW", "STATIC_POST sin hook.")
      break
    }
    case "PIN": {
      if (!draft.title?.trim()) add("WRONG_FORMAT", "NEEDS_REVIEW", "PIN sin título.")
      else if (draft.title.length > R.PIN_TITLE_MAX_CHARS)
        add("WRONG_FORMAT", "NEEDS_REVIEW", `PIN título demasiado largo (${draft.title.length} > ${R.PIN_TITLE_MAX_CHARS}).`)
      if (!draft.description?.trim() || !draft.text?.trim())
        add("WRONG_FORMAT", "NEEDS_REVIEW", "PIN sin descripción o texto.")
      if ((draft.keywords || []).length < R.PIN_MIN_KEYWORDS)
        add("WRONG_FORMAT", "NEEDS_REVIEW", `PIN con menos de ${R.PIN_MIN_KEYWORDS} keywords.`)
      break
    }
    case "ARTICLE":
    case "GUIDE": {
      if (!draft.title?.trim()) add("WRONG_FORMAT", "NEEDS_REVIEW", `${format} sin título.`)
      if (!draft.metaDescription?.trim() || (draft.metaDescription || "").length > 160)
        add("WRONG_FORMAT", "NEEDS_REVIEW", `${format}: metaDescription ausente o >160 caracteres.`)
      if ((draft.headings || []).length < 2) add("WRONG_FORMAT", "NEEDS_REVIEW", `${format} con menos de2 encabezados.`)
      const sections = draft.sections || []
      if (sections.length < 2) add("WRONG_FORMAT", "NEEDS_REVIEW", `${format} con menos de2 secciones.`)
      const totalChars = sections.reduce((n, s) => n + s.paragraphs.join(" ").length, 0)
      const min = format === "ARTICLE" ? R.ARTICLE_MIN_CHARS : R.GUIDE_MIN_CHARS
      if (totalChars < min)
        add("SUPERFICIAL_CONTENT", "NEEDS_REVIEW", `${format} superficial: ${totalChars} caracteres de cuerpo (<${min} mínimos del brief anti-superficie).`)
      if ((draft.faq || []).length < 3) add("WRONG_FORMAT", "NEEDS_REVIEW", `${format} con menos de3 FAQs.`)
      break
    }
  }
}
