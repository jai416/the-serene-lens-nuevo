import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"

/**
 * Auditoría de seguridad S1 — ninguna ruta API puede tocar la base de datos
 * sin validar antes sesión o permisos.
 *
 * Regla: toda ruta que usa `db.` debe contener al menos una PRIMITIVA de
 * autorización (no basta con responder 401: hay que leer la sesión, exigir
 * rol ADMIN, validar el secreto del cron o verificar la firma HMAC del
 * webhook). Las rutas públicas están en una lista explícita y justificada:
 * si alguien añade una ruta nueva sin auth, este test falla.
 */
const API_ROOT = join(process.cwd(), "src", "app", "api")

/** Primitivas de autorización admitidas (una sola basta). */
const AUTH_MARKERS = [
  "getServerSession", // sesión de next-auth
  "requireAdmin", // permiso ADMIN
  "verifyCronSecret", // secreto compartido de los crons
  "verifyQvaPayWebhookSignature", // HMAC del webhook QvaPay
  "verifyPayPalWebhookSignature", // HMAC del webhook PayPal
  "transmission-sig", // cabeceras de verificación de PayPal
  "x-qvapay-signature", // cabecera de firma de QvaPay
  "x-tropipay-signature", // cabecera de firma de TropiPay
  "x-telegram-bot-api-secret-token", // secreto del webhook de Telegram
  "timingSafeEqual", // comparación en tiempo constante de firmas
  "verifySignature", // verificación genérica de firma
  "API_KEY" // clave servidor-a-servidor
]

/**
 * Rutas públicas POR DISEÑO. Ninguna devuelve ni modifica datos de usuario:
 *  - blog / blog/[slug] / products / products/[slug] / guides: catálogos y
 *    contenido editorial público.
 *  - contact / lead-magnet: formularios públicos de captación (con
 *    rate-limit por IP y validación; no exponen datos de cuentas).
 *  - auth/reset-password: recuperación de contraseña por token (público por
 *    definición, con rate-limit y token de un solo uso).
 */
const PUBLIC_ROUTES = new Set([
  "blog/route.ts",
  "blog/[slug]/route.ts",
  "products/route.ts",
  "products/[slug]/route.ts",
  "guides/route.ts",
  "contact/route.ts",
  "lead-magnet/route.ts",
  "auth/reset-password/route.ts"
])

function listRouteFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...listRouteFiles(full))
    else if (entry === "route.ts") out.push(full)
  }
  return out
}

function rel(file: string): string {
  return relative(API_ROOT, file).split("\\").join("/")
}

describe("Auditoría de seguridad S1 — autorización en las rutas API", () => {
  const files = listRouteFiles(API_ROOT).sort()

  it("hay rutas API que auditar", () => {
    expect(files.length).toBeGreaterThan(100)
  })

  it("toda ruta que accede a la BD valida sesión o permiso antes de operar", () => {
    const offenders: string[] = []
    for (const file of files) {
      const src = readFileSync(file, "utf8")
      if (!/\bdb\.[a-zA-Z]/.test(src)) continue // no toca la BD
      if (AUTH_MARKERS.some((m) => src.includes(m))) continue
      if (PUBLIC_ROUTES.has(rel(file))) continue
      offenders.push(rel(file))
    }
    expect(offenders).toEqual([])
  })

  it("la lista de rutas públicas no tiene entradas obsoletas", () => {
    const existing = new Set(files.map(rel))
    for (const entry of PUBLIC_ROUTES) {
      expect(existing.has(entry)).toBe(true)
    }
  })

  it("las rutas públicas no devuelven datos de cuentas", () => {
    // Una ruta pública que devuelva email/plan de un usuario sí sería un fallo.
    const offenders: string[] = []
    for (const file of files) {
      if (!PUBLIC_ROUTES.has(rel(file))) continue
      const src = readFileSync(file, "utf8")
      const leaksUserData = /select:\s*\{[^}]*\b(email|plan|role|password|token)\b/.test(src)
      if (leaksUserData) offenders.push(rel(file))
    }
    expect(offenders).toEqual([])
  })
})

describe("Auditoría de seguridad S2 — SQL parametrizado", () => {
  it("ninguna ruta ni lib usa $queryRawUnsafe / $executeRawUnsafe", () => {
    const roots = [join(process.cwd(), "src", "app"), join(process.cwd(), "src", "lib")]
    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        if (entry === "generated" || entry === "node_modules") continue
        const full = join(dir, entry)
        if (statSync(full).isDirectory()) walk(full)
        else if (/\.(ts|tsx)$/.test(entry)) {
          const src = readFileSync(full, "utf8")
          // Se ignoran los comentarios (mencionan el patrón para prohibirlo).
          const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")
          if (/\$(queryRawUnsafe|executeRawUnsafe)\s*[(`]/.test(code)) {
            offenders.push(relative(process.cwd(), full))
          }
        }
      }
    }
    for (const r of roots) walk(r)
    expect(offenders).toEqual([])
  })
})
