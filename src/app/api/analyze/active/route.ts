import { NextRequest } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { ok, error, serverError } from "@/lib/api-response"
import { analysisQueue } from "@/lib/queue"
import { logger } from "@/lib/logger"
import { validateServiceKey, type ServiceKeyIdentity } from "@/lib/service-key"

/**
 * M3.5.21 — Trabajo reciente del USUARIO AUTENTICADO (nunca ajeno).
 *
 * Uso: restaurar la UI tras recargar/reabrir la página ("reapertura"):
 * devuelve el último trabajo propio de los últimos30 minutos con su
 * `analysisId` cuando está COMPLETED, para navegar al resultado sin
 * volver a llamar a la IA.
 *
 * G4: además de sesión, acepta `Authorization: Bearer gsk_…` con scope
 * `analyze:read`; el propietario es SOLO `identity.userId` (o el de la
 * sesión) y viaja a `getActive(userId)` — nunca se acepta un userId del
 * cliente. Sin rate limit nuevo (paridad con el polling de2,5 s; G4 §7).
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
      logger.info("Active job requested", {
        userId,
        serviceKeyId: serviceIdentity.keyId,
        serviceKeyPrefix: serviceIdentity.keyPrefix,
      })
    } else if (session?.user?.id) {
      userId = session.user.id // comportamiento de sesión intacto
    } else {
      return error("No autorizado", 401)
    }

    const job = await analysisQueue.getActive(userId)
    if (!job) return error("Sin trabajos recientes", 404)

    return ok(job)
  } catch (e) {
    logger.error("analyze active error", { error: e instanceof Error ? e.message : String(e) })
    return serverError(e)
  }
}
