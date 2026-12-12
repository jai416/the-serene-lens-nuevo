import { describe, it, expect } from "vitest"

import { GET } from "@/app/api/csrf/route"

describe("GET /api/csrf", () => {
  it("emite un token CSRF de 64 hex cuando el visitante no lo tiene", async () => {
    const res = await GET(new Request("https://x.test/api/csrf"))
    expect(res.status).toBe(200)

    const setCookie = res.headers.get("set-cookie") || ""
    expect(setCookie).toContain("csrf-token=")
    expect(setCookie).toContain("SameSite=Strict")
    const token = setCookie.match(/csrf-token=([0-9a-f]+)/)?.[1]
    expect(token).toMatch(/^[0-9a-f]{64}$/)
  })

  it("no pisa un token existente (respeta el del visitante)", async () => {
    const existing = "a".repeat(64)
    const res = await GET(new Request("https://x.test/api/csrf", { headers: { cookie: `csrf-token=${existing}` } }))
    expect(res.status).toBe(200)
    expect(res.headers.get("set-cookie")).toBeNull()
  })

  it("no se cachea", async () => {
    const res = await GET(new Request("https://x.test/api/csrf"))
    expect(res.headers.get("cache-control")).toBe("no-store")
  })
})
