import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * Tests del cron de generación SEO (`/api/cron/generate-seo`).
 *
 * El cron escribe el post directamente en la BD (fuera de la ruta de admin),
 * así que también necesita invalidar el HTML ISR del blog; si no, el artículo
 * tarda hasta 5 minutos en aparecer.
 */
const { mockGenerateAndSaveArticle, mockVerifyCronSecret, mockRevalidatePath, mockRevalidateTag } = vi.hoisted(() => ({
  mockGenerateAndSaveArticle: vi.fn(),
  mockVerifyCronSecret: vi.fn(),
  mockRevalidatePath: vi.fn(),
  mockRevalidateTag: vi.fn()
}))

vi.mock("@/lib/services/seo-generator", () => ({
  generateAndSaveArticle: mockGenerateAndSaveArticle
}))
vi.mock("@/lib/cron-auth", () => ({ verifyCronSecret: mockVerifyCronSecret }))
vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
  revalidateTag: mockRevalidateTag
}))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() }
}))
vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }))

import { POST } from "@/app/api/cron/generate-seo/route"

beforeEach(() => {
  vi.clearAllMocks()
  mockVerifyCronSecret.mockReturnValue(true)
  mockGenerateAndSaveArticle.mockResolvedValue({ id: "post-seo", slug: "skincare-verano" })
})

describe("POST /api/cron/generate-seo", () => {
  it("invalida el listado y la ficha del artículo generado", async () => {
    const res = await POST(new Request("http://localhost/api/cron/generate-seo", { method: "POST" }))
    expect(res.status).toBe(200)
    expect(mockRevalidatePath).toHaveBeenCalledWith("/blog")
    expect(mockRevalidatePath).toHaveBeenCalledWith("/blog/skincare-verano")
    expect(mockRevalidatePath).toHaveBeenCalledWith("/blog/[slug]", "page")
  })

  it("no invalida nada si el secreto del cron es inválido", async () => {
    mockVerifyCronSecret.mockReturnValue(false)
    const res = await POST(new Request("http://localhost/api/cron/generate-seo", { method: "POST" }))
    expect(res.status).toBe(401)
    expect(mockGenerateAndSaveArticle).not.toHaveBeenCalled()
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it("no invalida nada si no quedan keywords (no se creó ningún post)", async () => {
    mockGenerateAndSaveArticle.mockResolvedValue(null)
    const res = await POST(new Request("http://localhost/api/cron/generate-seo", { method: "POST" }))
    expect(res.status).toBe(200)
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })
})
