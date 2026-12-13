import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * M3.5.23 · Cron `subscription-expiring`.
 *
 * Casos críticos:
 *  - sin `CRON_SECRET` no crea nada (401).
 *  - avisa 3 días antes del vencimiento y NO antes de tiempo ni después.
 *  - NO duplica: el mismo período (mismo plan + misma fecha de fin) genera
 *    el mismo título ⇒ la segunda pasada no crea otra notificación.
 *  - solo `active`: una suscripción cancelada no genera aviso (el usuario ya
 *    sabe que su acceso termina).
 *  - un fallo de la BD no revienta el cron (500 controlado).
 */
const {
  mockSubFindMany,
  mockNotifFindFirst,
  mockNotifCreate,
  mockCreateWebNotification,
  mockVerifyCronSecret,
  mockRedisSet
} = vi.hoisted(() => ({
  mockSubFindMany: vi.fn(),
  mockNotifFindFirst: vi.fn(),
  mockNotifCreate: vi.fn(),
  mockCreateWebNotification: vi.fn(),
  mockVerifyCronSecret: vi.fn(),
  mockRedisSet: vi.fn()
}))

vi.mock("@/lib/cron-auth", () => ({ verifyCronSecret: mockVerifyCronSecret }))
vi.mock("@/lib/db", () => ({
  db: {
    subscription: { findMany: mockSubFindMany },
    notification: { findFirst: mockNotifFindFirst, create: mockNotifCreate }
  }
}))
vi.mock("@/lib/notifications", () => ({
  createWebNotification: mockCreateWebNotification
}))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() }
}))
vi.mock("@/lib/redis", () => ({ redisSet: mockRedisSet }))

import { POST, GET } from "@/app/api/cron/subscription-expiring/route"

const DAY = 24 * 60 * 60 * 1000

function createRequest() {
  return new Request("http://localhost/api/cron/subscription-expiring", {
    method: "POST"
  }) as any
}

function subIn(days: number, overrides: Record<string, unknown> = {}) {
  return {
    id: "sub_1",
    userId: "user_1",
    plan: "PRO",
    currentPeriodEnd: new Date(Date.now() + days * DAY),
    ...overrides
  }
}

describe("cron subscription-expiring", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useRealTimers()
    mockVerifyCronSecret.mockReturnValue(true)
    mockSubFindMany.mockResolvedValue([])
    mockNotifFindFirst.mockResolvedValue(null)
    mockCreateWebNotification.mockResolvedValue({ id: "n1" })
  })

  it("rechaza peticiones sin secreto (401) y no toca la BD", async () => {
    mockVerifyCronSecret.mockReturnValue(false)
    const res = await POST(createRequest())
    expect(res.status).toBe(401)
    expect(mockSubFindMany).not.toHaveBeenCalled()
    expect(mockCreateWebNotification).not.toHaveBeenCalled()
  })

  it("crea la notificación 3 días antes del vencimiento", async () => {
    mockSubFindMany.mockResolvedValue([subIn(2)])
    const res = await POST(createRequest())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.notified).toBe(1)
    expect(data.scanned).toBe(1)
    expect(mockCreateWebNotification).toHaveBeenCalledTimes(1)
    const [userId, title, message, link] = mockCreateWebNotification.mock.calls[0]
    expect(userId).toBe("user_1")
    expect(title).toContain("PRO")
    expect(message).toContain("No hay renovación automática")
    expect(link).toBe("/pricing")
  })

  it("filtra en BD por ventana de 3 días y por status active", async () => {
    mockSubFindMany.mockResolvedValue([])
    await POST(createRequest())
    const where = mockSubFindMany.mock.calls[0][0].where
    expect(where.status).toBe("active")
    expect(where.currentPeriodEnd.gte).toBeInstanceOf(Date)
    expect(where.currentPeriodEnd.lte).toBeInstanceOf(Date)
    const windowDays = (where.currentPeriodEnd.lte.getTime() - where.currentPeriodEnd.gte.getTime()) / DAY
    expect(windowDays).toBeCloseTo(3, 5)
  })

  it("no duplica: si ya existe el aviso del mismo período, no crea otro", async () => {
    mockSubFindMany.mockResolvedValue([subIn(1)])
    mockNotifFindFirst.mockResolvedValue({ id: "n_previa" })
    const res = await POST(createRequest())
    const data = await res.json()
    expect(data.notified).toBe(0)
    expect(data.skipped).toBe(1)
    expect(mockCreateWebNotification).not.toHaveBeenCalled()
  })

  it("deduplica por usuario + título (el título lleva la fecha de fin)", async () => {
    mockSubFindMany.mockResolvedValue([subIn(1)])
    await POST(createRequest())
    const where = mockNotifFindFirst.mock.calls[0][0].where
    expect(where.userId).toBe("user_1")
    expect(where.title).toContain("vence el")
  })

  it("no avisa si la suscripción ya caducó o está fuera de la ventana", async () => {
    mockSubFindMany.mockResolvedValue([subIn(-1), subIn(20)])
    const res = await POST(createRequest())
    const data = await res.json()
    expect(data.notified).toBe(0)
    expect(data.skipped).toBe(2)
    expect(mockCreateWebNotification).not.toHaveBeenCalled()
  })

  it("un fallo al notificar una suscripción no aborta el lote", async () => {
    mockSubFindMany.mockResolvedValue([subIn(2), subIn(1, { id: "sub_2", userId: "user_2" })])
    mockCreateWebNotification.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce({ id: "n2" })
    const res = await POST(createRequest())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.notified).toBe(1)
    expect(data.skipped).toBe(1)
  })

  it("devuelve 500 controlado si la BD falla", async () => {
    mockSubFindMany.mockRejectedValue(new Error("db down"))
    const res = await POST(createRequest())
    expect(res.status).toBe(500)
    const data = await res.json()
    expect(data.error).toBeTruthy()
  })

  it("también responde por GET (los cron jobs de Render llaman por GET)", async () => {
    mockSubFindMany.mockResolvedValue([subIn(2)])
    const res = await GET(createRequest())
    expect(res.status).toBe(200)
    expect(mockCreateWebNotification).toHaveBeenCalledTimes(1)
  })
})
