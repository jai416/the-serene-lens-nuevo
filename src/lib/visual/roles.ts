/**
 * M3.5.31 — Asignación de ROL visual por diapositiva.
 *
 * Cada diapositiva recibe una composición apropiada para su función
 * (portada, introducción, explicación, recomendación, cierre) en lugar de
 * seis imágenes prácticamente idénticas.
 *
 * Estrategia (determinista, sin red, reutilizable con otros borradores):
 *  1. Palabras clave del `objective` y `title` del propio borrador.
 *  2. Fallback posicional: primera → cover, última → close, resto → content.
 *
 * NO reescribe contenido: solo clasifica para elegir plantilla.
 */

import type { SlideRole } from "./types"

export interface ClassifiableSlide {
  number: number
  title?: string
  objective?: string
}

interface RoleRule {
  role: SlideRole
  re: RegExp
}

/** Reglas en orden de prioridad (primera coincidencia gana). */
const RULES: RoleRule[] = [
  { role: "cover", re: /\b(portada|presentar|introductorio|apertura|hook visual|primer|abrir)\b/i },
  { role: "close", re: /\b(cerrar|cierre|resumen|cta|final|recordatorio accionable|despedida|summary)\b/i },
  { role: "recommendation", re: /\b(recomendaci[oó]n|consejo|recordar|sugerencia|tip|pr[oó]ximo paso|cuidado)\b/i },
  { role: "intro", re: /\b(enganchar|atenci[oó]n|problema|dolor|contexto|pregunta|intro(?!ductor))\b/i },
  { role: "content", re: /\b(explicar|error|corregir|mito|paso|beneficio|evidencia|instrucci[oó]n|detalle)\b/i },
]

/**
 * Asigna el rol visual de una diapositiva.
 * @param slide diapositiva clasificable (title/objective del borrador)
 * @param index índice 0-based dentro del carrusel
 * @param total número total de diapositivas
 */
export function assignSlideRole(slide: ClassifiableSlide, index: number, total: number): SlideRole {
  const haystack = `${slide.objective ?? ""} ${slide.title ?? ""}`.trim()
  if (haystack) {
    for (const rule of RULES) {
      if (rule.re.test(haystack)) return rule.role
    }
  }
  // Fallback posicional (siempre produce roles sensatos)
  if (index === 0) return "cover"
  if (index === total - 1) return "close"
  return "content"
}

/** Asigna roles para el carrusel completo (composición variada garantizada). */
export function assignSlideRoles(slides: ClassifiableSlide[]): SlideRole[] {
  const total = slides.length
  return slides.map((s, i) => assignSlideRole(s, i, total))
}
