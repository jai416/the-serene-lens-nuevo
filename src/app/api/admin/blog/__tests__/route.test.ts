import { describe, it, expect, vi, beforeEach } from "vitest"
import type { NextRequest } from "next/server"

/**
 * Tests de la ruta de administración del blog (`/api/admin/blog`).
 *
 * Objetivo: la publicación/edición/borrado de un post debe invalidar el HTML
 * que sirve Next.js por ISR (`/blog` y `/blog/[slug]`), para que el post se vea
 * sin esperar al revalidate automático de 5 minutos.
 *
 * Antes, la ruta solo llamaba `revalidateTag("blog-posts")`, una etiqueta que
 * no estaba asociada a ninguna caché (`use cache` + `cacheTag` no se usan en
 * el blog) ⇒ no invalidaba nada.
 */
const {
  mockGetServerSession,
  mockValidateCsrf,
  mockCheckRateLimit,
  mockCreate,
  mockUpdate,
  mockDelete,
  mockFindUnique,
  mockRevalidatePath,
  mockRevalidateTag
} = vi.hoisted(() => ({
  mockGetServerSession: vi.fn(),
  mockValidateCsrf: vi.fn(),
  mockCheckRateLimit: vi.fn(),
  mockCreate: vi.fn(),
  mockUpdate: vi.fn(),
  mockDelete: vi.fn(),
  mockFindUnique: vi.fn(),
  mockRevalidatePath: vi.fn(),
  mockRevalidateTag: vi.fn()
}))

vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/csrf-middleware", () => ({ validateCsrf: mockValidateCsrf }))
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: mockCheckRateLimit }))
vi.mock("@/lib/db", () => ({
  db: {
    blogPost: {
      create: mockCreate,
      update: mockUpdate,
      delete: mockDelete,
      findUnique: mockFindUnique
    }
  }
}))
vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
  revalidateTag: mockRevalidateTag
}))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() }
}))
vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }))

import { POST, PUT, DELETE } from "@/app/api/admin/blog/route"

const ADMIN = { user: { id: "admin-1", email: "admin@test.com", role: "ADMIN" } }

function request(method: string, body: unknown) {
  return new Request("http://localhost/api/admin/blog", {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  }) as unknown as NextRequest
}

const VALID_POST = {
  title: "Rutina de skincare",
  slug: "rutina-skincare",
  excerpt: "Resumen del post",
  content: "Contenido del post",
  category: "cuidado-basico"
}

beforeEach(() => {
  vi.clearAllMocks()
  mockGetServerSession.mockResolvedValue(ADMIN)
  mockValidateCsrf.mockReturnValue(true)
  mockCheckRateLimit.mockResolvedValue({ allowed: true, remaining: 29 })
  mockCreate.mockResolvedValue({ id: "post-1", slug: "rutina-skincare" })
  mockUpdate.mockResolvedValue({ id: "post-1", slug: "rutina-skincare" })
  mockDelete.mockResolvedValue({ slug: "rutina-skincare" })
  mockFindUnique.mockResolvedValue({ slug: "rutina-skincare" })
})

describe("POST /api/admin/blog — creación", () => {
  it("invalida el listado y la ficha del post recién creado", async () => {
    const res = await POST(request("POST", VALID_POST))
    expect(res.status).toBe(200)
    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(mockRevalidatePath).toHaveBeenCalledWith("/blog")
    expect(mockRevalidatePath).toHaveBeenCalledWith("/blog/rutina-skincare")
    expect(mockRevalidatePath).toHaveBeenCalledWith("/blog/[slug]", "page")
  })

  it("no invalida nada si no hay sesión de admin", async () => {
    mockGetServerSession.mockResolvedValue(null)
    const res = await POST(request("POST", VALID_POST))
    expect(res.status).toBe(401)
    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it("no invalida nada si el rol no es ADMIN", async () => {
    mockGetServerSession.mockResolvedValue({ user: { id: "u-1", role: "USER" } })
    const res = await POST(request("POST", VALID_POST))
    expect(res.status).toBe(401)
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it("no invalida nada si el CSRF es inválido", async () => {
    mockValidateCsrf.mockReturnValue(false)
    const res = await POST(request("POST", VALID_POST))
    expect(res.status).toBe(403)
    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it("no invalida nada si el payload es inválido", async () => {
    const res = await POST(request("POST", { title: "sin slug" }))
    expect(res.status).toBe(400)
    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })
})

describe("PUT /api/admin/blog — edición", () => {
  it("invalida la ficha del post editado", async () => {
    const res = await PUT(request("PUT", { id: "post-1", title: "Nuevo título" }))
    expect(res.status).toBe(200)
    expect(mockRevalidatePath).toHaveBeenCalledWith("/blog")
    expect(mockRevalidatePath).toHaveBeenCalledWith("/blog/rutina-skincare")
  })

  it("invalida también el slug ANTERIOR cuando el post se renombra", async () => {
    mockFindUnique.mockResolvedValue({ slug: "slug-antiguo" })
    mockUpdate.mockResolvedValue({ id: "post-1", slug: "slug-nuevo" })

    const res = await PUT(request("PUT", { id: "post-1", slug: "slug-nuevo" }))
    expect(res.status).toBe(200)
    expect(mockRevalidatePath).toHaveBeenCalledWith("/blog/slug-nuevo")
    expect(mockRevalidatePath).toHaveBeenCalledWith("/blog/slug-antiguo")
  })

  it("lee el slug anterior ANTES de actualizar en la BD", async () => {
    const order: string[] = []
    mockFindUnique.mockImplementation(async () => {
      order.push("findUnique")
      return { slug: "rutina-skincare" }
    })
    mockUpdate.mockImplementation(async () => {
      order.push("update")
      return { id: "post-1", slug: "rutina-skincare" }
    })

    await PUT(request("PUT", { id: "post-1", title: "Nuevo título" }))
    expect(order).toEqual(["findUnique", "update"])
  })

  it("no invalida nada sin sesión de admin", async () => {
    mockGetServerSession.mockResolvedValue(null)
    const res = await PUT(request("PUT", { id: "post-1", title: "Nuevo título" }))
    expect(res.status).toBe(401)
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })
})

describe("DELETE /api/admin/blog — borrado", () => {
  it("invalida la ficha del post borrado", async () => {
    const res = await DELETE(request("DELETE", { id: "post-1" }))
    expect(res.status).toBe(200)
    expect(mockDelete).toHaveBeenCalledWith({
      where: { id: "post-1" },
      select: { slug: true }
    })
    expect(mockRevalidatePath).toHaveBeenCalledWith("/blog")
    expect(mockRevalidatePath).toHaveBeenCalledWith("/blog/rutina-skincare")
  })

  it("no invalida nada sin sesión de admin", async () => {
    mockGetServerSession.mockResolvedValue(null)
    const res = await DELETE(request("DELETE", { id: "post-1" }))
    expect(res.status).toBe(401)
    expect(mockDelete).not.toHaveBeenCalled()
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })
})
