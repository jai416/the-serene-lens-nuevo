/**
 * M3.5.32 — Configuración de marca INDEPENDIENTE del contenido.
 *
 * El motor visual recibe la identidad de marca como dato (nombre comercial,
 * logotipo opcional, paleta, tipografías y motivo gráfico) y la aplica a las
 * piezas sin mezclarla con el borrador editorial. `resolveBrand()` mezcla
 * cualquier override con los defaults ACTUALES del proyecto, por lo que
 * llamadas sin marca siguen produciendo exactamente lo mismo que antes
 * (compatibilidad M3.5.31 verificada por la suite existente).
 *
 * REGLA M3.5.32: no se incluyen datos, logos ni estilos de SPA TERAFIS /
 * TERAFIT / Oreste Rosales sin autorización — esta capa solo aporta el
 * MECANISMO; los valores de cliente se cargan cuando el cliente los apruebe.
 *
 * Logotipo: SVG inline validado de forma estricta (fail-closed): debe ser un
 * `<svg>` sin `<script>` ni atributos de evento — nada de red, nada de
 * ficheros externos.
 */

import { THEME } from "./theme"

/** Paleta completa = claves del THEME actual (defaults del proyecto). */
export type BrandPalette = { [K in keyof typeof THEME.colors]: string }

/** Tipografías de marca (familias CSS; sin descargas — solo las del sistema). */
export type BrandFonts = { [K in keyof typeof THEME.fonts]: string }

/** Motivo gráfico de identidad. `null` = variedad por rol (comportamiento actual). */
export type BrandMotif = "sun" | "droplet" | "leaf" | "shield" | "checklist"

/** Identidad de marca tal como la entrega el cliente (todo opcional salvo name). */
export interface BrandIdentity {
  /** Nombre comercial visible en cabecera. */
  name: string
  /**
   * Handle para el pie. `null`/omitido en una marca custom = sin handle
   * (nunca se inventa uno). Solo el default histórico trae handle propio.
   */
  handle?: string | null
  /** Logotipo opcional: SVG inline validado (sin red, sin scripts). */
  logoSvg?: string | null
  /** Overrides parciales de paleta (los huecos conservan los defaults). */
  palette?: Partial<BrandPalette>
  /** Overrides parciales de tipografías. */
  fonts?: Partial<BrandFonts>
  /** Motivo fijo en TODAS las piezas; null/omitido = motivo por rol (variedad). */
  motif?: BrandMotif | null
}

/** Marca resuelta (defaults + overrides) que consume el renderizado. */
export interface ResolvedBrand {
  name: string
  handle: string | null
  logoSvg: string | null
  colors: BrandPalette
  fonts: BrandFonts
  motif: BrandMotif | null
}

/** Default histórico: idéntico al comportamiento previo a M3.5.32. */
export const DEFAULT_BRAND: BrandIdentity = {
  name: "The Serene Lens",
  handle: "the-serene-lens",
}

/**
 * Valida un SVG de logotipo (fail-closed). Lanza con mensaje claro.
 * Criterios: elemento `<svg>` presente, sin `<script>`, sin atributos de
 * evento (`onclick`, `onload`, …).
 */
export function assertValidLogoSvg(svg: string): void {
  if (!/<svg[\s>]/i.test(svg)) {
    throw new Error("brand.logoSvg debe contener un elemento <svg>…")
  }
  if (/<script/i.test(svg)) {
    throw new Error("brand.logoSvg no puede contener <script>")
  }
  if (/\son[a-z]+\s*=/i.test(svg)) {
    throw new Error("brand.logoSvg no puede contener atributos de evento (on…=)")
  }
}

/**
 * Resuelve la marca: defaults históricos + overrides parciales.
 *
 * Reglas de handle (nunca se inventa uno):
 *  - sin identity → handle histórico "the-serene-lens" (compatibilidad);
 *  - identity custom SIN handle explícito → sin handle (null);
 *  - handle explícito (string o null) → se respeta.
 */
export function resolveBrand(identity?: BrandIdentity | null): ResolvedBrand {
  const id = identity ?? null
  const name = (id?.name ?? DEFAULT_BRAND.name).trim() || DEFAULT_BRAND.name
  const handle =
    id?.handle !== undefined
      ? id.handle
      : id === null || id === undefined
        ? DEFAULT_BRAND.handle ?? null
        : null

  const logoSvg = id?.logoSvg ?? null
  if (logoSvg) assertValidLogoSvg(logoSvg)

  return {
    name,
    handle,
    logoSvg,
    colors: { ...THEME.colors, ...(id?.palette ?? {}) },
    fonts: { ...THEME.fonts, ...(id?.fonts ?? {}) },
    motif: id?.motif ?? null,
  }
}
