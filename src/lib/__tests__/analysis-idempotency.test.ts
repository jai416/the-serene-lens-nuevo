import { describe, it, expect } from "vitest"
import { payloadSignature, nextIdemKey, restartIdemKey, type PayloadSignatureInput } from "@/lib/analysis-idempotency"

/**
 * M3.5.21-FIX F8 — Política de Idempotency-Key (módulo puro del frontend).
 * Sin infraestructura de tests React en el proyecto: se testea la lógica
 * pura que page.tsx consume (el QA del componente queda para revisión manual).
 */

const photo = { name: "front.jpg", size: 20480, lastModified: 1763800000000 }
const photo2 = { name: "side.jpg", size: 19800, lastModified: 1763800001000 }

let n = 0
const makeKey = () => `clave-${++n}-${Math.random().toString(36).slice(2, 10)}`

const base: PayloadSignatureInput = {
  photoSlots: [photo],
  age: "28",
  gender: "F",
  climate: "húmedo",
  concerns: "acne",
  routine: "completa",
}

describe("F8 — clave idempotente estable por payload", () => {
  it("14 — reintento con el MISMO payload → MISMA clave (reintento = misma operación)", () => {
    const sig = payloadSignature(base)
    const key1 = nextIdemKey(null, null, sig, makeKey)
    expect(nextIdemKey(key1, sig, sig, makeKey)).toBe(key1)
    expect(nextIdemKey(key1, sig, sig, makeKey)).toBe(key1) // estable: no decae entre reintentos
    // un error de red NO renueva la clave (así lo hace page.tsx)
    const keySame = nextIdemKey(key1, sig, payloadSignature(base), makeKey)
    expect(keySame).toBe(key1)
  })

  it("15 — cambio de CONTEXTO sin cambiar fotos → clave nueva (nunca reusa el job anterior)", () => {
    const sig1 = payloadSignature(base)
    const sig2 = payloadSignature({ ...base, concerns: "arrugas en ojos" }) // solo cambió concerns
    const key1 = "clave-estable-111111111111"
    const key2 = nextIdemKey(key1, sig1, sig2, makeKey)
    expect(key2).not.toBe(key1)
    // y la clave nueva se estabiliza para los reintentos de ESTE payload
    expect(nextIdemKey(key2, sig2, sig2, makeKey)).toBe(key2)
  })

  it("cualquier campo relevante cambia la firma (age/gender/climate/routine/clientId)", () => {
    const sig = payloadSignature(base)
    for (const patch of [
      { age: "40" }, { gender: "M" }, { climate: "seco" }, { routine: "minima" }, { clientId: "c1" },
    ] as Partial<PayloadSignatureInput>[]) {
      expect(payloadSignature({ ...base, ...patch })).not.toBe(sig)
    }
  })

  it("cambio de FOTOS → clave nueva (misma operación jamás con otras fotos)", () => {
    const sig1 = payloadSignature(base)
    const sig2 = payloadSignature({ ...base, photoSlots: [photo, photo2] })
    expect(nextIdemKey("clave-estable-222222222222", sig1, sig2, makeKey)).not.toBe("clave-estable-222222222222")
    // reordenar las fotos también cambia la firma (orden estable)
    expect(payloadSignature({ ...base, photoSlots: [photo2, photo] })).not.toBe(payloadSignature({ ...base, photoSlots: [photo, photo2] }))
  })

  it("espacios accidentales NO cambian la firma (misma clave si el payload es equivalente)", () => {
    const a = payloadSignature({ ...base, concerns: "  acne   severo " })
    const b = payloadSignature({ ...base, concerns: "acne severo" })
    expect(a).toBe(b)
  })

  it("sin clave previa o sin firma previa → clave nueva", () => {
    const sig = payloadSignature(base)
    expect(nextIdemKey(null, "firma-vieja", sig, makeKey)).not.toBe("")
    const k = nextIdemKey(null, null, sig, makeKey)
    expect(nextIdemKey(k, null, sig, makeKey)).not.toBe(k) // firma previa desconocida → no reusa
  })

  it("restartIdemKey SIEMPRE renueva (fallo terminal = nuevo intento)", () => {
    const a = restartIdemKey(makeKey)
    const b = restartIdemKey(makeKey)
    expect(a).not.toBe(b)
  })

  it("ranuras vacías representadas: quitar una foto cambia la firma", () => {
    const conAmbas = payloadSignature({ ...base, photoSlots: [photo, photo2] })
    const sinUna = payloadSignature({ ...base, photoSlots: [photo, null] })
    expect(conAmbas).not.toBe(sinUna)
  })
})
