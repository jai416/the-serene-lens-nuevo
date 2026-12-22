import { ok, error } from "@/lib/api-response"
import { verifyCronSecret } from "@/lib/cron-auth"

// Node runtime: `verifyCronSecret` usa `crypto.timingSafeEqual` (node:crypto),
// igual que los demás crons; edge no lo soporta.
export const runtime = "nodejs"

export async function GET(req: Request) {
  if (!verifyCronSecret(req)) {
    return error("Unauthorized", 401)
  }

  return ok({
    status: "ok",
    timestamp: new Date().toISOString(),
    message: "Keep-alive ping received"
  })
}
