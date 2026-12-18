import { describe, it, expect, afterEach } from "vitest"
import { DEFAULT_EUR_RATE, eurCentsFor, formatEur, getEurRate, priceForMethod } from "@/lib/pricing-fx"
import { getPlan } from "@/lib/pricing"

/**
 * Precios en euros de TropiPay.
 *
 * Regla de negocio: el precio en EUR es el precio de catálogo en USD
 * convertido con la tasa `TROPIPAY_EUR_RATE` (0,92 por defecto) y redondeado
 * a céntimos. Lo que se muestra en `/pricing` tiene que ser EXACTAMENTE lo
 * que se cobra (el importe viaja en céntimos).
 */
const ORIGINAL_ENV = { ...process.env }

describe("pricing-fx — precios en euros", () => {
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV }
  })

  it("usa la tasa por defecto cuando no hay TROPIPAY_EUR_RATE", () => {
    delete process.env.TROPIPAY_EUR_RATE
    expect(getEurRate()).toBe(DEFAULT_EUR_RATE)
  })

  it("usa la tasa configurada", () => {
    process.env.TROPIPAY_EUR_RATE = "0.85"
    expect(getEurRate()).toBe(0.85)
  })

  it("ignora una tasa inválida", () => {
    process.env.TROPIPAY_EUR_RATE = "no-es-un-numero"
    expect(getEurRate()).toBe(DEFAULT_EUR_RATE)
  })

  it("deriva el precio en euros del precio en USD con la tasa", () => {
    delete process.env.TROPIPAY_EUR_RATE
    const usd = getPlan("PREMIUM")?.priceUSD ?? 0
    const expected = Math.round((Math.round(usd * DEFAULT_EUR_RATE * 100) / 100) * 100)
    expect(eurCentsFor("PREMIUM")).toBe(expected)
  })

  it("muestra el precio en euros en formato español", () => {
    const price = priceForMethod("PREMIUM", "eur")
    expect(price).not.toBeNull()
    expect(price?.label).toBe("7,35 €")
    expect(price?.currency).toBe("EUR")
  })

  it("lo que se muestra es exactamente lo que se cobra", () => {
    for (const id of ["PREMIUM", "PRO", "PRO_PLUS", "ESTHETICIAN", "PREMIUM_ANNUAL"]) {
      const price = priceForMethod(id, "eur")
      expect(price).not.toBeNull()
      // el label es el importe con coma decimal → al pasarlo a número deben
      // coincidir los céntimos que se envían a TropiPay
      const shown = Number(price!.label.replace(" €", "").replace(",", "."))
      expect(shown).toBeCloseTo(price!.amount!, 2)
      expect(Math.round(shown * 100)).toBe(price!.cents)
      expect(price!.cents).toBe(eurCentsFor(id))
    }
  })

  it("cambia el precio en euros cuando cambia la tasa", () => {
    delete process.env.TROPIPAY_EUR_RATE
    const before = priceForMethod("PREMIUM", "eur")
    process.env.TROPIPAY_EUR_RATE = "0.5"
    const after = priceForMethod("PREMIUM", "eur")
    expect(after!.cents).toBeLessThan(before!.cents!)
    expect(after!.label).toBe("4,00 €")
  })

  it("formatea los euros con coma decimal", () => {
    expect(formatEur(7.35)).toBe("7,35")
    expect(formatEur(45)).toBe("45,00")
  })

  it("no devuelve precio en euros para el plan gratuito", () => {
    expect(priceForMethod("FREE", "eur")).toBeNull()
  })

  it("devuelve el precio en USD para el método usd", () => {
    const price = priceForMethod("PREMIUM", "usd")
    expect(price?.currency).toBe("USD")
    expect(price?.label).toBe("$7.99 USD")
  })
})
