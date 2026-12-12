import { logger } from "@/lib/logger"

const PAYPAL_API_URL = process.env.PAYPAL_API_URL || "https://api-m.paypal.com"

/**
 * URL base de la API de PayPal leída EN EL MOMENTO de la llamada.
 *
 * `PAYPAL_API_URL` (module-level) se evalúa al importar el módulo; este helper
 * permite que los chequeos de diagnóstico (health profundo) reflejen el entorno
 * real sin depender del orden de importación. No devuelve secretos: solo la URL.
 */
export function getPayPalApiUrl(): string {
  return process.env.PAYPAL_API_URL || "https://api-m.paypal.com"
}

/** Timeout de las llamadas de confirmación (verificación/captura/token). */
const PAYPAL_TIMEOUT_MS = 15_000

async function getAccessToken(): Promise<string> {
  const clientId = process.env.PAYPAL_CLIENT_ID
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    throw new Error("PayPal credentials not configured")
  }
  const res = await fetch(`${PAYPAL_API_URL}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: "grant_type=client_credentials",
    signal: AbortSignal.timeout(PAYPAL_TIMEOUT_MS)
  })
  if (!res.ok) {
    const text = await res.text().catch(() => "unknown")
    throw new Error(`PayPal auth error ${res.status}: ${text}`)
  }
  const data = await res.json()
  return data.access_token
}

export async function createPayPalOrder(options: {
  amount: number
  description: string
  returnUrl: string
  cancelUrl: string
  intent?: "CAPTURE" | "AUTHORIZE"
}): Promise<{ id: string; approvalUrl: string }> {
  const token = await getAccessToken()
  const body = {
    intent: options.intent || "CAPTURE",
    purchase_units: [
      {
        amount: {
          currency_code: "USD",
          value: options.amount.toFixed(2)
        },
        description: options.description
      }
    ],
    payment_source: {
      paypal: {
        experience_context: {
          return_url: options.returnUrl,
          cancel_url: options.cancelUrl,
          user_action: "PAY_NOW"
        }
      }
    }
  }

  const res = await fetch(`${PAYPAL_API_URL}/v2/checkout/orders`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "unknown")
    logger.error("PayPal create order error", { status: res.status, body: text.slice(0, 500) })
    throw new Error(`Error al crear orden en PayPal (${res.status})`)
  }

  const data = await res.json()
  const approvalLink = data.links?.find((l: { rel: string }) => l.rel === "payer-action")?.href
  if (!approvalLink) {
    throw new Error("PayPal no devolvió un enlace de aprobación")
  }

  return { id: data.id, approvalUrl: approvalLink }
}

/**
 * Clave de idempotencia de captura — ESTABLE y única por orden de PayPal.
 *
 * - Mismo `orderId` → SIEMPRE la misma clave (reintentos tras timeout,
 *   respuestas ambiguas y llamadas simultáneas reutilizan la misma clave;
 *   nunca se genera una clave nueva para la misma orden).
 * - Derivación pura del orderId: sin aleatoriedad, sin estado en memoria,
 *   por lo que vale entre instancias distintas del servidor.
 *
 * Comportamiento documentado por PayPal (Orders v2, 2026): el servidor
 * almacena el `PayPal-Request-Id` 6 horas (72 h con acuerdo con Account
 * Manager). Pasada esa ventana un reintento se trataría como transacción
 * nueva SIN aviso, así que el header elimina capturas duplicadas DENTRO de
 * la ventana, pero NO sustituye a la idempotencia de base de datos
 * (reclamo atómico pending→completed de `paypal-confirmation.ts`), que es
 * la garantía primaria contra activaciones dobles.
 */
export function captureRequestId(orderId: string): string {
  return `capture-order-${orderId}`
}

export async function capturePayPalOrder(orderId: string): Promise<{ status: string; id: string }> {
  const token = await getAccessToken()
  const res = await fetch(`${PAYPAL_API_URL}/v2/checkout/orders/${orderId}/capture`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "PayPal-Request-Id": captureRequestId(orderId)
    },
    signal: AbortSignal.timeout(PAYPAL_TIMEOUT_MS)
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "unknown")
    logger.error("PayPal capture error", { orderId, status: res.status, body: text.slice(0, 500) })
    throw new Error(`Error al capturar pago en PayPal (${res.status})`)
  }

  const data = await res.json()
  const captureStatus = data.status
  const captureId = data.purchase_units?.[0]?.payments?.captures?.[0]?.id || orderId

  return { status: captureStatus, id: captureId }
}

export async function verifyPayPalOrder(
  orderId: string
): Promise<{ status: string; amount: number; currency: string | null }> {
  const token = await getAccessToken()
  const res = await fetch(`${PAYPAL_API_URL}/v2/checkout/orders/${orderId}`, {
    headers: { Authorization: `Bearer ${token}` },
    // Fail-closed: un cuelgue de PayPal no debe dejar la confirmación en aire.
    signal: AbortSignal.timeout(PAYPAL_TIMEOUT_MS)
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "unknown")
    logger.error("PayPal verify error", { orderId, status: res.status, body: text.slice(0, 500) })
    throw new Error(`Error al verificar orden en PayPal (${res.status})`)
  }

  const data = await res.json()
  const amount = parseFloat(data.purchase_units?.[0]?.amount?.value || "0")
  const rawCurrency = data.purchase_units?.[0]?.amount?.currency_code
  const currency = typeof rawCurrency === "string" && rawCurrency ? rawCurrency : null
  return { status: data.status, amount, currency }
}

export function isPaypalConfigured(): boolean {
  return !!(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET)
}

/**
 * ¿Este identificador corresponde a una suscripción real de PayPal?
 *
 * PayPal usa prefijos distintos por recurso:
 * - suscripciones (`/v1/billing/subscriptions/...`): `I-...` (p. ej. `I-BW452GLLEP1G`)
 * - órdenes de checkout (`/v2/checkout/orders/...`): 17 caracteres alfanuméricos
 *   (p. ej. `5X1234567890ABCDE`), sin guion.
 *
 * El proyecto cobra con órdenes de pago ÚNICO (`intent: CAPTURE`), por lo que
 * en `Subscription.paypalSubscriptionId` se guarda el **order id** (no una
 * suscripción). Intentar cancelar contra la API de suscripciones con un order
 * id devolvería 404 y, peor, daría una falsa sensación de que existe una
 * suscripción recurrente que cancelar.
 *
 * Este discriminante permite decidir con honestidad:
 * - suscripción real → llamar a `POST /v1/billing/subscriptions/{id}/cancel`
 * - pago único → no hay nada que cancelar en PayPal; la cancelación es local
 *   (marcar la suscripción local como cancelada y no renovar).
 */
export function isPayPalSubscriptionId(id: string | null | undefined): boolean {
  if (!id) return false
  return /^I-[A-Z0-9]+$/i.test(id.trim())
}

/**
 * Cancela una suscripción REAL de PayPal (Billing Subscriptions API).
 *
 * Endpoint: `POST /v1/billing/subscriptions/{subscription_id}/cancel`
 * Body: `{ "reason": "..." }` (obligatorio, 1–128 caracteres).
 * Respuesta: `204 No Content` en éxito; `404` si no existe.
 *
 * Falla de forma explícita (lanza) para que el llamador pueda fallar cerrado:
 * una cancelación confirmada en la UI sin haberla aplicado en PayPal sería un
 * falso éxito. Nunca se registra el token de acceso.
 */
export async function cancelPayPalSubscription(
  subscriptionId: string,
  reason = "Cancelled by user from dashboard"
): Promise<{ cancelled: boolean; id: string }> {
  if (!isPayPalSubscriptionId(subscriptionId)) {
    throw new Error("El identificador no corresponde a una suscripción de PayPal")
  }

  const token = await getAccessToken()
  const res = await fetch(`${PAYPAL_API_URL}/v1/billing/subscriptions/${subscriptionId}/cancel`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ reason }),
    signal: AbortSignal.timeout(PAYPAL_TIMEOUT_MS)
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "unknown")
    logger.error("PayPal cancel subscription error", {
      subscriptionId,
      status: res.status,
      body: text.slice(0, 500)
    })
    throw new Error(`Error al cancelar la suscripción en PayPal (${res.status})`)
  }

  return { cancelled: true, id: subscriptionId }
}

/**
 * FASE A — Kill-switch del checkout de PayPal.
 *
 * Por defecto DESHABILITADO: PayPal no admite cuentas de residentes en Cuba,
 * así que el canal queda apagado para el operador mientras exista ese riesgo.
 * El código (crear/verificar/webhook) se conserva intacto y utilizable si
 * alguna vez hay una cuenta en un país admitido: basta con poner
 * `PAYPAL_CHECKOUT_ENABLED=true` (API) y `NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED=true`
 * (botones de /pricing, se embebe en el bundle durante el build).
 * Solo se bloquea la CREACIÓN de órdenes; verificar/webhook siguen activos
 * para órdenes ya existentes.
 */
export function isPaypalCheckoutEnabled(): boolean {
  return process.env.PAYPAL_CHECKOUT_ENABLED === "true" || process.env.NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED === "true"
}

/* ------------------------------------------------------------------ */
/* A2 — Verificación de firma de webhooks (mecanismo oficial PayPal)    */
/* ------------------------------------------------------------------ */

/** Headers de transmisión que PayPal adjunta a cada webhook. */
export type WebhookSignatureHeaders = {
  transmissionId: string | null
  transmissionTime: string | null
  transmissionSig: string | null
  certUrl: string | null
  authAlgo: string | null
}

export type WebhookSignatureFailure = "missing_headers" | "missing_config" | "invalid_signature" | "verification_error"

export type WebhookSignatureResult = { ok: true } | { ok: false; reason: WebhookSignatureFailure; detail: string }

const WEBHOOK_HEADER_NAMES: Array<[keyof WebhookSignatureHeaders, string]> = [
  ["transmissionId", "paypal-transmission-id"],
  ["transmissionTime", "paypal-transmission-time"],
  ["transmissionSig", "paypal-transmission-sig"],
  ["certUrl", "paypal-cert-url"],
  ["authAlgo", "paypal-auth-algo"]
]

/** Extrae y valida los headers de transmisión de una petición webhook. */
export function extractWebhookSignatureHeaders(headers: Headers): {
  values: WebhookSignatureHeaders
  missing: string[]
} {
  const values: WebhookSignatureHeaders = {
    transmissionId: headers.get("paypal-transmission-id"),
    transmissionTime: headers.get("paypal-transmission-time"),
    transmissionSig: headers.get("paypal-transmission-sig"),
    certUrl: headers.get("paypal-cert-url"),
    authAlgo: headers.get("paypal-auth-algo")
  }
  const missing = WEBHOOK_HEADER_NAMES.filter(([key]) => !values[key]).map(([, name]) => name)
  return { values, missing }
}

/**
 * Verificación oficial de la firma del webhook contra el endpoint
 * `POST /v1/notifications/verify-webhook-signature` de PayPal
 * (server-to-server; NO se confía en el JSON por su estructura).
 *
 * Falla cerrado ante cualquier problema:
 * - `missing_headers`  → faltan headers de transmisión (se rechaza).
 * - `missing_config`   → falta `PAYPAL_WEBHOOK_ID` (se rechaza y se
 *                        documenta; no se inventan valores).
 * - `invalid_signature`→ PayPal devuelve FAILED (evento manipulado).
 * - `verification_error` → error/timeout del endpoint de verificación
 *                        (se rechaza para que PayPal reintente).
 */
export async function verifyPayPalWebhookSignature(
  headers: WebhookSignatureHeaders,
  event: unknown
): Promise<WebhookSignatureResult> {
  const missingHeaders = WEBHOOK_HEADER_NAMES.filter(([key]) => !headers[key]).map(([, name]) => name)
  if (missingHeaders.length > 0) {
    return {
      ok: false,
      reason: "missing_headers",
      detail: `Faltan headers de firma: ${missingHeaders.join(", ")}`
    }
  }

  const webhookId = process.env.PAYPAL_WEBHOOK_ID
  if (!webhookId) {
    return {
      ok: false,
      reason: "missing_config",
      detail: "Webhook no verificable: falta PAYPAL_WEBHOOK_ID (id del webhook creado en el panel de PayPal)"
    }
  }

  let res: Response
  try {
    const token = await getAccessToken()
    res = await fetch(`${PAYPAL_API_URL}/v1/notifications/verify-webhook-signature`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        auth_algo: headers.authAlgo,
        cert_url: headers.certUrl,
        transmission_id: headers.transmissionId,
        transmission_sig: headers.transmissionSig,
        transmission_time: headers.transmissionTime,
        webhook_id: webhookId,
        event
      }),
      signal: AbortSignal.timeout(PAYPAL_TIMEOUT_MS)
    })
  } catch (e) {
    logger.error("PayPal webhook signature verification error", {
      error: e instanceof Error ? e.message : "unknown"
    })
    return {
      ok: false,
      reason: "verification_error",
      detail: "No se pudo verificar la firma con PayPal (error o timeout)"
    }
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "unknown")
    logger.error("PayPal verify-webhook-signature error", {
      status: res.status,
      body: text.slice(0, 500)
    })
    return {
      ok: false,
      reason: "verification_error",
      detail: `PayPal no pudo verificar la firma (${res.status})`
    }
  }

  const data = await res.json().catch(() => null)
  if (data?.verification_status === "SUCCESS") {
    return { ok: true }
  }

  logger.warn("PayPal webhook signature rejected", {
    verificationStatus: data?.verification_status || "unknown"
  })
  return { ok: false, reason: "invalid_signature", detail: "Firma del webhook no válida" }
}
