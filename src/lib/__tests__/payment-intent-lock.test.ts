import { describe, it, expect, vi } from "vitest"
import { runExclusive } from "@/lib/payment-intent-lock"

/**
 * Regresión del lock de intenciones de pago (auditoría FASE C).
 *
 * El lock existe para que dos compras simultáneas del mismo usuario+plan
 * compartan UNA sola ejecución (una sola factura). La prueba de la ruta
 * `create-qvapay` cubre el caso de concurrencia, pero NO cubría la fuga de
 * lock: si la promesa se quedara cacheada, ese usuario no podría volver a
 * comprar nunca más (el lock devolvería el resultado viejo). Estos tests
 * fijan ese contrato.
 */
describe("runExclusive", () => {
  it("dos llamadas concurrentes con la misma clave → ejecuta la función UNA vez", async () => {
    const fn = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 10))
      return "ok"
    })

    const [a, b] = await Promise.all([
      runExclusive("user1:plan:PREMIUM", fn),
      runExclusive("user1:plan:PREMIUM", fn),
    ])

    expect(fn).toHaveBeenCalledTimes(1)
    expect(a).toBe("ok")
    expect(b).toBe("ok")
  })

  it("llamadas secuenciales → ejecuta la función de nuevo (el lock se libera)", async () => {
    const fn = vi.fn(async () => "ok")

    const first = await runExclusive("user2:plan:PRO", fn)
    const second = await runExclusive("user2:plan:PRO", fn)

    expect(fn).toHaveBeenCalledTimes(2)
    expect(first).toBe("ok")
    expect(second).toBe("ok")
  })

  it("si la función falla → propaga el error y libera el lock", async () => {
    const boom = vi.fn(async () => {
      throw new Error("PayPal caído")
    })

    const results = await Promise.allSettled([
      runExclusive("user3:plan:PRO", boom),
      runExclusive("user3:plan:PRO", boom),
    ])

    expect(boom).toHaveBeenCalledTimes(1)
    expect(results.every((r) => r.status === "rejected")).toBe(true)
    expect((results[0] as PromiseRejectedResult).reason).toBeInstanceOf(Error)

    // El lock no quedó envenenado: la siguiente compra vuelve a intentarlo.
    const ok = vi.fn(async () => "ok")
    await expect(runExclusive("user3:plan:PRO", ok)).resolves.toBe("ok")
    expect(ok).toHaveBeenCalledTimes(1)
  })

  it("claves distintas → no se bloquean entre sí", async () => {
    const fn = vi.fn(async (key: string) => key)

    const [a, b] = await Promise.all([
      runExclusive("userA:plan:PREMIUM", () => fn("A")),
      runExclusive("userB:plan:PRO", () => fn("B")),
    ])

    expect(fn).toHaveBeenCalledTimes(2)
    expect(a).toBe("A")
    expect(b).toBe("B")
  })

  it("el resultado se comparte por referencia (mismo dato para todos los llamadores)", async () => {
    const payload = { paymentId: "pay_1", url: "https://qvapay.test/pay/1" }
    const fn = vi.fn(async () => payload)

    const [a, b] = await Promise.all([
      runExclusive("user4:plan:PRO", fn),
      runExclusive("user4:plan:PRO", fn),
    ])

    expect(a).toBe(payload)
    expect(b).toBe(payload)
  })
})
