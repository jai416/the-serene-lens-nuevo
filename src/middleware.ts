import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { generateCorrelationId, setCorrelationId } from "@/lib/logger"
import { getToken } from "next-auth/jwt"

/**
 * Rutas públicas de contenido cuyo HTML puede cachearse en el edge.
 *
 * En estas rutas NO se emite el cookie `csrf-token`, de modo que la respuesta
 * no lleva `Set-Cookie` y puede cachearse en el CDN (antes, Cloudflare las
 * marcaba `DYNAMIC` y nunca las servía desde el edge).
 *
 * Si alguna de estas páginas necesita mutar, `apiFetch` (src/lib/csrf-client.ts)
 * obtiene el token bajo demanda con `GET /api/csrf` antes de la petición, así
 * que el flujo de compra (que vive en /pricing) sigue funcionando.
 *
 * INVARIANTE: esta lista debe coincidir con la whitelist de caché pública de
 * `next.config.mjs` (STATIC_PUBLIC_PATHS + ISR_PUBLIC_PATHS). Lo verifica
 * `src/__tests__/middleware.test.ts` → "la whitelist de caché coincide con las
 * rutas sin cookie CSRF".
 */
const COOKIE_FREE_EXACT = [
  "/",
  "/about",
  "/pricing",
  "/blog",
  "/products",
  "/guides",
  "/terms",
  "/refunds",
  "/payment-policy",
  "/privacy",
  "/security",
  "/analisis-de-piel-con-ia",
  "/analizar-piel-gratis",
  "/test-tipo-de-piel",
  "/como-saber-mi-tipo-de-piel",
  "/rutina-skincare-personalizada",
  "/ingredients-analyzer"
]

const COOKIE_FREE_PREFIXES = ["/blog/", "/products/", "/landing/", "/guides/"]

function isCookieFreePublicPath(pathname: string): boolean {
  if (COOKIE_FREE_EXACT.includes(pathname)) return true
  return COOKIE_FREE_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

export async function middleware(request: NextRequest) {
  const start = performance.now()
  const correlationId = request.headers.get("x-correlation-id") || generateCorrelationId()
  setCorrelationId(correlationId)

  const response = NextResponse.next()
  response.headers.set("x-correlation-id", correlationId)

  if (request.nextUrl.pathname.startsWith("/api/")) {
    response.headers.set("x-response-time", `${(performance.now() - start).toFixed(0)}ms`)
  }

  // `/api/csrf` emite su propio cookie (ver la ruta) para no duplicar el Set-Cookie.
  const isCsrfEndpoint = request.nextUrl.pathname === "/api/csrf"

  if (!isCsrfEndpoint && !isCookieFreePublicPath(request.nextUrl.pathname) && !request.cookies.get("csrf-token")) {
    const buf = new Uint8Array(32)
    crypto.getRandomValues(buf)
    const token = Array.from(buf)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
    response.cookies.set("csrf-token", token, {
      path: "/",
      sameSite: "strict",
      maxAge: 3600,
      secure: process.env.NODE_ENV === "production",
      httpOnly: false
    })
  }

  response.headers.set("X-Frame-Options", "DENY")
  response.headers.set("X-Content-Type-Options", "nosniff")
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin")

  // Rutas con sesión (dashboard, admin, APIs, auth): nunca cacheables. El
  // cookie CSRF de abajo ya lo impide en la práctica (una respuesta con
  // Set-Cookie no se cachea en el CDN), pero se marca explícitamente como
  // defensa en profundidad (fix del cacheo de /login, /dashboard, /admin).
  if (!isCookieFreePublicPath(request.nextUrl.pathname)) {
    response.headers.set("Cache-Control", "private, no-store")
  }

  if (
    (request.nextUrl.pathname.startsWith("/admin") || request.nextUrl.pathname.startsWith("/api/admin")) &&
    !request.nextUrl.pathname.startsWith("/api/cron")
  ) {
    const token = await getToken({ req: request, cookieName: "next-auth.session-token" })
    if (!token || token.role !== "ADMIN") {
      if (request.nextUrl.pathname.startsWith("/api/admin")) {
        return NextResponse.json({ success: false, error: "No autorizado" }, { status: 401 })
      }
      return NextResponse.redirect(new URL("/login", request.url))
    }
  }

  return response
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icons|fonts|css|js|guides|images).*)"]
}
