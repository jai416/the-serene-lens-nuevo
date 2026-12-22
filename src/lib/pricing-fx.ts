import { getPlan, getPack } from "@/lib/pricing"

/**
 * Precios por método de pago.
 *
 * - **USD** para QvaPay (y PayPal): el precio de catálogo (`priceUSD`).
 * - **EUR** para TropiPay (tarjeta): el precio de catálogo en USD convertido a
 *   EUR con la tasa `TROPIPAY_EUR_RATE` (def. `0,92` ⇒ 1 USD ≈ 0,92 EUR).
 *
 * El importe de TropiPay viaja en céntimos, así que el precio EUR se redondea
 * a 2 decimales (a céntimos) para que **lo que se muestra sea exactamente lo
 * que se cobra**.
 *
 * Para cambiar el precio en euros basta con ajustar `TROPIPAY_EUR_RATE`
 * (no hay una tabla de precios fija que pueda desincronizarse de la tasa).
 */
export type PaymentMethod = "usd" | "eur"

/** Tasa por defecto USD→EUR si no se configura `TROPIPAY_EUR_RATE`. */
export const DEFAULT_EUR_RATE = 0.92

export function getEurRate(): number {
  const raw = Number(process.env.TROPIPAY_EUR_RATE)
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_EUR_RATE
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/** Precio en céntimos (EUR) para un identificador de plan o pack. */
export function eurCentsFor(id: string): number | null {
  const plan = getPlan(id)
  const pack = getPack(id)
  const usd = plan?.priceUSD ?? pack?.priceUSD
  if (typeof usd !== "number" || usd <= 0) return null
  return Math.round(round2(usd * getEurRate()) * 100)
}

export interface MethodPrice {
  amount: number
  currency: "USD" | "EUR"
  /** Importe en céntimos (sólo para EUR/TropiPay). */
  cents?: number
  label: string
}

/** Precio de un plan o pack según el método de pago elegido. */
export function priceForMethod(id: string, method: PaymentMethod): MethodPrice | null {
  const plan = getPlan(id)
  const pack = getPack(id)
  const usd = plan?.priceUSD ?? pack?.priceUSD
  if (typeof usd !== "number" || usd <= 0) return null

  if (method === "eur") {
    const cents = eurCentsFor(id)
    if (cents === null) return null
    const amount = cents / 100
    return { amount, currency: "EUR", cents, label: `${formatEur(amount)} €` }
  }
  return { amount: usd, currency: "USD", label: `$${usd.toFixed(2)} USD` }
}

/** Formato español: 7,35 → "7,35" (se usa con el símbolo € detrás). */
export function formatEur(amount: number): string {
  return amount.toFixed(2).replace(".", ",")
}
