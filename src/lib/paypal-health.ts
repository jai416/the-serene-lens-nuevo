import { getPayPalApiUrl } from "@/lib/paypal"

/**
 * Chequeo profundo de PayPal (Fase B — validación desde Cuba).
 *
 * Hace DOS llamadas reales a la API de PayPal:
 *   1. `POST /v1/oauth2/token` → ¿el host responde? ¿las credenciales sirven?
 *   2. `GET /v2/checkout/orders/{id-inexistente}` → ¿la API de órdenes responde
 *      y acepta el token? (un 404 con `RESOURCE_NOT_FOUND` es la respuesta
 *      correcta para una orden que no existe).
 *
 * Distingue tres fallos que antes se confundían:
 *   - `network_error`      → PayPal NO es alcanzable (DNS, TLS, cortafuegos).
 *                            El token nunca se evaluó.
 *   - `edge_block_http_*`  → el CDN/WAF (Cloudflare/Varnish) bloquea esta IP o
 *                            región: llega HTML, no JSON. La API NO es usable
 *                            desde aquí aunque las credenciales sean correctas.
 *   - `http_401/403`       → PayPal respondió en JSON y rechazó las credenciales.
 *   - `unauthorized` (401) → el token se emitió pero no autoriza la API de órdenes.
 *
 * SEGURIDAD: no se devuelve ni se registra el token de acceso, el client id ni
 * el client secret. Solo booleanos, códigos HTTP y el nombre del entorno.
 */

export type PayPalDeepResult = {
  /** El host de PayPal respondió (no hubo error de red). */
  reachable: boolean
  /** Se obtuvo un token de acceso → las credenciales son aceptadas por PayPal. */
  credentials_valid: boolean
  /** La API de órdenes respondió (404/200/401). */
  api_reachable: boolean
  /** La API de órdenes aceptó el token (no devolvió 401). */
  api_authorized: boolean
  /** sandbox | live | unknown */
  environment: "sandbox" | "live" | "unknown"
  /** Motivo del fallo, sin datos sensibles. */
  error?: string
  latencyMs: number
}

/** Id de sonda: no existe en PayPal; un 404 confirma que la API responde. */
const PROBE_ORDER_ID = "ORDER-HEALTH-PROBE-DO-NOT-EXIST"
const DEFAULT_TIMEOUT_MS = 8000

export function paypalEnvironment(): "sandbox" | "live" | "unknown" {
  const url = process.env.PAYPAL_API_URL
  if (!url) return "live" // default del SDK = LIVE
  return url.includes("sandbox") ? "sandbox" : "live"
}

export async function checkPayPalDeep(options?: {
  timeoutMs?: number
  fetchImpl?: typeof fetch
}): Promise<PayPalDeepResult> {
  const doFetch = options?.fetchImpl ?? fetch
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const base = getPayPalApiUrl()
  const environment = paypalEnvironment()
  const started = Date.now()

  const fail = (error: string, reachable = false): PayPalDeepResult => ({
    reachable,
    credentials_valid: false,
    api_reachable: false,
    api_authorized: false,
    environment,
    error,
    latencyMs: Date.now() - started
  })

  const clientId = process.env.PAYPAL_CLIENT_ID
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET
  if (!clientId || !clientSecret) return fail("not_configured")

  // ── 1) Token request ────────────────────────────────────────────────────
  let token: string
  try {
    const res = await doFetch(`${base}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: "grant_type=client_credentials",
      signal: AbortSignal.timeout(timeoutMs)
    })

    // La red respondió → puede ser un rechazo de credenciales (PayPal devuelve
    // JSON) o un bloqueo del CDN/WAF por IP/región (devuelve HTML). No es lo
    // mismo: un 403 de Cloudflare/Varnish significa que la API NO es usable
    // desde esta IP, aunque las credenciales sean correctas.
    if (!res.ok) {
      const contentType = res.headers.get("content-type") || ""
      if (contentType.includes("json")) {
        return fail(`http_${res.status}`, true)
      }
      return { ...fail(`edge_block_http_${res.status}`), reachable: false }
    }

    const data = (await res.json()) as { access_token?: unknown }
    if (typeof data.access_token !== "string" || data.access_token.length === 0) {
      return fail("no_token", true)
    }
    token = data.access_token
  } catch {
    // DNS, TLS, timeout, bloqueo por IP/región: PayPal no es alcanzable.
    return fail("network_error")
  }

  // ── 2) Sonda a la API de órdenes ────────────────────────────────────────
  try {
    const res = await doFetch(`${base}/v2/checkout/orders/${PROBE_ORDER_ID}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs)
    })

    const apiReachable = res.status === 404 || res.status === 200 || res.status === 401
    const apiAuthorized = res.status !== 401

    return {
      reachable: true,
      credentials_valid: true,
      api_reachable: apiReachable,
      api_authorized: apiAuthorized,
      environment,
      error: apiAuthorized ? undefined : "unauthorized",
      latencyMs: Date.now() - started
    }
  } catch {
    // El token se emitió (credenciales válidas) pero la API de órdenes no respondió.
    return {
      reachable: true,
      credentials_valid: true,
      api_reachable: false,
      api_authorized: false,
      environment,
      error: "api_network_error",
      latencyMs: Date.now() - started
    }
  }
}
