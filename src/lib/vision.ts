import { analyzeImageWithGemini, analyzeMultipleImagesWithGemini } from "@/lib/gemini-vision"

/**
 * FASE A — Adaptador único de visión.
 *
 * NVIDIA NIM se ELIMINÓ del flujo de fotografías reales: su API Trial Terms
 * (v.2025-09-19) restringe el endpoint gratuito a "testing and evaluation"
 * (§1.2/1.4), prohíbe subir datos personales como fotos faciales (§4.3) y
 * usa el contenido para mejorar productos sin opt-out (§3.3).
 *
 * Proveedor actual: Google Gemini (`gemini-3.5-flash-lite`), el mismo que ya
 * actuaba como fallback. La firma de opciones se conserva idéntica para no
 * romper a los llamadores (groq.ts, product-scanner, comparativas);
 * `temperature` se acepta pero NO se envía (parámetro deprecado).
 */
export async function analyzeImage(
  imageBase64: string,
  prompt: string,
  systemPrompt: string,
  options?: { maxTokens?: number; temperature?: number }
): Promise<any> {
  return analyzeImageWithGemini(imageBase64, prompt, systemPrompt, options)
}

export async function analyzeMultipleImages(
  imagesBase64: string[],
  prompt: string,
  systemPrompt: string,
  options?: { maxTokens?: number; temperature?: number }
): Promise<any> {
  return analyzeMultipleImagesWithGemini(imagesBase64, prompt, systemPrompt, options)
}
