import type { TranslationKey } from "@/lib/locale/translations"

/**
 * CAPA DE TEXTO de la "guía de usuario" — puro y sin dependencias de servidor
 * (lo usan por igual la web (cliente) y el bot de Telegram (servidor)).
 *
 * Vive aparte de `user-guide.ts` a propósito: `user-guide.ts` habla con la BD
 * y NO puede importarse desde un componente cliente; este módulo sí.
 */

/** Claves de traducción del módulo de guía (subconjunto del diccionario). */
export type GuideTextKey = Extract<TranslationKey, `guide.${string}`>

/** Causa probable de un análisis fallido (deducida del error del job). */
export type GuideFailureCause = "timeout" | "rateLimit" | "badPhoto" | "provider" | "unknown"

/** Urgencia de un paso. `high` = el usuario está bloqueado; `low` = sugerencia. */
export type GuideUrgency = "high" | "medium" | "low"

/** Clave de traducción de la causa concreta del fallo. */
export function guideCauseKey(cause: GuideFailureCause): TranslationKey {
  return `guide.step.retryAnalysis.cause.${cause}` as TranslationKey
}

/**
 * Sustituye los marcadores `{nombre}` de una plantilla por valores reales.
 * Los marcadores desconocidos se dejan tal cual (fail-safe: nunca se muestra
 * un `{days}` crudo en la UI).
 */
export function formatGuideTemplate(
  template: string,
  params?: Record<string, string | number>
): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = params[key]
    return value === undefined || value === null ? match : String(value)
  })
}
