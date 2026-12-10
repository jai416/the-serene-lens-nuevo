/**
 * M3.5.31 — Tokens de diseño del motor visual.
 *
 * Dirección artística: editorial premium, minimalismo elegante, fondo crema/
 * marfil, verde salvia y tonos naturales. Los colores primarios provienen de
 * la identidad existente del proyecto (src/app/globals.css:
 * --color-primary #88B078, --color-secondary #E2ECE0, --color-tertiary
 * #FFF9E6) para mantener coherencia de marca.
 *
 * Fuentes: solo familias INSTALADAS localmente (sin red):
 *  - Serif editorial: Noto Serif (Georgia no existe en Linux; se mantiene en
 *    la pila como fallback si algún entorno lo tiene).
 *  - Sans legible: Noto Sans / Liberation Sans.
 */

export const THEME = {
  /** Lienzo exacto de Instagram 4:5. */
  canvas: { width: 1080, height: 1350 },
  colors: {
    /** Fondo crema/marfil principal. */
    cream: "#F7F2E7",
    /** Marfil más claro (paneles). */
    ivory: "#FBF8F1",
    /** Verde salvia (marca). */
    sage: "#88B078",
    /** Salvia profundo (texto de acento, botones). */
    sageDeep: "#5E7A52",
    /** Salvia claro (marca secundaria). */
    sageLight: "#E2ECE0",
    /** Panel salvia suave (recomendación). */
    sagePanel: "#EDF3EA",
    /** Tinta principal (títulos). */
    ink: "#20261F",
    /** Cuerpo de texto. */
    body: "#3E463D",
    /** Texto secundario / metadatos — M3.5.33: oscurecido de #7A8478
     *  (contraste3.48, FAIL AA) a #5C6759 (5.31, PASS AA) para que
     *  referencias/fuentes sean legibles en formato móvil. */
    muted: "#5C6759",
    /** Oro tenue (acentos solares, del guion de proteccion-solar). */
    gold: "#D9A441",
    /** Chips de estado. */
    chipAmberBg: "#FBF0DC",
    chipAmberInk: "#8A6A22",
    chipSageBg: "#E5EFE1",
    chipSageInk: "#4C6647",
    chipGrayBg: "#EFECE3",
    chipGrayInk: "#6B7266",
    white: "#FFFFFF",
  },
  fonts: {
    serif: "'Noto Serif', Georgia, 'Times New Roman', serif",
    sans: "'Noto Sans', 'Liberation Sans', Arial, sans-serif",
  },
  /** Márgenes laterales / superiores del lienzo. */
  spacing: { padX: 76, padY: 64 },
  /** Fuentes mínimas por tipo de texto (auto-ajuste nunca baja de aquí). */
  minFont: { title: 44, body: 26, meta: 17 },
} as const
