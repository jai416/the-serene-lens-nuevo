import { NextRequest } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { ok, error, serverError } from "@/lib/api-response"
import { analysisQueue } from "@/lib/queue"
import { logger } from "@/lib/logger"
import { validateServiceKey, type ServiceKeyIdentity } from "@/lib/service-key"

/**
 * M3.5.21 — Estado de un trabajo de análisis.
 *
 * SEGURIDAD (corrección de IDOR): el job solo es visible para SU dueño.
 * Un jobId inexistente y un jobId ajeno devuelven EXACTAMENTE el mismo404
 * (sin enumeración de identificadores). Nunca se exponen fotos ni datos de
 * otros usuarios.
 *
 * G4: además de sesión, acepta `Authorization: Bearer gsk_…` con scope
 * `analyze:read`; la identidad proviene SOLO del registro persistido y el
 * propietario sigue viajando a `getStatus(jobId, userId)` (mismo mecanismo
 * de ownership, mismo404 uniforme). Sin rate limit nuevo: se conserva la
 * paridad con el polling de sesión cada2,5 s (ver informe G4 §7).
 */
export async function GET(req: NextRequest) {
  try {
    // 1. AUTH — sesión (web) o ServiceKey (G4). x-api-key NO se admite aquí
    //    (solo se detecta para rechazar la ambigüedad ServiceKey + heredado).
    const session = await getServerSession(authOptions)
    const apiKey = req.headers.get("x-api-key")
    const authHeader = req.headers.get("authorization")
    const bearerToken = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null
    const hasSession = Boolean(session?.user?.id)
    const hasServiceKey = bearerToken !== null
    const hasLegacyKey = apiKey !== null

    // §3B — credenciales incompatibles: rechazo EXPLÍCITO, sin fallback, y
    // ANTES de validar (la validación no se ejecuta tras detectar ambigüedad)
    if (hasServiceKey && hasSession) return error("Credenciales ambiguas", 400)
    if (hasServiceKey && hasLegacyKey) return error("Credenciales ambiguas", 400)

    let userId: string
    let serviceIdentity: ServiceKeyIdentity | null = null

    if (hasServiceKey) {
      try {
        serviceIdentity = await validateServiceKey(bearerToken)
      } catch {
        serviceIdentity = null // fail-closed: un error interno jamás autentica
      }
      // inválida / malformada / revocada / expirada → misma respuesta genérica
      if (!serviceIdentity) return error("No autorizado", 401)
      // scope analyze:read (CSV persistido): comparación exacta; write NO concede lectura
      if (!serviceIdentity.scopes.includes("analyze:read")) return error("Permisos insuficientes", 403)
      userId = serviceIdentity.userId // SOLO del registro persistido (jamás del cliente)
      // auditoría ligera: solo metadatos de la clave, NUNCA el header ni el secreto
      logger.info("Queue status requested", {
        userId,
        serviceKeyId: serviceIdentity.keyId,
        serviceKeyPrefix: serviceIdentity.keyPrefix,
      })
    } else if (session?.user?.id) {
      userId = session.user.id // comportamiento de sesión intacto (sin CSRF en GET)
    } else {
      return error("No autorizado", 401)
    }

    const jobId = req.nextUrl.searchParams.get("jobId")
    if (!jobId) return error("jobId requerido", 400)

    const status = await analysisQueue.getStatus(jobId, userId)
    if (!status) return error("Trabajo no encontrado", 404) // mismo404: inexistente o ajeno

    return ok(status)
  } catch (e) {
    logger.error("queue-status error", { error: e instanceof Error ? e.message : String(e) })
    return serverError(e)
  }
}
