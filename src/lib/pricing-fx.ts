import { getPlan, getPack } from "@/lib/pricing"

/**
 * Precios por método de pago.
 *
 * - **USD** para QvaPay (y PayPal): el precio de catálogo (`priceUSD`).
 * - **EUR** para TropiPay (tarjeta): precio fijo por plan cuando existe (que es
 *   lo que el usuario ve y lo que se cobra) o, si no, la conversión del precio
 *   USD con una tasa configurable (`TROPIPAY_EUR_RATE`).
 *
 * El importe de TropiPay viaja en céntimos, así que se redondea a 2 decimales
 * (a céntimos) para que lo que se muestra sea exactamente lo que se cobra.
 */
export type PaymentMethod = "usd" | "eur"

/** Tasa por defecto USD→EUR si no se configura `TROPIPAY_EUR_RATE`. */
export const DEFAULT_EUR_RATE = 0.92

/**
 * Precio fijo en EUR por plan (el que se muestra y se cobra con tarjeta).
 * Los que no están aquí se calculan con la tasa.
 */
export const EUR_FIXED_PRICES: Record<string, number> = {
  PREMIUM: 7.5,
  PRO: 9.5,
  PRO_PLUS: 14.5,
  ESTHETICIAN: 45,
  PREMIUM_ANNUAL: 75,
  PRO_ANNUAL: 92,
  PRO_PLUS_ANNUAL: 185,
  ESTHETICIAN_ANNUAL: 455
}

export function getEurRate(): number {
  const raw = Number(process.env.TROPIPAY_EUR_RATE)
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_EUR_RATE
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/** Precio en céntimos (EUR) para un identificador de plan o pack. */
export function eurCentsFor(id: string): number | null {
  const fixed = EUR_FIXED_PRICES[id]
  if (typeof fixed === "number") return Math.round(fixed * 100)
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
    return { amount, currency: "EUR", cents, label: `${formatEur(amount)} EUR` }
  }
  return { amount: usd, currency: "USD", label: `$${usd.toFixed(2)} USD` }
}

export function formatEur(amount: number): string {
  return amount.toFixed(2).replace(".", ",")
}
