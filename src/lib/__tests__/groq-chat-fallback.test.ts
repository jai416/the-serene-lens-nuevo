import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

/**
 * FASE A — Fallback de texto: cuando Groq falla definitivamente, groqChat
 * delega en Gemini (gemini-3.5-flash-lite). Todo con fetch mockeado: sin
 * llamadas reales a ningún proveedor.
 */
const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }))

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import { groqChat, groqChatJSON } from "@/lib/groq-chat"
import { generateGeminiText } from "@/lib/gemini-text"

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response
}

function errorResponse(status: number, text: string): Response {
  return {
    ok: false,
    status,
    json: async () => ({}),
    text: async () => text,
  } as Response
}

function isGroq(url: unknown): boolean {
  return String(url).includes("api.groq.com")
}

function isGemini(url: unknown): boolean {
  return String(url).includes("generativelanguage.googleapis.com")
}

describe("groqChat — fallback a Gemini (FASE A)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.GEMINI_API_KEY = "fake-gemini-key"
    process.env.GROQ_API_KEY = "fake-groq-key"
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.GEMINI_API_KEY
    delete process.env.GROQ_API_KEY
  })

  it("Groq OK → no se invoca el fallback", async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (isGroq(url)) {
        return jsonResponse({ choices: [{ message: { content: "respuesta groq" } }] })
      }
      throw new Error("no debería llamarse a Gemini")
    })
    vi.stubGlobal("fetch", mockFetch)

    const out = await groqChat([{ role: "user", content: "hola" }])

    expect(out).toBe("respuesta groq")
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(isGroq(mockFetch.mock.calls[0][0])).toBe(true)
  })

  it("Groq devuelve413 (no reintentable) → fallback Gemini responde", async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (isGroq(url)) return errorResponse(413, "payload too large")
      if (isGemini(url)) {
        return jsonResponse({ candidates: [{ content: { parts: [{ text: "respuesta gemini" }] } }] })
      }
      throw new Error("URL inesperada")
    })
    vi.stubGlobal("fetch", mockFetch)

    const out = await groqChat([{ role: "user", content: "hola" }])

    expect(out).toBe("respuesta gemini")
    const urls = mockFetch.mock.calls.map((c) => String(c[0]))
    expect(urls.some(isGroq)).toBe(true)
    expect(urls.some(isGemini)).toBe(true)
  })

  it("Groq413 y Gemini también falla → se propaga el error ORIGINAL de Groq", async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (isGroq(url)) return errorResponse(413, "payload too large")
      if (isGemini(url)) return errorResponse(500, "gemini down")
      throw new Error("URL inesperada")
    })
    vi.stubGlobal("fetch", mockFetch)

    await expect(groqChat([{ role: "user", content: "hola" }])).rejects.toThrow(/413/)
  })

  it("fallback en modo JSON devuelve JSON parseable (groqChatJSON)", async () => {
    mockFetch.mockImplementation(async (url: string) => {
      if (isGroq(url)) return errorResponse(500, "groq down")
      if (isGemini(url)) {
        return jsonResponse({
          candidates: [{ content: { parts: [{ text: '```json\n{"ok":true,"n":7}\n```' }] } }],
        })
      }
      throw new Error("URL inesperada")
    })
    vi.stubGlobal("fetch", mockFetch)

    const out = await groqChatJSON([{ role: "user", content: "devuelve json" }])
    expect(out).toEqual({ ok: true, n: 7 })
  })

  it("sin GEMINI_API_KEY el fallback falla y se propaga el error de Groq", async () => {
    delete process.env.GEMINI_API_KEY
    mockFetch.mockImplementation(async (url: string) => {
      if (isGroq(url)) return errorResponse(413, "payload too large")
      throw new Error("no debe haber más llamadas")
    })
    vi.stubGlobal("fetch", mockFetch)

    await expect(groqChat([{ role: "user", content: "hola" }])).rejects.toThrow(/413/)
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })
})

describe("generateGeminiText — compatibilidad con gemini-3.5-flash-lite (FASE A)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.GEMINI_API_KEY = "fake-gemini-key"
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.GEMINI_API_KEY
  })

  it("NO envía temperature (deprecado) y mapea assistant→model, sin terminar en turno model", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ candidates: [{ content: { parts: [{ text: "ok" }] } }] })
    )
    vi.stubGlobal("fetch", mockFetch)

    const out = await generateGeminiText(
      [
        { role: "user", content: "pregunta" },
        { role: "assistant", content: "respuesta parcial" },
        { role: "user", content: "segunda pregunta" },
      ],
      { system: "Eres un asistente" }
    )

    expect(out).toBe("ok")
    const body = JSON.parse(String(mockFetch.mock.calls[0][1].body))
    expect(body.generationConfig.temperature).toBeUndefined()
    expect(body.system_instruction.parts[0].text).toBe("Eres un asistente")
    const roles = body.contents.map((c: { role: string }) => c.role)
    expect(roles).toEqual(["user", "model", "user"]) // assistant → model; NO termina en model
    // La key va en la query, jamás en el cuerpo
    expect(String(mockFetch.mock.calls[0][0])).toContain("key=fake-gemini-key")
    expect(String(mockFetch.mock.calls[0][1].body)).not.toContain("fake-gemini-key")
  })

  it("descarta un turno final de asistente (la API devolvería400)", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ candidates: [{ content: { parts: [{ text: "ok" }] } }] })
    )
    vi.stubGlobal("fetch", mockFetch)

    await generateGeminiText([
      { role: "user", content: "pregunta" },
      { role: "assistant", content: "respuesta final" },
    ])

    const body = JSON.parse(String(mockFetch.mock.calls[0][1].body))
    expect(body.contents).toHaveLength(1)
    expect(body.contents[0].role).toBe("user")
  })
})
