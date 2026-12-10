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
 * - Idempotencia: `create_invoice` NO documenta `idempotency_key`; la
 *   protegen (1) la fila `Payment` con `qvapayId` único y el dedup de
 *   pagos pendientes de la ruta, y (2) el reclamo atómico en la activación.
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
      ...(options.expireAt ? { expire_at: options.expireAt } : {}),
    }),
    signal: AbortSignal.timeout(QVAPAY_TIMEOUT_MS),
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "unknown")
    logger.error("QvaPay create invoice error", { status: res.status, body: text.slice(0, 500) })
    throw new Error(`Error al crear factura en QvaPay (${res.status})`)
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
    signal: AbortSignal.timeout(QVAPAY_TIMEOUT_MS),
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "unknown")
    logger.error("QvaPay transaction query error", { status: res.status, body: text.slice(0, 500) })
    throw new Error(`Error al consultar la transacción en QvaPay (${res.status})`)
  }

  const data = await res.json()
  const t = data?.transaction
  if (typeof t?.uuid !== "string" || typeof t?.status !== "string") {
    throw new Error("Respuesta inválida de QvaPay")
  }
  const amount = typeof t.amount === "number" ? t.amount : Number(t.amount)
  return { uuid: t.uuid, status: t.status, amount }
}

export type QvaPaySignatureResult =
  | { ok: true }
  | { ok: false; reason: "missing_headers" | "missing_config" | "invalid_signature" | "stale_timestamp"; detail: string }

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
      detail: "Webhook no verificable: falta QVAPAY_APP_SECRET",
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
      detail: `Timestamp fuera de la ventana de ±${QVAPAY_SIGNATURE_WINDOW_SEC}s (posible replay)`,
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
