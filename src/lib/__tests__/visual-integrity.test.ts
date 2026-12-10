/**
 * M3.5.34 — Editorial Integrity Reality Check (pruebas).
 *
 * Tres niveles diferenciados: DECLARADO (metadata) vs PRESENTE (contenido)
 * vs DESARROLLADO INDIVIDUALMENTE (diapositiva propia con el ordinal en el
 * título). Escenarios exigidos por la fase:
 *
 *  A. Prometen5 errores y solo3 se desarrollan individualmente (2 ausentes).
 *  B. Los otros2 aparecen únicamente en un resumen → NO es cumplimiento.
 *  C. Los5 con desarrollo individual → COMPLETE.
 *  D. Una lista declarada por sí sola NUNCA basta (req4).
 *  E. Estado NEEDS_REVIEW, nunca una validación inventada (req5).
 *  F. Compatibilidad M3.5.33: API, casos previos y CTA sin cambios (req6).
 *
 * Determinista, sin red, sin proveedores (req7).
 */

import { describe, it, expect } from "vitest"
import { checkElementPromise, isCtaRedundant } from "../visual"
import type { EditorialCarouselDraft, ElementPromiseResult } from "../visual"

//── Fixtures ────────────────────────────────────────────────────────────────

function slide(n: number, title: string, text = "Texto de desarrollo de la diapositiva."): EditorialCarouselDraft["slides"][number] {
  return { number: n, title, text, objective: "", visualIdea: "" }
}

function draft(slides: EditorialCarouselDraft["slides"]): EditorialCarouselDraft {
  return { format: "CAROUSEL", slides, claimLinks: [] }
}

/** Título-de-promesa + n diapositivas individuales "Error X: …". */
function promiseWithErrorSlides(count: number, individualCount: number): EditorialCarouselDraft {
  const words = ["uno", "dos", "tres", "cuatro", "cinco"]
  const slides = [slide(1, `${count} errores al usar protector solar`)]
  for (let i = 0; i < individualCount; i++) {
    slides.push(slide(i + 2, `Error ${words[i]}: desarrollado en su propia diapositiva`))
  }
  return draft(slides)
}

//── A) Cinco prometidos, solo tres desarrollados (dos ausentes) ─────────────

describe("M3.5.34 · A:5 prometidos,3 individuales,2 AUSENTES → NEEDS_REVIEW", () => {
  const r: ElementPromiseResult = checkElementPromise(promiseWithErrorSlides(5, 3))

  it("promete5 y declara niveles sin inventar cumplimiento", () => {
    expect(r.promised).toBe(5)
    expect(r.noun).toBe("errores")
    expect(r.status).toBe("NEEDS_REVIEW")
    expect(r.ok).toBe(false)
  })

  it("solo3 desarrollados individualmente;4,5 ausentes (ni siquiera en resumen)", () => {
    expect(r.developed).toEqual([1, 2, 3])
    expect(r.summaryOnly).toEqual([])
    expect(r.missing).toEqual([4, 5])
  })

  it("invariante: developed ∪ summaryOnly ∪ missing = [1..promised]", () => {
    const all = [...new Set([...r.developed, ...r.summaryOnly, ...r.missing])].sort((a, b) => a - b)
    expect(all).toEqual([1, 2, 3, 4, 5])
    // partición sin solapes
    const overlaps = r.developed.filter((n) => r.summaryOnly.includes(n) || r.missing.includes(n))
    expect(overlaps).toEqual([])
  })
})

//── B) Los otros dos aparecen SOLO en un resumen ────────────────────────────

describe("M3.5.34 · B: los otros2 SOLO en un resumen → NO es cumplimiento", () => {
  const r: ElementPromiseResult = checkElementPromise(
    draft([
      slide(1, "5 errores al usar protector solar"),
      slide(2, "Error uno: desarrollado en su propia diapositiva"),
      slide(3, "Error dos: desarrollado en su propia diapositiva"),
      slide(4, "Error tres: desarrollado en su propia diapositiva"),
      // Resumen combinado: ambos ordinales en UN título (dos elementos)
      slide(5, "Errores cuatro y cinco + resumen", "Cubre las orejas y revisa la caducidad; ambos errores aquí."),
      // Variante: mención solo en texto de otro slide
      slide(6, "Para recordar", "No olvides los errores cuatro y cinco de tu rutina diaria."),
    ])
  )

  it("el resumen NO cuenta como desarrollo individual", () => {
    expect(r.developed).toEqual([1, 2, 3])
    expect(r.summaryOnly).toEqual([4, 5])
    expect(r.missing).toEqual([])
  })

  it("estado NEEDS_REVIEW (no inventa validación para el resumen)", () => {
    expect(r.status).toBe("NEEDS_REVIEW")
    expect(r.ok).toBe(false)
  })

  it("el elemento sí está PRESENTE en el contenido (diferenciado de ausente)", () => {
    expect(r.present).toEqual([1, 2, 3, 4, 5])
  })

  it("título con DOS ordinales nunca es individual (regla de un elemento)", () => {
    const onlyCombined = checkElementPromise(
      draft([
        slide(1, "3 consejos para tu piel"),
        slide(2, "Consejo uno y dos: juntos en un solo slide"),
      ])
    )
    expect(onlyCombined.developed).toEqual([])
    expect(onlyCombined.summaryOnly).toEqual([1, 2])
    expect(onlyCombined.status).toBe("NEEDS_REVIEW")
  })
})

//── C) Los cinco con desarrollo individual → COMPLETE ───────────────────────

describe("M3.5.34 · C: los5 con desarrollo individual → COMPLETE", () => {
  const r: ElementPromiseResult = checkElementPromise(promiseWithErrorSlides(5, 5))

  it("los5 individualmente desarrollados", () => {
    expect(r.developed).toEqual([1, 2, 3, 4, 5])
    expect(r.summaryOnly).toEqual([])
    expect(r.missing).toEqual([])
  })

  it("estado COMPLETE y ok:true", () => {
    expect(r.status).toBe("COMPLETE")
    expect(r.ok).toBe(true)
  })

  it("variante con ordinales en español (Primero/Segundo/…) también cierra", () => {
    const rr = checkElementPromise(
      draft([
        slide(1, "3 consejos para tu piel"),
        slide(2, "Primero: limpia el rostro"),
        slide(3, "Segundo: hidrata en piel húmeda"),
        slide(4, "Tercero: protege con SPF"),
      ])
    )
    expect(rr.status).toBe("COMPLETE")
    expect(rr.developed).toEqual([1, 2, 3])
  })
})

//── D) Una lista declarada por sí sola NUNCA basta (req4) ───────────────────

describe("M3.5.34 · D: lista declarada en metadata/texto NO es cumplimiento", () => {
  it("el título-de-promesa (declaración) no cuenta como desarrollo", () => {
    const r = checkElementPromise(
      draft([
        slide(1, "5 errores al usar protector solar", "En este carrusel repasamos los cinco."),
        slide(2, "Cierre", "Ninguna diapositiva desarrolla ningún error de forma individual."),
      ])
    )
    expect(r.developed).toEqual([])
    expect(r.missing).toEqual([1, 2, 3, 4, 5])
    expect(r.status).toBe("NEEDS_REVIEW")
    expect(r.ok).toBe(false)
  })

  it("una lista completa en el texto ('los errores son: uno, dos…') solo es PRESENCIA", () => {
    const r = checkElementPromise(
      draft([
        slide(1, "5 errores al usar protector solar"),
        slide(2, "Índice del carrusel", "Los errores son: uno, dos, tres, cuatro y cinco. Los vemos a continuación."),
        slide(3, "Desarrollo real", "Este slide solo desarrolla el primero de ellos en detalle."),
      ])
    )
    // La lista los hace PRESENTES, pero ninguno tiene diapositiva propia con
    // el ordinal en el título → nunca se declara cumplimiento completo.
    expect(r.present).toEqual([1, 2, 3, 4, 5])
    expect(r.developed).toEqual([])
    expect(r.summaryOnly).toEqual([1, 2, 3, 4, 5])
    expect(r.status).toBe("NEEDS_REVIEW")
    expect(r.ok).toBe(false)
  })

  it("el título-de-promesa excluido: '5 errores' en un slide nunca se auto-cuenta", () => {
    const r = checkElementPromise(
      draft([
        slide(1, "5 errores al usar protector solar", "Este es el título-de-promesa."),
      ])
    )
    expect(r.developed).toEqual([])
    expect(r.status).toBe("NEEDS_REVIEW")
  })
})

//── E) NEEDS_REVIEW, nunca validación inventada (req5) ─────────────────────

describe("M3.5.34 · E: estados — solo COMPLETE/NEEDS_REVIEW/NOT_APPLICABLE", () => {
  it("casos dudosos → NEEDS_REVIEW (fail-closed), jamás un 'ok' inválido", () => {
    const cases: EditorialCarouselDraft[] = [
      promiseWithErrorSlides(5, 0), // ninguno individual
      promiseWithErrorSlides(5, 4), // falta uno
      promiseWithErrorSlides(3, 2),
      draft([slide(1, "4 mitos"), slide(2, "Mito uno: solo uno individual")]),
    ]
    for (const c of cases) {
      const r = checkElementPromise(c)
      expect(r.status).toBe("NEEDS_REVIEW")
      expect(r.ok).toBe(false)
    }
  })

  it("sin promesa → NOT_APPLICABLE con ok:true (nada que verificar)", () => {
    const r = checkElementPromise(draft([slide(1, "Rutina de cuidado facial"), slide(2, "Limpieza diaria")]))
    expect(r.status).toBe("NOT_APPLICABLE")
    expect(r.ok).toBe(true)
    expect(r.promised).toBeNull()
  })

  it("compatible con el tipo M3.5.33: campos originales presentes", () => {
    const r = checkElementPromise(promiseWithErrorSlides(5, 3))
    // Campos M3.5.33 siguen existiendo (promised/noun/developed/missing/ok)
    expect(typeof r.promised).toBe("number")
    expect(typeof r.noun).toBe("string")
    expect(Array.isArray(r.developed)).toBe(true)
    expect(Array.isArray(r.missing)).toBe(true)
    expect(typeof r.ok).toBe("boolean")
    // Nuevos campos M3.5.34
    expect(Array.isArray(r.present)).toBe(true)
    expect(Array.isArray(r.summaryOnly)).toBe(true)
    expect(["COMPLETE", "NEEDS_REVIEW", "NOT_APPLICABLE"]).toContain(r.status)
  })
})

//── F) Compatibilidad M3.5.33 (req6) ───────────────────────────────────────

describe("M3.5.34 · F: compatibilidad con M3.5.33", () => {
  it("el CTA redundante de M3.5.33 sigue comportándose igual", () => {
    const closeText =
      "Cubre las orejas, el cuello y el cuero cabelludo. Guarda este carrusel y consulta a un profesional si tienes dudas sobre tu piel."
    expect(isCtaRedundant(closeText, "Guarda esta publicación y consulta a un profesional si tienes dudas sobre tu piel.")).toBe(true)
    expect(isCtaRedundant(closeText, "Escríbenos al DM para reservar tu cita.")).toBe(false)
    expect(isCtaRedundant(closeText, "Síguenos")).toBe(false)
  })

  it("caso M3.5.33 '3 pasos con los3 individuales' sigue siendo COMPLETE", () => {
    const r = checkElementPromise(
      draft([
        slide(1, "3 pasos para tu rutina"),
        slide(2, "Paso uno: limpia"),
        slide(3, "Paso dos: hidrata"),
        slide(4, "Paso tres: protege"),
      ])
    )
    expect(r.developed).toEqual([1, 2, 3])
    expect(r.status).toBe("COMPLETE")
    expect(r.ok).toBe(true)
  })

  it("listas '1.' en títulos (M3.5.33) siguen contando como individuales", () => {
    const r = checkElementPromise(
      draft([
        slide(1, "2 consejos rápidos"),
        slide(2, "1. Aplica con generosidad"),
        slide(3, "2. Reaplica cada dos horas"),
      ])
    )
    expect(r.developed).toEqual([1, 2])
    expect(r.status).toBe("COMPLETE")
    expect(r.ok).toBe(true)
  })
})

//── Ejemplo REAL: el carrusel M3.5.30 (integridad incorrecta/incompleta) ────

describe("M3.5.34 · ejemplo real — carrusel M3.5.30 (5 prometidos)", () => {
  // Réplica exacta de los títulos reales de data/editorial-inputs/
  // primer-carrusel-protector-solar.json (verificado en M3.5.30).
  const realTitles = [
    ["5 errores al usar protector solar", "¿Sabías que pequeños descuidos al aplicar tu protector solar pueden dejar tu piel sin protección?"],
    ["¿Te ha pasado?", "Muchas personas usan protector solar a diario pero cometen deslices."],
    ["Error uno: poca cantidad", "Usar muy poco protector deja zonas de la piel sin cubrir."],
    ["Error dos: aplicarlo tarde", "Aplicar el protector después de salir al sol deja la piel desprotegida."],
    ["Error tres: no reaplicar", "Reaplica el protector solar cada dos horas."],
    ["Errores cuatro y cinco + resumen", "Cubre las orejas, el cuello y el cuero cabelludo. Revisa la fecha de caducidad."],
  ]
  const r = checkElementPromise(draft(realTitles.map(([t, x], i) => slide(i + 1, t, x))))

  it("realidad:3 individuales +2 SOLO en el slide-resumen → NEEDS_REVIEW", () => {
    expect(r.promised).toBe(5)
    expect(r.developed).toEqual([1, 2, 3])
    expect(r.summaryOnly).toEqual([4, 5])
    expect(r.missing).toEqual([])
    expect(r.status).toBe("NEEDS_REVIEW")
    expect(r.ok).toBe(false)
  })

  it("antes/después M3.5.33→M3.5.34: el mismo draft dejó de declararse completo", () => {
    // M3.5.33 contaba la mención del resumen como desarrollo (ok:true).
    // M3.5.34 exige desarrollo individual → esto es el reality check.
    expect(r.ok).toBe(false)
    expect(r.status).not.toBe("COMPLETE")
  })
})
