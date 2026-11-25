/**
 * M3.5.11 — Fase B: contrato estructural EXPLÍCITO de claimLinks.
 *
 * Enforcement LOCAL estricto sobre la respuesta del modelo:
 *  - El proveedor se invoca con `response_format: {type:"json_object"}` que
 *    SOLO garantiza JSON válido, no estructura. La disponibilidad de
 *    enforcement nativo (json_schema) NO es verificable sin una llamada real
 *    (prohibida en esta fase) → NO se simula ni se cambia el request.
 *  - Validación local con Zod (dependencia YA instalada, sin dependencias nuevas).
 *
 * Reglas (sin defaults, sin relleno, fail-closed):
 *  - claim: string NO vacío (la afirmación exacta; nunca se inventa ni se
 *    rellena con el texto del slide).
 *  - evidenceIds: array NO vacío de ids string no vacíos (un evidenceId
 *    válido NO demuestra el claim: la auditoría sigue evaluándolo).
 *  - claimType: enum existente; slideNumber: entero positivo; scope: string
 *    no vacío; sourceUrl: URL http(s).
 *  - Campos inesperados → issue (el modelo no puede enriquecer el contrato).
 *  - slideNumber debe corresponder a un slide existente (si se proveen slides).
 *
 * LÍMITA declarada: validación ESTRUCTURAL de forma — no verifica la verdad
 * científica ni la relación semántica claim↔evidencia (eso es auditoría +
 * revisión humana).
 */

import { z } from "zod"

export const CLAIM_LINK_CONTRACT_FIELDS = [
  "claim",
  "evidenceIds",
  "claimType",
  "slideNumber",
  "scope",
  "sourceUrl",
  "validationStatus",
] as const

export const CLAIM_LINK_CONTRACT_TYPES = ["SCIENTIFIC", "GENERAL_ADVICE", "EDITORIAL", "PROMOTIONAL", "CTA"] as const

const claimLinkSchema = z.object({
  claim: z.string().trim().min(1),
  /** Opcional en el schema: exigido NO vacío solo para SCIENTIFIC (Stage F:
   *  forzar ids en CTA/editorial obligaría a inventarlos — peor integridad). */
  evidenceIds: z.array(z.string().min(1)).optional(),
  claimType: z.enum(["SCIENTIFIC", "GENERAL_ADVICE", "EDITORIAL", "PROMOTIONAL", "CTA"]),
  slideNumber: z.number().int().positive(),
  scope: z.string().trim().min(1),
  sourceUrl: z.string().regex(/^https?:\/\/\S+$/),
  validationStatus: z.enum(["PENDING", "VERIFIED", "NEEDS_REVIEW"]).optional(),
})

export interface ContractIssue {
  code: "SCHEMA_INVALID_CLAIM_LINKS" | "SCHEMA_INVALID_CLAIM_LINK"
  severity: "BLOCKED"
  /** Índice del claimLink cuando aplica. */
  index?: number
  /** Campo defectuoso ("claimLinks" para el contenedor, "additionalFields"…). */
  field: string
  reason: string
  detail: string
}

export interface ContractResult {
  ok: boolean
  issues: ContractIssue[]
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

/**
 * Contrato estricto de la respuesta del modelo. Nunca lanza: devuelve issues
 * estructurados. Ausencia total de `claimLinks` también falla (el contrato
 * del modelo siempre los exige).
 */
export function checkClaimLinkContract(draft: unknown): ContractResult {
  const issues: ContractIssue[] = []
  const raw = isRecord(draft) ? (draft as Record<string, unknown>).claimLinks : undefined

  if (raw === undefined || raw === null) {
    issues.push({
      code: "SCHEMA_INVALID_CLAIM_LINKS",
      severity: "BLOCKED",
      field: "claimLinks",
      reason: "claimLinks ausente en la respuesta del modelo",
      detail: "SCHEMA: la respuesta no incluye claimLinks (obligatorio en el contrato del modelo).",
    })
    return { ok: false, issues }
  }
  if (!Array.isArray(raw)) {
    issues.push({
      code: "SCHEMA_INVALID_CLAIM_LINKS",
      severity: "BLOCKED",
      field: "claimLinks",
      reason: `claimLinks de tipo incorrecto (${typeof raw})`,
      detail: `SCHEMA: claimLinks debe ser un array (recibido ${typeof raw}).`,
    })
    return { ok: false, issues }
  }

  const allowed = new Set<string>(CLAIM_LINK_CONTRACT_FIELDS)
  // slides disponibles para verificar consistencia de slideNumber
  const slides = isRecord(draft) ? (draft as Record<string, unknown>).slides : undefined
  const slideNumbers = new Set<number>()
  if (Array.isArray(slides)) {
    for (const s of slides) {
      if (isRecord(s) && typeof s.number === "number" && Number.isInteger(s.number)) slideNumbers.add(s.number)
    }
  }

  raw.forEach((element, index) => {
    if (!isRecord(element)) {
      issues.push({
        code: "SCHEMA_INVALID_CLAIM_LINK",
        severity: "BLOCKED",
        index,
        field: "claimLinks[]",
        reason: `elemento no es un objeto (tipo ${element === null ? "null" : Array.isArray(element) ? "array" : typeof element})`,
        detail: `SCHEMA: claimLink #${index} no es un objeto.`,
      })
      return
    }
    // campos inesperados: el modelo no puede ampliar el contrato
    const extra = Object.keys(element).filter((k) => !allowed.has(k))
    if (extra.length > 0) {
      issues.push({
        code: "SCHEMA_INVALID_CLAIM_LINK",
        severity: "BLOCKED",
        index,
        field: "additionalFields",
        reason: `campos inesperados: ${extra.join(", ")}`,
        detail: `SCHEMA: claimLink #${index} contiene campos fuera del contrato (${extra.join(", ")}).`,
      })
    }
    const parsed = claimLinkSchema.safeParse(element)
    if (!parsed.success) {
      for (const err of parsed.error.issues) {
        const field = err.path.length > 0 ? String(err.path[0]) : "claimLinks[]"
        issues.push({
          code: "SCHEMA_INVALID_CLAIM_LINK",
          severity: "BLOCKED",
          index,
          field,
          reason: `${field}: ${err.message}`,
          detail: `SCHEMA: claimLink #${index} campo "${field}" inválido — ${err.message}.`,
        })
      }
      return
    }
    // claims SCIENTIFIC exigen evidenceIds NO vacíos (trazabilidad real)
    if (parsed.data.claimType === "SCIENTIFIC" && (parsed.data.evidenceIds?.length ?? 0) === 0) {
      issues.push({
        code: "SCHEMA_INVALID_CLAIM_LINK",
        severity: "BLOCKED",
        index,
        field: "evidenceIds",
        reason: "claim SCIENTIFIC sin evidenceIds (o con array vacío): sin trazabilidad claim↔evidencia",
        detail: `SCHEMA: claimLink #${index} (SCIENTIFIC) exige evidenceIds no vacíos.`,
      })
      return
    }
    // consistencia slideNumber ↔ slides (cuando hay slides que verificar)
    if (slideNumbers.size > 0 && !slideNumbers.has(parsed.data.slideNumber)) {
      issues.push({
        code: "SCHEMA_INVALID_CLAIM_LINK",
        severity: "BLOCKED",
        index,
        field: "slideNumber",
        reason: `slideNumber ${parsed.data.slideNumber} no corresponde a ningún slide existente`,
        detail: `SCHEMA: claimLink #${index} apunta al slide ${parsed.data.slideNumber} que no existe en el carrusel.`,
      })
    }
  })

  return { ok: issues.length === 0, issues }
}

/** Versión que lanza con los issues embebidos (para etapas de pipeline). */
export function assertClaimLinkContract(draft: unknown): void {
  const result = checkClaimLinkContract(draft)
  if (!result.ok) {
    throw new Error(`Contrato claimLinks violado: ${JSON.stringify(result.issues)}`)
  }
}
