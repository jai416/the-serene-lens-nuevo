import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { ok, unauthorized, notFound, apiError, serverError } from "@/lib/api-response"
import { ErrorCodes } from "@/lib/error-codes"
import { checkRateLimit } from "@/lib/rate-limit"
import { getGuide } from "@/lib/user-guide"

/**
 * GET /api/user/guide — "tu siguiente paso".
 *
 * Devuelve el estado real del usuario (nº de análisis, plan, prueba, cuota,
 * último fallo) y 0–3 pasos accionables. La capa de decisión vive en
 * `@/lib/user-guide` (pura y testeable).
 *
 * Seguridad:
 *   - sesión obligatoria (401 sin ella);
 *   - solo se lee el estado del usuario de la sesión → no hay forma de pedir
 *     la guía de otro usuario (no acepta `userId` por query);
 *   - rate limit por usuario para no martillear la BD.
 */
export async function GET() {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user) return unauthorized()

    const { allowed } = await checkRateLimit(`guide:${session.user.id}`, 60, 60_000)
    if (!allowed) return apiError(ErrorCodes.RATE_LIMITED, undefined, 429)

    const guide = await getGuide(session.user.id)
    if (!guide) return notFound()

    return ok(guide)
  } catch (e) {
    return serverError(e)
  }
}
