import type { MetadataRoute } from "next"

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || ""

/**
 * Rastreadores de IA.
 *
 * Decisión de producto (Dic 2026): el contenido educativo de The Serene Lens
 * existe para que las personas (y los asistentes que las asesoran) lo
 * encuentren. Por eso se PERMITEN los rastreadores de búsqueda/citação
 * (GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot…) y se BLOQUEAN los
 * rastreadores cuyo único propósito es entrenar modelos (Google-Extended,
 * CCBot, Meta-ExternalAgent, anthropic-ai).
 *
 * En ambos grupos se excluyen las áreas privadas (/dashboard/, /admin/, /api/).
 */
const AI_SEARCH_CRAWLERS = [
  "GPTBot",
  "OAI-SearchBot",
  "ClaudeBot",
  "Claude-User",
  "Claude-SearchBot",
  "PerplexityBot",
  "Applebot-Extended",
  "Amazonbot",
  "meta-externalagent"
]

const AI_TRAINING_CRAWLERS = ["Google-Extended", "CCBot", "anthropic-ai", "Bytespider", "Diffbot"]

// "/analysis/" incluye los resultados (datos personales del usuario).
const PRIVATE_PATHS = ["/dashboard/", "/admin/", "/api/", "/analysis/"]

export default function robots(): MetadataRoute.Robots {
  const base = {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: PRIVATE_PATHS
      },
      {
        userAgent: AI_SEARCH_CRAWLERS,
        allow: "/",
        disallow: PRIVATE_PATHS
      },
      {
        userAgent: AI_TRAINING_CRAWLERS,
        disallow: "/"
      }
    ],
    sitemap: `${APP_URL}/sitemap.xml`,
    ...(APP_URL ? { host: APP_URL } : {})
  }

  return base
}
