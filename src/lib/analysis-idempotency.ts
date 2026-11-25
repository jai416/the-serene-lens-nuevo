/**
 * M3.5.21 F8 — Política de Idempotency-Key del cliente de análisis.
 * Módulo SIN React (puro) para que la política sea testeable en aislamiento
 * (no existe infraestructura de tests de componentes en el proyecto).
 *
 * Reglas:
 *  - MISMA firma de payload (fotos + datos de contexto) → MISMA clave:
 *    un reintento del mismo envío es la MISMA operación (el servidor
 *    devuelve el mismo job; sin doble IA ni doble cargo).
 *  - Firma DISTINTA (cualquier campo materialmente relevante cambió:
 *    fotos, edad, género, clima, preocupaciones, rutina, clienta) → clave
 *    NUEVA: es otra operación lógica y jamás debe reusar el job anterior.
 *  - Reinicio intencional tras un fallo terminal → clave nueva (la llama
 *    el caller con `restartIdemKey`).
 *
 * Identidad de fotos: nombre + tamaño + lastModified por ranura en ORDEN —
 * suficiente para detectar un cambio de archivo sin leer bytes en el hilo
 * principal (el hash real lo calcula el servidor).
 */
export interface PayloadSignatureInput {
  /** Fotos en orden estable (null = ranura vacía). */
  photoSlots: Array<{ name: string; size: number; lastModified: number } | null>
  age?: string | null
  gender?: string | null
  climate?: string | null
  concerns?: string | null
  routine?: string | null
  clientId?: string | null
}

function norm(v: string | null | undefined): string {
  if (v === null || v === undefined) return ""
  return v.trim().replace(/\s+/g, " ")
}

/** Firma canónica del payload (mismo input → misma firma). */
export function payloadSignature(input: PayloadSignatureInput): string {
  const photos = input.photoSlots.map((p) => (p ? `${p.name}:${p.size}:${p.lastModified}` : "-")).join("|")
  return JSON.stringify([
    photos,
    norm(input.age),
    norm(input.gender),
    norm(input.climate),
    norm(input.concerns),
    norm(input.routine),
    norm(input.clientId),
  ])
}

/**
 * Clave para el PRÓXIMO envío: estable si la firma no cambió; nueva si la
 * payload cambió o no hay clave previa.
 */
export function nextIdemKey(
  prevKey: string | null,
  prevSignature: string | null,
  newSignature: string,
  makeKey: () => string
): string {
  if (prevKey && prevSignature !== null && prevSignature === newSignature) return prevKey
  return makeKey()
}

/** Reinicio intencional tras fallo terminal: clave SIEMPRE nueva. */
export function restartIdemKey(makeKey: () => string): string {
  return makeKey()
}
