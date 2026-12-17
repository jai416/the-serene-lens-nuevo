import { describe, it, expect, vi, beforeEach } from "vitest"

const { mockFindMany, mockCount, mockSession } = vi.hoisted(() => ({
  mockFindMany: vi.fn(),
  mockCount: vi.fn(),
  mockSession: vi.fn()
}))

vi.mock("next-auth", () => ({
  getServerSession: mockSession
}))

vi.mock("@/lib/db", () => ({
  db: {
    transferPayment: {
      findMany: mockFindMany,
      count: mockCount
    }
  }
}))

import { GET } from "@/app/api/admin/transfers/route"

function makeRequest(query = "") {
  return new Request(`https://the-serene-lens-nuevo.onrender.com/api/admin/transfers${query}`) as never
}

describe("GET /api/admin/transfers", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFindMany.mockResolvedValue([])
    mockCount.mockResolvedValue(0)
  })

  it("devuelve 401 sin sesión", async () => {
    mockSession.mockResolvedValue(null)
    const res = await GET(makeRequest())
    expect(res.status).toBe(401)
  })

  it("devuelve 403 para un usuario que no es ADMIN ni VALIDATOR", async () => {
    mockSession.mockResolvedValue({ user: { id: "u1", role: "USER" } })
    const res = await GET(makeRequest())
    expect(res.status).toBe(403)
    expect(mockFindMany).not.toHaveBeenCalled()
  })

  it("sin filtro devuelve todas las transferencias", async () => {
    mockSession.mockResolvedValue({ user: { id: "u1", role: "ADMIN" } })
    const res = await GET(makeRequest())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.transfers).toEqual([])
    expect(body.data.total).toBe(0)
    // Sin filtro: where vacío (no restringe por estado)
    expect(mockFindMany.mock.calls[0][0].where).toEqual({})
    expect(mockCount.mock.calls[0][0]).toEqual({ where: {} })
  })

  it("filtra por estado pending", async () => {
    mockSession.mockResolvedValue({ user: { id: "u1", role: "ADMIN" } })
    const res = await GET(makeRequest("?status=pending"))
    expect(res.status).toBe(200)
    expect(mockFindMany.mock.calls[0][0].where).toEqual({ status: "pending" })
    expect(mockCount.mock.calls[0][0]).toEqual({ where: { status: "pending" } })
  })

  it("acepta los cuatro estados del flujo", async () => {
    mockSession.mockResolvedValue({ user: { id: "u1", role: "ADMIN" } })
    for (const status of ["pending", "validated", "activated", "cancelled"]) {
      vi.clearAllMocks()
      mockFindMany.mockResolvedValue([])
      mockCount.mockResolvedValue(0)
      await GET(makeRequest(`?status=${status}`))
      expect(mockFindMany.mock.calls[0][0].where).toEqual({ status })
    }
  })

  it("ignora un estado no válido en lugar de romper la consulta", async () => {
    mockSession.mockResolvedValue({ user: { id: "u1", role: "VALIDATOR" } })
    const res = await GET(makeRequest("?status=inventado"))
    expect(res.status).toBe(200)
    expect(mockFindMany.mock.calls[0][0].where).toEqual({})
  })

  it("un VALIDATOR también puede listar", async () => {
    mockSession.mockResolvedValue({ user: { id: "u2", role: "VALIDATOR" } })
    const res = await GET(makeRequest())
    expect(res.status).toBe(200)
  })
})
