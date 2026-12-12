import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

import { checkPayPalDeep, paypalEnvironment } from "@/lib/paypal-health"

const FAKE_SECRET = "deep-check-secret-do-not-leak"
const FAKE_TOKEN = "deep-check-access-token-do-not-leak"
const FAKE_CLIENT_ID = "deep-check-client-id"

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  })
}

describe("checkPayPalDeep — chequeo profundo de PayPal (Fase B)", () => {
  let saved: Record<string, string | undefined>

  beforeEach(() => {
    saved = {
      PAYPAL_CLIENT_ID: process.env.PAYPAL_CLIENT_ID,
      PAYPAL_CLIENT_SECRET: process.env.PAYPAL_CLIENT_SECRET,
      PAYPAL_API_URL: process.env.PAYPAL_API_URL
    }
    process.env.PAYPAL_CLIENT_ID = FAKE_CLIENT_ID
    process.env.PAYPAL_CLIENT_SECRET = FAKE_SECRET
    process.env.PAYPAL_API_URL = "https://api-m.sandbox.paypal.com"
  })

  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  it("token válido + sonda 404 → alcanzable, credenciales válidas y API operativa", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const u = String(url)
      if (u.endsWith("/v1/oauth2/token")) {
        return jsonResponse(200, { access_token: FAKE_TOKEN, token_type: "Bearer" })
      }
      return jsonResponse(404, { name: "RESOURCE_NOT_FOUND" })
    }) as unknown as typeof fetch

    const result = await checkPayPalDeep({ fetchImpl })

    expect(result.reachable).toBe(true)
    expect(result.credentials_valid).toBe(true)
    expect(result.api_reachable).toBe(true)
    expect(result.api_authorized).toBe(true)
    expect(result.environment).toBe("sandbox")
    expect(result.error).toBeUndefined()
  })

  it("PayPal responde 401 al token → alcanzable pero credenciales inválidas", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(401, { error: "invalid_client" })) as unknown as typeof fetch

    const result = await checkPayPalDeep({ fetchImpl })

    expect(result.reachable).toBe(true)
    expect(result.credentials_valid).toBe(false)
    expect(result.api_reachable).toBe(false)
    expect(result.error).toBe("http_401")
  })

  it("bloqueo del edge (HTML 403, p.ej. por IP/región) → NO alcanzable, no 'credenciales inválidas'", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response("<html><body>403 Forbidden</body></html>", {
          status: 403,
          headers: { "Content-Type": "text/html; charset=UTF-8" }
        })
    ) as unknown as typeof fetch

    const result = await checkPayPalDeep({ fetchImpl })

    // Clave: un 403 de CDN no es un problema de credenciales.
    expect(result.reachable).toBe(false)
    expect(result.credentials_valid).toBe(false)
    expect(result.error).toBe("edge_block_http_403")
  })

  it("error de red (bloqueo por IP/región) → NO alcanzable, sin falsos positivos", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("fetch failed")
    }) as unknown as typeof fetch

    const result = await checkPayPalDeep({ fetchImpl })

    expect(result.reachable).toBe(false)
    expect(result.credentials_valid).toBe(false)
    expect(result.api_reachable).toBe(false)
    expect(result.error).toBe("network_error")
  })

  it("token emitido pero la API de órdenes devuelve 401 → api_authorized=false", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const u = String(url)
      if (u.endsWith("/v1/oauth2/token")) {
        return jsonResponse(200, { access_token: FAKE_TOKEN })
      }
      return jsonResponse(401, { name: "UNAUTHORIZED" })
    }) as unknown as typeof fetch

    const result = await checkPayPalDeep({ fetchImpl })

    expect(result.credentials_valid).toBe(true)
    expect(result.api_reachable).toBe(true)
    expect(result.api_authorized).toBe(false)
    expect(result.error).toBe("unauthorized")
  })

  it("sin credenciales configuradas → not_configured sin tocar la red", async () => {
    delete process.env.PAYPAL_CLIENT_SECRET
    const fetchImpl = vi.fn() as unknown as typeof fetch

    const result = await checkPayPalDeep({ fetchImpl })

    expect(result.error).toBe("not_configured")
    expect(result.reachable).toBe(false)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it("sin PAYPAL_API_URL el entorno por defecto es live", () => {
    delete process.env.PAYPAL_API_URL
    expect(paypalEnvironment()).toBe("live")
  })

  it("NO expone token, client id ni secret en el resultado", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const u = String(url)
      if (u.endsWith("/v1/oauth2/token")) {
        return jsonResponse(200, { access_token: FAKE_TOKEN })
      }
      return jsonResponse(404, { name: "RESOURCE_NOT_FOUND" })
    }) as unknown as typeof fetch

    const result = await checkPayPalDeep({ fetchImpl })
    const text = JSON.stringify(result)

    expect(text).not.toContain(FAKE_TOKEN)
    expect(text).not.toContain(FAKE_SECRET)
    expect(text).not.toContain(FAKE_CLIENT_ID)
  })
})
