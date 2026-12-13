import { describe, it, expect } from "vitest"
import {
  EXPIRY_WARNING_DAYS,
  expiryMessage,
  expiryTitle,
  formatExpiryDate,
  isExpiringSoon,
  msUntil
} from "@/lib/subscription-expiry"

/**
 * M3.5.23 · Reglas puras del aviso de vencimiento.
 * El cron y el banner comparten estas funciones: si divergen, el usuario ve
 * un aviso en el banner que el cron nunca creó (o al revés).
 */
const NOW = new Date("2026-12-13T12:00:00.000Z")
const DAY = 24 * 60 * 60 * 1000

describe("subscription-expiry · ventana de aviso", () => {
  it("avisa 3 días antes por defecto", () => {
    expect(EXPIRY_WARNING_DAYS).toBe(3)
  })

  it("msUntil devuelve la diferencia en ms (negativo si ya pasó)", () => {
    expect(msUntil(new Date(NOW.getTime() + DAY), NOW)).toBe(DAY)
    expect(msUntil(new Date(NOW.getTime() - DAY), NOW)).toBe(-DAY)
  })

  it("detecta una suscripción que expira dentro de la ventana", () => {
    expect(isExpiringSoon(new Date(NOW.getTime() + 1000), NOW)).toBe(true)
    expect(isExpiringSoon(new Date(NOW.getTime() + 2 * DAY), NOW)).toBe(true)
    expect(isExpiringSoon(new Date(NOW.getTime() + 3 * DAY), NOW)).toBe(true)
  })

  it("no avisa fuera de la ventana", () => {
    expect(isExpiringSoon(new Date(NOW.getTime() + 3 * DAY + 1000), NOW)).toBe(false)
    expect(isExpiringSoon(new Date(NOW.getTime() + 30 * DAY), NOW)).toBe(false)
  })

  it("no avisa de algo ya caducado ni de fechas ausentes", () => {
    expect(isExpiringSoon(new Date(NOW.getTime() - 1000), NOW)).toBe(false)
    expect(isExpiringSoon(null, NOW)).toBe(false)
    expect(isExpiringSoon(undefined, NOW)).toBe(false)
  })

  it("respeta una ventana personalizada", () => {
    const in7 = new Date(NOW.getTime() + 7 * DAY)
    expect(isExpiringSoon(in7, NOW, 3)).toBe(false)
    expect(isExpiringSoon(in7, NOW, 7)).toBe(true)
  })
})

describe("subscription-expiry · textos del aviso", () => {
  const end = new Date("2026-12-16T12:00:00.000Z")

  it("formatea la fecha dd/mm/aaaa", () => {
    expect(formatExpiryDate(end)).toBe("16/12/2026")
  })

  it("el título incluye plan y fecha (clave de deduplicación)", () => {
    expect(expiryTitle("PRO", end)).toBe("Tu plan PRO vence el 16/12/2026")
  })

  it("el título es estable para el mismo período y cambia para otro", () => {
    expect(expiryTitle("PRO", end)).toBe(expiryTitle("PRO", end))
    expect(expiryTitle("PRO", end)).not.toBe(expiryTitle("PRO", new Date("2027-01-16T12:00:00.000Z")))
  })

  it("el mensaje no promete renovación automática (coherente con /terms)", () => {
    const msg = expiryMessage("PRO", end)
    expect(msg).toContain("PRO")
    expect(msg).toContain("16/12/2026")
    expect(msg).toContain("No hay renovación automática")
    expect(msg.toLowerCase()).not.toContain("se renueva automáticamente")
  })
})
