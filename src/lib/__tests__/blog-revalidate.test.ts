import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * Tests del helper de revalidación on-demand del blog.
 *
 * Contratan la semántica de Next.js 16:
 * - Path literal (`/blog`, `/blog/mi-post`) → sin parámetro `type`.
 * - Path con segmento dinámico (`/blog/[slug]`) → `type` OBLIGATORIO ("page").
 * - Slugs duplicados o vacíos no generan revalidaciones redundantes.
 */
const { mockRevalidatePath } = vi.hoisted(() => ({
  mockRevalidatePath: vi.fn()
}))

vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath
}))

import { revalidateBlogPaths } from "@/lib/blog-revalidate"

/** Llamadas a fichas concretas (excluye el patrón "/blog/[slug]"). */
function slugCalls(): string[] {
  return mockRevalidatePath.mock.calls
    .map((c) => c[0] as string)
    .filter((p) => p.startsWith("/blog/") && p !== "/blog/[slug]")
}

describe("revalidateBlogPaths", () => {
  beforeEach(() => {
    mockRevalidatePath.mockClear()
  })

  it("siempre revalida el listado /blog", () => {
    revalidateBlogPaths()
    expect(mockRevalidatePath).toHaveBeenCalledWith("/blog")
  })

  it("revalida la ficha de cada slug como path literal (sin 'type')", () => {
    revalidateBlogPaths(["post-uno"])
    expect(mockRevalidatePath).toHaveBeenCalledWith("/blog/post-uno")
    expect(mockRevalidatePath).not.toHaveBeenCalledWith("/blog/post-uno", "page")
  })

  it("revalida el patrón de fichas con type 'page' (obligatorio en rutas dinámicas)", () => {
    revalidateBlogPaths(["post-uno"])
    expect(mockRevalidatePath).toHaveBeenCalledWith("/blog/[slug]", "page")
  })

  it("deduplica slugs repetidos y normaliza espacios", () => {
    revalidateBlogPaths(["a", "a", " b "])
    expect(slugCalls()).toEqual(["/blog/a", "/blog/b"])
  })

  it("ignora slugs vacíos, nulos o no-string", () => {
    revalidateBlogPaths([null, undefined, "", "   ", 42 as unknown as string])
    expect(slugCalls()).toHaveLength(0)
  })

  it("revalida varias fichas a la vez", () => {
    revalidateBlogPaths(["uno", "dos", "tres"])
    expect(slugCalls()).toEqual(["/blog/uno", "/blog/dos", "/blog/tres"])
  })
})
