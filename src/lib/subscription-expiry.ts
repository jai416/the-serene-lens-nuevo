/**
 * M3.5.23 · Aviso de vencimiento de suscripción (3 días antes).
 *
 * Lógica PURA (sin I/O) para que sea testeable sin base de datos ni reloj
 * real: el cron y el banner del dashboard comparten estas reglas para que
 * nunca se contradigan (el cron avisa, el banner muestra el mismo aviso).
 *
 * IMPORTANTE — coherencia con /terms: NO hay renovación automática. El aviso
 * nunca debe prometer un cobro recurrente, solo informar de que el acceso
 * termina y de que hay que volver a comprar el plan.
 */

/** Días de antelación del aviso de vencimiento. */
export const EXPIRY_WARNING_DAYS = 3

const DAY_MS = 24 * 60 * 60 * 1000

/** Milisegundos que faltan para la fecha indicada (negativo si ya pasó). */
export function msUntil(date: Date, now: Date = new Date()): number {
  return date.getTime() - now.getTime()
}

/**
 * ¿La suscripción está por vencer dentro de la ventana de aviso?
 *
 * - `false` si la fecha ya pasó (o no existe): no se avisa de algo caducado.
 * - `true` solo si faltan entre 0 y `daysBefore` días (ambos inclusive).
 */
export function isExpiringSoon(
  currentPeriodEnd: Date | null | undefined,
  now: Date = new Date(),
  daysBefore: number = EXPIRY_WARNING_DAYS
): boolean {
  if (!currentPeriodEnd) return false
  const remaining = msUntil(currentPeriodEnd, now)
  if (remaining < 0) return false
  return remaining <= daysBefore * DAY_MS
}

/** Fecha en formato dd/mm/aaaa (es) — estable y legible en el aviso. */
export function formatExpiryDate(date: Date): string {
  const d = date.getDate().toString().padStart(2, "0")
  const m = (date.getMonth() + 1).toString().padStart(2, "0")
  const y = date.getFullYear()
  return `${d}/${m}/${y}`
}

/**
 * Título del aviso. Incluye plan y fecha ⇒ es estable entre ejecuciones del
 * cron para el mismo período (clave de deduplicación) y cambia en cada
 * período nuevo (así el usuario recibe un aviso por ciclo de pago).
 */
export function expiryTitle(plan: string, currentPeriodEnd: Date): string {
  return `Tu plan ${plan} vence el ${formatExpiryDate(currentPeriodEnd)}`
}

/** Cuerpo del aviso: honesto — no hay renovación automática. */
export function expiryMessage(plan: string, currentPeriodEnd: Date): string {
  return (
    `Tu plan ${plan} termina el ${formatExpiryDate(currentPeriodEnd)}. ` +
    `No hay renovación automática ni cargos recurrentes: vuelve a comprarlo ` +
    `para mantener el acceso.`
  )
}
