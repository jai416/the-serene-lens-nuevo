/**
 * Rutas públicas de contenido estático (sin sesión, sin `Set-Cookie`).
 *
 * Antes Next emitía `cache-control: s-maxage=31536000` (1 AÑO) en las
 * páginas prerenderizadas: si se activa "Cache Everything" en Cloudflare, el
 * CDN serviría contenido obsoleto durante un año y ni un deploy ni un
 * `revalidatePath` lo refrescarían. Se acota a 1 h con
 * `stale-while-revalidate` de 1 día (el edge sirve contenido viejo mientras
 * revalida en segundo plano).
 *
 * `CDN-Cache-Control` se añade porque es la cabecera que leen los CDN
 * (Cloudflare la prioriza sobre `Cache-Control`) y no altera la caché interna
 * de Next.
 *
 * INVARIANTE: estas rutas son exactamente las que el middleware deja sin
 * cookie `csrf-token` (sin `Set-Cookie` la respuesta es cacheable). Lo
 * verifica `src/__tests__/middleware.test.ts`.
 */
const STATIC_PUBLIC_PATHS = [
  "/",
  "/about",
  "/pricing",
  "/products",
  "/products/:path*",
  "/guides",
  "/guides/:path*",
  "/terms",
  "/refunds",
  "/payment-policy",
  "/privacy",
  "/security",
  "/landing/:path*",
  "/analisis-de-piel-con-ia",
  "/analizar-piel-gratis",
  "/test-tipo-de-piel",
  "/como-saber-mi-tipo-de-piel",
  "/rutina-skincare-personalizada",
  "/ingredients-analyzer",
]

const ISR_PUBLIC_PATHS = ["/blog", "/blog/:path*"]

const EDGE_CACHE_STATIC = "public, s-maxage=3600, stale-while-revalidate=86400"
const EDGE_CACHE_ISR = "public, s-maxage=300, stale-while-revalidate=86400"

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["lucide-react"],
  compiler: {
    removeConsole: true,
  },
  turbopack: {},
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "avatars.githubusercontent.com" },
      { protocol: "https", hostname: "lh3.googleusercontent.com" },
      { protocol: "https", hostname: "*.supabase.co" },
      { protocol: "https", hostname: "cdn-icons-png.flaticon.com" },
      { protocol: "https", hostname: "images.pexels.com" },
      { protocol: "https", hostname: "images.unsplash.com" },
      { protocol: "https", hostname: "res.cloudinary.com" },
    ],
    formats: ["image/avif", "image/webp"],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048, 3840],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
    minimumCacheTTL: 60 * 60 * 24 * 7,
  },
  serverExternalPackages: ["pg", "@prisma/adapter-pg"],
  async headers() {
    return [
      // Caché en el edge SOLO para contenido público. Nunca para /dashboard,
      // /admin, /api, /login o /register (sesión y datos privados).
      ...STATIC_PUBLIC_PATHS.map((source) => ({
        source,
        headers: [
          { key: "Cache-Control", value: EDGE_CACHE_STATIC },
          { key: "CDN-Cache-Control", value: EDGE_CACHE_STATIC },
        ],
      })),
      ...ISR_PUBLIC_PATHS.map((source) => ({
        source,
        headers: [{ key: "CDN-Cache-Control", value: EDGE_CACHE_ISR }],
      })),
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
          { key: "X-XSS-Protection", value: "1; mode=block" },
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://us-assets.i.posthog.com https://www.clarity.ms https://scripts.clarity.ms https://www.googletagmanager.com",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob: https://avatars.githubusercontent.com https://lh3.googleusercontent.com https://cdn-icons-png.flaticon.com https://*.supabase.co https://images.pexels.com https://images.unsplash.com https://res.cloudinary.com https://www.google-analytics.com https://c.clarity.ms",
              "font-src 'self' data:",
               "connect-src 'self' https://*.supabase.co https://app.posthog.com https://us.i.posthog.com https://us-assets.i.posthog.com https://api.telegram.org https://www.clarity.ms https://c.clarity.ms https://*.clarity.ms https://www.google-analytics.com https://analytics.google.com https://generativelanguage.googleapis.com https://api.groq.com https://api-m.paypal.com https://api-m.sandbox.paypal.com https://api.qrserver.com",
              "frame-src 'self'",
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self'",
              "frame-ancestors 'none'",
            ].join("; "),
          },
        ],
      },
    ]
  },
}

export default nextConfig
