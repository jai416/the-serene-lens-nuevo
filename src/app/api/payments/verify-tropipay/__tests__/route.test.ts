import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * TropiPay — confirmación desde la página de éxito (`/pricing/success?provider=tropipay&token=`).
 * La ruta es de SOLO LECTURA: informa si el webhook ya activó el pago. Nunca activa un plan.
 */
const m = vi.hoisted(() => ({
  mockSession: vi.fn(),
  mockRateLimit: vi.fn(),
  mockFindUnique: vi.fn()
}))

vi.mock("next-auth", () => ({ getServerSession: vi.fn(() => m.mockSession()) }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/csrf-middleware", () => ({ validateCsrf: vi.fn(() => true) }))
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn(async () => m.mockRateLimit()) }))
vi.mock("@/lib/db", () => ({
  db: {
    payment: { findUnique: m.mockFindUnique }
  }
}))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}))

import { POST } from "@/app/api/payments/verify-tropipay/route"
import type { NextRequest } from "next/server"

function createRequest(body: unknown) {
  return new Request("http://localhost/api/payments/verify-tropipay", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  }) as unknown as NextRequest
}

const PAYMENT = {
  id: "pay_1",
  userId: "u1",
  provider: "tropipay",
  plan: "PREMIUM",
  status: "pending",
  user: { id: "u1" }
}

describe("POST /api/payments/verify-tropipay", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.mockSession.mockResolvedValue({ user: { id: "u1", role: "USER" } })
    m.mockRateLimit.mockResolvedValue({ allowed: true, remaining: 9 })
    m.mockFindUnique.mockResolvedValue(PAYMENT)
  })

  it("confirma cuando el webhook ya completó el pago", async () => {
    m.mockFindUnique.mockResolvedValue({ ...PAYMENT, status: "completed" })
    const res = await POST(createRequest({ paymentId: "pay_1" }))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.completed).toBe(true)
    expect(data.data.alreadyCompleted).toBe(true)
  })

  it("informa pendiente sin activar nada si el webhook todavía no llegó", async () => {
    const res = await POST(createRequest({ paymentId: "pay_1" }))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.completed).toBe(false)
    expect(data.data.status).toBe("pending")
  })

  it("rechaza a un usuario que no es el dueño del pago", async () => {
    m.mockFindUnique.mockResolvedValue({ ...PAYMENT, userId: "otro" })
    const res = await POST(createRequest({ paymentId: "pay_1" }))
    const data = await res.json()
    expect(res.status).toBe(403)
    expect(data.error.message).toBe("No autorizado")
  })

  it("permite a un ADMIN consultar el pago de otro usuario", async () => {
    m.mockSession.mockResolvedValue({ user: { id: "admin1", role: "ADMIN" } })
    m.mockFindUnique.mockResolvedValue({ ...PAYMENT, userId: "otro", status: "completed" })
    const res = await POST(createRequest({ paymentId: "pay_1" }))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.completed).toBe(true)
  })

  it("devuelve 404 si el pago no existe", async () => {
    m.mockFindUnique.mockResolvedValue(null)
    const res = await POST(createRequest({ paymentId: "no_existe" }))
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(data.error.message).toBe("Pago no encontrado")
  })

  it("devuelve 404 si el pago no es de TropiPay", async () => {
    m.mockFindUnique.mockResolvedValue({ ...PAYMENT, provider: "paypal" })
    const res = await POST(createRequest({ paymentId: "pay_1" }))
    expect(res.status).toBe(404)
  })

  it("exige paymentId", async () => {
    const res = await POST(createRequest({}))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error.message).toBe("paymentId requerido")
  })

  it("exige sesión", async () => {
    m.mockSession.mockResolvedValue(null)
    const res = await POST(createRequest({ paymentId: "pay_1" }))
    expect(res.status).toBe(401)
  })
})
