import crypto from "crypto"
import { logger } from "@/lib/logger"

/**
 * FASE B — Cliente QvaPay (facturas + verificación de transacciones +
 * verificación de firma de webhook). Documentación oficial:
 * https://www.qvapay.com/docs (create-invoice, transaction-detail, WooCommerce
 * webhook HMAC), consultada el 2026-12-03.
 *
 * - Auth: headers `app-id` + `app-secret` (credenciales de App de
 *   "Mis Aplicaciones"). El `app-secret` JAMÁS sale del servidor.
 * - Webhook: HMAC-SHA256 del cuerpo crudo con el `app-secret`, comparado
 *   con `x-qvapay-signature` (hex) y `x-qvapay-timestamp` dentro de ±300 s.
 * - Idempotencia: `create_invoice` NO documenta `idempotency_key` (crear una
 *   factura no mueve fondos); la protegen (1) la fila `Payment` con
 *   `qvapayId` único y el dedup de pagos pendientes de la ruta, y (2) el
 *   reclamo atómico en la activación. `POST /v2/charge` (cobro directo) SÍ
 *   exige `idempotency_key` (8–64 chars) y `auth_secret` (obligatorio desde
 *   el 24 dic 2026): ver `chargeQvaPayUser`.
 * - Rate limits del proveedor: `create_invoice` 120/min por app; `/v2/charge`
 *   1/s por app (ráfaga 10) y 1 cada 3 s por usuario ⇒ `429` con
 *   `Retry-After`. Se mapean a `QvaPayApiError`.
 */
const QVAPAY_TIMEOUT_MS = 15_000
/** Ventana de replay del timestamp del webhook (documentada por QvaPay: ±300 s). */
export const QVAPAY_SIGNATURE_WINDOW_SEC = 300

function baseUrl(): string {
  return process.env.QVAPAY_API_URL || "https://api.qvapay.com"
}

export function isQvapayConfigured(): boolean {
  return !!(process.env.QVAPAY_APP_ID && process.env.QVAPAY_APP_SECRET)
}

function appHeaders(): Record<string, string> {
  const appId = process.env.QVAPAY_APP_ID
  const appSecret = process.env.QVAPAY_APP_SECRET
  if (!appId || !appSecret) throw new Error("QvaPay credentials not configured")
  return { "Content-Type": "application/json", "app-id": appId, "app-secret": appSecret }
}

/** Crea una factura de pago → URL de pago para el cliente. */
export async function createQvaPayInvoice(options: {
  amount: number
  description: string
  remoteId: string
  webhookUrl?: string
  expireAt?: string
}): Promise<{ transactionUuid: string; url: string }> {
  const res = await fetch(`${baseUrl()}/v2/create_invoice`, {
    method: "POST",
    headers: appHeaders(),
    body: JSON.stringify({
      amount: options.amount,
      description: options.description,
      remote_id: options.remoteId,
      ...(options.webhookUrl ? { webhook: options.webhookUrl } : {}),
      ...(options.expireAt ? { expire_at: options.expireAt } : {})
    }),
    signal: AbortSignal.timeout(QVAPAY_TIMEOUT_MS)
  })

  if (!res.ok) {
    await throwQvaPayApiError(res, `Error al crear factura en QvaPay (${res.status})`)
  }

  const data = await res.json()
  if (typeof data?.transaction_uuid !== "string" || typeof data?.url !== "string") {
    throw new Error("QvaPay no devolvió una factura válida")
  }
  return { transactionUuid: data.transaction_uuid, url: data.url }
}

/**
 * Consulta DIRECTA de una transacción (la fuente de verdad para confirmar
 * un pago: el payload del webhook no se da por bueno).
 * `status`: `pending` | `processing` | `paid` | `received` | `cancelled`.
 */
export async function getQvaPayTransaction(uuid: string): Promise<{
  uuid: string
  status: string
  amount: number
}> {
  const res = await fetch(`${baseUrl()}/v2/transactions/${encodeURIComponent(uuid)}`, {
    method: "POST",
    headers: appHeaders(),
    body: JSON.stringify({}),
    signal: AbortSignal.timeout(QVAPAY_TIMEOUT_MS)
  })

  if (!res.ok) {
    await throwQvaPayApiError(res, `Error al consultar la transacción en QvaPay (${res.status})`)
  }

  const data = await res.json()
  const t = data?.transaction
  if (typeof t?.uuid !== "string" || typeof t?.status !== "string") {
    throw new QvaPayApiError("Respuesta inválida de QvaPay", { status: 502 })
  }
  const amount = typeof t.amount === "number" ? t.amount : Number(t.amount)
  return { uuid: t.uuid, status: t.status, amount }
}

export type QvaPaySignatureResult =
  | { ok: true }
  | {
      ok: false
      reason: "missing_headers" | "missing_config" | "invalid_signature" | "stale_timestamp"
      detail: string
    }

/**
 * Verificación oficial de la firma del webhook: HMAC-SHA256 del cuerpo
 * CRUDO con el `app-secret`, comparado en tiempo constante con
 * `x-qvapay-signature` (hex) y `x-qvapay-timestamp` dentro de ±300 s.
 * Falla cerrado ante cualquier problema (sin config, sin headers, replay).
 */
export function verifyQvaPayWebhookSignature(input: {
  rawBody: string
  signature: string | null
  timestamp: string | null
  secret?: string
  nowSec?: number
}): QvaPaySignatureResult {
  const missing: string[] = []
  if (!input.signature) missing.push("x-qvapay-signature")
  if (!input.timestamp) missing.push("x-qvapay-timestamp")
  if (missing.length > 0) {
    return { ok: false, reason: "missing_headers", detail: `Faltan headers de firma: ${missing.join(", ")}` }
  }

  const secret = input.secret ?? process.env.QVAPAY_APP_SECRET
  if (!secret) {
    return {
      ok: false,
      reason: "missing_config",
      detail: "Webhook no verificable: falta QVAPAY_APP_SECRET"
    }
  }

  const tsSec = Number(input.timestamp)
  if (!Number.isFinite(tsSec)) {
    return { ok: false, reason: "stale_timestamp", detail: "Timestamp del webhook inválido" }
  }
  const now = input.nowSec ?? Math.floor(Date.now() / 1000)
  if (Math.abs(now - tsSec) > QVAPAY_SIGNATURE_WINDOW_SEC) {
    return {
      ok: false,
      reason: "stale_timestamp",
      detail: `Timestamp fuera de la ventana de ±${QVAPAY_SIGNATURE_WINDOW_SEC}s (posible replay)`
    }
  }

  const expected = crypto.createHmac("sha256", secret).update(input.rawBody).digest("hex")
  const a = Buffer.from(expected, "utf8")
  const b = Buffer.from(String(input.signature).trim().toLowerCase(), "utf8")
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: "invalid_signature", detail: "Firma del webhook no válida" }
  }
  return { ok: true }
}

/* ─────────────────────── Errores tipados + cobro directo (/v2/charge) ─────────────────────── */

/**
 * Error de la API de QvaPay con el código estable del proveedor (`code`).
 *
 * Contrato de QvaPay: todo `4xx` significa "NO se cobró nada"; un `5xx` puede
 * haber cobrado ⇒ ante `5xx` hay que reintentar con la MISMA
 * `idempotency_key` (QvaPay la recuerda 24 h).
 */
export class QvaPayApiError extends Error {
  readonly status: number
  readonly code?: string
  /** Segundos que QvaPay pide esperar (header `Retry-After` / campo `retry_after`). */
  readonly retryAfter?: number
  /** Comisión (0,5 %) que el pagador paga encima del monto. */
  readonly fee?: number
  /** Monto total (monto + comisión) que necesita el pagador. */
  readonly total?: number

  constructor(
    message: string,
    opts: {
      status: number
      code?: string
      retryAfter?: number
      fee?: number
      total?: number
    }
  ) {
    super(message)
    this.name = "QvaPayApiError"
    this.status = opts.status
    this.code = opts.code
    this.retryAfter = opts.retryAfter
    this.fee = opts.fee
    this.total = opts.total
  }
}

/** Extrae `code`, `retry_after`, `fee` y `total` del cuerpo de error de QvaPay. */
function parseQvaPayErrorBody(text: string): {
  code?: string
  retryAfter?: number
  fee?: number
  total?: number
} {
  try {
    const body = JSON.parse(text) as {
      code?: string
      retry_after?: number
      fee?: number
      total?: number
    }
    return {
      code: typeof body.code === "string" ? body.code : undefined,
      retryAfter: typeof body.retry_after === "number" ? body.retry_after : undefined,
      fee: typeof body.fee === "number" ? body.fee : undefined,
      total: typeof body.total === "number" ? body.total : undefined
    }
  } catch {
    return {}
  }
}

function retryAfterFromHeaders(res: Response): number | undefined {
  try {
    const raw = res.headers?.get?.("retry-after")
    const n = Number(raw)
    return Number.isFinite(n) && n > 0 ? n : undefined
  } catch {
    return undefined
  }
}

/** Loguea y lanza un `QvaPayApiError` con el código del proveedor. */
async function throwQvaPayApiError(res: Response, message: string): Promise<never> {
  const text = await res.text().catch(() => "unknown")
  logger.error("QvaPay API error", { status: res.status, body: text.slice(0, 500) })
  const parsed = parseQvaPayErrorBody(text)
  throw new QvaPayApiError(message, {
    status: res.status,
    code: parsed.code,
    retryAfter: retryAfterFromHeaders(res) ?? parsed.retryAfter,
    fee: parsed.fee,
    total: parsed.total
  })
}

/**
 * Construye la `idempotency_key` de `POST /v2/charge`: 8–64 caracteres de
 * `[A-Za-z0-9._-]`. Debe ser ÚNICA por cobro y reutilizarse SOLO para
 * reintentar ese mismo cobro. Nunca usar el id del cliente (se repetiría en
 * todos sus cobros).
 */
export function buildQvaPayIdempotencyKey(scope: string, id: string): string {
  const clean = (v: string) => v.replace(/[^A-Za-z0-9._-]/g, "-")
  const raw = `${clean(scope)}-${clean(id)}`
  if (raw.length >= 8 && raw.length <= 64) return raw
  const digest = crypto.createHash("sha256").update(raw).digest("hex").slice(0, 32)
  const prefix = clean(scope).slice(0, 24)
  return `${prefix}-${digest}`.slice(0, 64)
}

/**
 * COBRO DIRECTO a un usuario de QvaPay que autorizó pagos a la app
 * (`POST /v2/charge`). A diferencia de `create_invoice`, este endpoint MUEVE
 * FONDOS al instante ⇒ exige `idempotency_key` y `auth_secret` (obligatorio
 * desde el 24 dic 2026) y el permiso `allowed_payment_auth`.
 *
 * Idempotencia (documentada por QvaPay):
 * - Reintento con la misma clave y los mismos datos ⇒ `200` con el cobro
 *   original y `duplicate: true` (NO se cobra otra vez).
 * - Reintento mientras el primero sigue en curso ⇒ `409 DUPLICATE_REQUEST`.
 * - La misma clave con otro usuario/monto/remote_id ⇒ `422
 *   IDEMPOTENCY_KEY_REUSED` (no se cobra nada).
 */
export async function chargeQvaPayUser(options: {
  amount: number
  userUuid: string
  description: string
  remoteId: string
  idempotencyKey: string
  authSecret?: string
}): Promise<{ transactionUuid: string; status: string; amount: number; duplicate: boolean }> {
  if (!/^[A-Za-z0-9._-]{8,64}$/.test(options.idempotencyKey)) {
    throw new QvaPayApiError("Clave de idempotencia inválida", {
      status: 400,
      code: "INVALID_IDEMPOTENCY_KEY"
    })
  }

  const res = await fetch(`${baseUrl()}/v2/charge`, {
    method: "POST",
    headers: appHeaders(),
    body: JSON.stringify({
      amount: options.amount,
      user_uuid: options.userUuid,
      description: options.description,
      remote_id: options.remoteId,
      idempotency_key: options.idempotencyKey,
      ...(options.authSecret ? { auth_secret: options.authSecret } : {})
    }),
    signal: AbortSignal.timeout(QVAPAY_TIMEOUT_MS)
  })

  if (!res.ok) {
    await throwQvaPayApiError(res, `Error al cobrar en QvaPay (${res.status})`)
  }

  const data = await res.json()
  const t = data?.transaction
  if (typeof t?.uuid !== "string" || typeof t?.status !== "string") {
    throw new QvaPayApiError("Respuesta inválida de QvaPay", { status: 502 })
  }
  const amount = typeof t.amount === "number" ? t.amount : Number(t.amount)
  return {
    transactionUuid: t.uuid,
    status: t.status,
    amount: Number.isFinite(amount) ? amount : 0,
    duplicate: data?.duplicate === true
  }
}
