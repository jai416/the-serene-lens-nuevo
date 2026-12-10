import { logger } from "@/lib/logger"

/**
 * FASE A — Generación de TEXTO con Gemini (`gemini-3.5-flash-lite`).
 *
 * Se usa exclusivamente como fallback cuando Groq falla (timeout,4xx/5xx o
 * red) para no dejar al usuario sin respuesta. Mismo formato OpenAI de
 * mensajes de entrada; se traduce al formato de la GenerateContent API.
 *
 * Notas de compatibilidad con3.5-flash-lite (oficial):
 * - NO se envía `temperature` (deprecado: ignorado hoy,400 en el futuro).
 * - No se puede terminar el contenido con un turno `model` (→400): se
 *   eliminan los turnos finales de asistente con un warn.
 * - El rol `assistant` se mapea a `model`.
 */
const GEMINI_TEXT_URL =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
const GEMINI_TEXT_TIMEOUT_MS = 30_000

type ChatMessage = { role: string; content: string }

function extractJson(content: string): unknown {
  const clean = content.replace(/```json|```/g, "").trim()
  try {
    return JSON.parse(clean)
  } catch { /* fallback regex */ }
  const match = content.match(/\{[\s\S]*\}/)
  if (match) {
    try {
      return JSON.parse(match[0])
    } catch { /* no JSON */ }
  }
  throw new Error("No se pudo parsear la respuesta de Gemini")
}

export async function generateGeminiText(
  messages: ChatMessage[],
  options?: { system?: string; responseFormat?: "json"; maxTokens?: number; signal?: AbortSignal }
): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) throw new Error("No GEMINI_API_KEY configured")

  // System: options.system + cualquier mensaje de rol "system" del historial.
  const systemParts = [
    ...(options?.system ? [options.system] : []),
    ...messages.filter((m) => m.role === "system").map((m) => m.content),
  ].filter(Boolean)

  // Conversación: solo user/assistant; assistant → model.
  const conversation = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({ role: m.role === "assistant" ? "model" : "user", content: m.content }))

  // Gemini rechaza (400) contenidos que terminan con un turno "model".
  while (conversation.length > 0 && conversation[conversation.length - 1].role === "model") {
    logger.warn("Gemini fallback: dropped trailing assistant turn (API lo rechazaría)")
    conversation.pop()
  }
  if (conversation.length === 0) throw new Error("Gemini fallback: sin mensajes de conversación")

  const body: Record<string, unknown> = {
    contents: conversation.map((m) => ({ role: m.role, parts: [{ text: m.content }] })),
    generationConfig: { maxOutputTokens: options?.maxTokens ?? 4096 },
  }
  if (systemParts.length > 0) {
    body.system_instruction = { parts: [{ text: systemParts.join("\n\n") }] }
  }

  // La key viaja en la query (mismo patrón que gemini-vision); NUNCA se
  // registra la URL para no filtrar la clave.
  const res = await fetch(`${GEMINI_TEXT_URL}?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: options?.signal ?? AbortSignal.timeout(GEMINI_TEXT_TIMEOUT_MS),
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "unknown")
    logger.error("Gemini text fallback error", { status: res.status, body: text.slice(0, 500) })
    throw new Error(`Gemini text error ${res.status}`)
  }

  const data = await res.json()
  const parts: Array<{ text?: string; thought?: boolean }> =
    data?.candidates?.[0]?.content?.parts ?? []
  const content = parts
    .filter((p) => !p.thought && typeof p.text === "string")
    .map((p) => p.text)
    .join("")

  if (!content) throw new Error("Gemini returned empty response")

  if (options?.responseFormat === "json") {
    try {
      return JSON.stringify(extractJson(content))
    } catch {
      return content
    }
  }
  return content
}
