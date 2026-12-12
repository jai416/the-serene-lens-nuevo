import { NextResponse } from "next/server"
import { generateCsrfToken, setCsrfCookie } from "@/lib/csrf"

export const dynamic = "force-dynamic"

/**
 * Entrega (o renueva) el token CSRF bajo demanda.
 *
 * Las páginas públicas que se sirven desde la caché del edge se emiten SIN el
 * cookie `csrf-token` (para que la respuesta sea cacheable: sin `Set-Cookie`).
 * Cuando el usuario interactúa con una de ellas, el cliente pide aquí el
 * token antes de la mutación (`apiFetch` → `ensureCsrfToken`).
 *
 * El token se emite con el MISMO formato que usa el middleware (64 hex) para
 * que `validateCsrf` (comparación timing-safe header vs cookie) siga siendo
 * válido.
 */
export async function GET(req: Request) {
  const existing = req.headers
    .get("cookie")
    ?.split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith("csrf-token="))
    ?.slice("csrf-token=".length)

  const token = existing && existing.length === 64 ? existing : generateCsrfToken()

  const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } })
  // Si el cookie existente no tiene el formato válido (64 hex), se sustituye:
  // `validateCsrfToken` rechaza cualquier token que no mida 64 caracteres.
  if (!existing || existing.length !== 64) {
    setCsrfCookie(response, token)
  }
  return response
}
