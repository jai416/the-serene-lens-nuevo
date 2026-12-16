/**
 * Serialización segura de JSON-LD para incrustarlo en un <script>.
 *
 * `JSON.stringify` deja pasar "<" sin escapar: si un título de artículo (o
 * cualquier texto que el equipo pueda editar) contiene "</script>", el HTML se
 * cierra antes de tiempo y se puede inyectar contenido en la página. Escapando
 * "<" como "<" el contenido deja de poder cerrar la etiqueta y el
 * navegador sigue interpretando el JSON igual.
 */
export function jsonLdString(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c")
}
