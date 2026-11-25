import crypto from "node:crypto"
import { db } from "@/lib/db"

/**
 * M3.5.21-G2 — Núcleo de ServiceKey (generación, hash, validación).
 * SIN conexión a endpoints (G3) ni emisión de claves reales (G6).
 *
 * FORMATO DE CLAVE (solo se devuelve en la creación, NUNCA se persiste):
 *   gsk_v1_<prefix12hex>_<secret64hex>
 *   - versión `v1` (validación estricta de versión)
 *   - prefijo12 hex = randomBytes(6) → índice único `keyPrefix`
 *   - secreto64 hex = randomBytes(32) (256 bits) → NUNCA derivado del
 *     userId ni reutilizable; jamás Math.random
 *
 * FORMATO DE ALMACENAMIENTO (tabla ServiceKey):
 *   keyPrefix = "gsk_v1_<prefix12hex>"  (búsqueda indexada O(1))
 *   keyHash   = "<salt32hex>:<sha256hex(salt + ':' + secret)>"
 *   - salt independiente por clave, randomBytes(16)
 *   - codificación inequívoca "salt:hash" (':' no aparece en hex)
 *   - el secreto completo NUNCA se guarda ni se registra (este módulo no
 *     importa logger: no puede filtrar la clave por registro)
 *
 * VALIDACIÓN: formato estricto → lookup por prefijo → revocación →
 * expiración → hash en TIEMPO CONSTANTE → identidad derivada EXCLUSIVAMENTE
 * de la fila persistida (el cliente nunca aporta userId/scopes/keyId).
 *
 * IDENTIDAD+FUTURO: política documentada (no conectada todavía) — cuando
 * llegue G3, si una petición trae sesión Y ServiceKey, prevalecerá la
 * ServiceKey (intención explícita de llamador máquina) con log de aviso;
 * la autorización de propiedad seguirá en getStatus/getActive.
 */

export const SERVICE_KEY_VERSION = "v1"
const SECRET_BYTES = 32
const PREFIX_BYTES = 6 // →12 hex
const SALT_BYTES = 16 // →32 hex
/** Ventana de coalescing de lastUsedAt (G2 §8): sin escrituras por polling. */
export const LAST_USED_WINDOW_MS = 60_000

const FULL_KEY_RE = /^gsk_(v\d+)_([0-9a-f]{12})_([0-9a-f]{64})$/

/** Identidad mínima y tipada. Todo campo procede de la fila de BD. */
export interface ServiceKeyIdentity {
  kind: "serviceKey"
  keyId: string
  userId: string
  scopes: string[]
  keyPrefix: string
}

export interface GeneratedServiceKey {
  /** ÚNICA aparición de la clave completa: respuesta de creación (no persistir). */
  key: string
  keyPrefix: string
  keyHash: string
}

/** sha256 de "salt:secret" — codificación inequívoca (hex no contiene ':'). */
export function hashSecret(salt: string, secret: string): string {
  return crypto.createHash("sha256").update(`${salt}:${secret}`, "utf8").digest("hex")
}

/** Generación criptográficamente segura (Fase4/§4-§5). */
export function generateServiceKey(): GeneratedServiceKey {
  const prefix = crypto.randomBytes(PREFIX_BYTES).toString("hex")
  const secret = crypto.randomBytes(SECRET_BYTES).toString("hex")
  const salt = crypto.randomBytes(SALT_BYTES).toString("hex")
  return {
    key: `gsk_${SERVICE_KEY_VERSION}_${prefix}_${secret}`,
    keyPrefix: `gsk_${SERVICE_KEY_VERSION}_${prefix}`,
    keyHash: `${salt}:${hashSecret(salt, secret)}`,
  }
}

function parseScopes(csv: string | null | undefined): string[] {
  if (!csv) return []
  return csv.split(",").map((s) => s.trim()).filter(Boolean)
}

/** Comparación en tiempo constante de dos hex del mismo tamaño (sin throw). */
function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"))
  } catch {
    return false
  }
}

/** ¿Corresponde tocar lastUsedAt? (ventana de60s; sin estado en memoria). */
export function shouldTouchLastUsed(lastUsedAt: Date | null | undefined): boolean {
  if (!lastUsedAt) return true
  return Date.now() - new Date(lastUsedAt).getTime() >= LAST_USED_WINDOW_MS
}

/**
 * Best-effort de lastUsedAt (§8): actualización CONDICIONAL en BD (sin estado
 * compartido en memoria) y jamás lanza — un error aquí NUNCA invalida una
 * autenticación correcta.
 */
export async function touchLastUsedAt(keyId: string): Promise<void> {
  try {
    const cutoff = new Date(Date.now() - LAST_USED_WINDOW_MS)
    await db.serviceKey.updateMany({
      where: { id: keyId, OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: cutoff } }] },
      data: { lastUsedAt: new Date() },
    })
  } catch {
    /* best-effort: se ignora */
  }
}

/**
 * Validación aislada (§6). Devuelve `null` ante CUALQUIER fallo sin
 * distinguir el motivo (sin oráculos). Nunca lanza. La identidad proviene
 * EXCLUSIVAMENTE de la fila persistida: `userId`, `scopes` y `keyId` jamás
 * se aceptan del cliente (único input = la clave presentada).
 */
export async function validateServiceKey(presented: unknown): Promise<ServiceKeyIdentity | null> {
  if (typeof presented !== "string") return null
  const m = FULL_KEY_RE.exec(presented)
  if (!m) return null // formato malformado (sin consulta a BD)
  const [, version, prefix12, secret] = m
  if (version !== SERVICE_KEY_VERSION) return null // versión desconocida
  const keyPrefix = `gsk_${version}_${prefix12}`
  let row: { id: string; userId: string; scopes: string; keyHash: string; keyPrefix: string; revokedAt: Date | null; expiresAt: Date | null; lastUsedAt: Date | null }
  try {
    const found = await db.serviceKey.findUnique({ where: { keyPrefix } })
    if (!found) return null // clave inexistente
    row = found
  } catch {
    return null // error de BD → sin identidad (fail-closed)
  }
  if (row.revokedAt) return null // revocada
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) return null // expirada
  const sep = row.keyHash.indexOf(":")
  if (sep <= 0 || sep === row.keyHash.length - 1) return null // almacenamiento corrupto
  const salt = row.keyHash.slice(0, sep)
  const expected = row.keyHash.slice(sep + 1)
  if (!timingSafeEqualHex(hashSecret(salt, secret), expected)) return null // secreto incorrecto
  const identity: ServiceKeyIdentity = {
    kind: "serviceKey",
    keyId: row.id,
    userId: row.userId, // SIEMPRE de la fila: nunca del cliente
    scopes: parseScopes(row.scopes),
    keyPrefix: row.keyPrefix,
  }
  // §8: coalescing en DOS capas — se omite la consulta si la marca es fresca
  // (sin amplificación por polling) y el WHERE condicional en BD protege
  // frente a carreras; el error es best-effort y jamás invalida la auth.
  if (shouldTouchLastUsed(row.lastUsedAt)) await touchLastUsedAt(row.id)
  return identity
}