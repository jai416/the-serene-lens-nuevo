import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * Reconciliación manual de pagos TropiPay ("botón de emergencia").
 *
 * Cuando el webhook se pierde, TropiPay NO ofrece consulta de estado: sólo el
 * administrador puede activar el plan tras confirmar en el panel de TropiPay
 * que el dinero entró. Por eso la ruta exige `confirmed: true` y deja rastro
 * en `AuditLog`.
 */
const m = vi.hoisted(() => ({
  mockSession: vi.fn(),
  mockRateLimit: vi.fn(),
  mockFindUnique: vi.fn(),
  mockFindFirst: vi.fn(),
  mockTransaction: vi.fn(),
  mockUserUpdate: vi.fn(),
  mockSubscriptionCreate: vi.fn(),
  mockAuditLogCreate: vi.fn(),
  mockActivate: vi.fn(),
  mockValidateCsrf: vi.fn(() => true)
}))

vi.mock("next-auth", () => ({ getServerSession: vi.fn(() => m.mockSession()) }))
vi.mock("@/lib/auth", () => ({ authOptions: {} }))
vi.mock("@/lib/csrf-middleware", () => ({ validateCsrf: vi.fn(() => m.mockValidateCsrf()) }))
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => m.mockRateLimit())
}))
vi.mock("@/lib/client-ip", () => ({ getClientIp: () => "203.0.113.9" }))
vi.mock("@/lib/db", () => ({
  db: {
    payment: {
      findUnique: m.mockFindUnique,
      findFirst: m.mockFindFirst
    },
    $transaction: m.mockTransaction
  }
}))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}))
vi.mock("@/lib/payment-claims", () => ({
  claimPaymentCompletion: vi.fn(),
  AlreadyActivatedError: class AlreadyActivatedError extends Error {}
}))
vi.mock("@/lib/webhook-log", () => ({
  recordWebhookEvent: vi.fn(),
  DuplicateWebhookError: class DuplicateWebhookError extends Error {}
}))
vi.mock("@/lib/tropipay-activation", () => ({
  activateTropipayPayment: m.mockActivate
}))

import { POST } from "@/app/api/admin/payments/reconcile-tropipay/route"
import { AlreadyActivatedError } from "@/lib/payment-claims"
import type { NextRequest } from "next/server"

function createRequest(body: unknown) {
  return new Request("http://localhost/api/admin/payments/reconcile-tropipay", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  }) as unknown as NextRequest
}

const ADMIN = { id: "admin_1", role: "ADMIN" }

const PAYMENT = {
  id: "pay_1",
  userId: "u1",
  provider: "tropipay",
  plan: "PREMIUM",
  amount: 7.35,
  currency: "EUR",
  status: "pending"
}

describe("POST /api/admin/payments/reconcile-tropipay", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.mockValidateCsrf.mockReturnValue(true)
    m.mockSession.mockResolvedValue({ user: ADMIN })
    m.mockRateLimit.mockResolvedValue({ allowed: true, remaining: 9 })
    m.mockFindUnique.mockResolvedValue(PAYMENT)
    m.mockFindFirst.mockResolvedValue(null)
    m.mockUserUpdate.mockResolvedValue({})
    m.mockSubscriptionCreate.mockResolvedValue({})
    m.mockAuditLogCreate.mockResolvedValue({})
    m.mockActivate.mockResolvedValue({ periodEnd: new Date("2026-01-17T00:00:00Z") })
    m.mockTransaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        user: { update: m.mockUserUpdate },
        subscription: { create: m.mockSubscriptionCreate },
        auditLog: { create: m.mockAuditLogCreate }
      })
    )
  })

  it("rechaza a un usuario que no es administrador (403)", async () => {
    m.mockSession.mockResolvedValue({ user: { id: "u1", role: "USER" } })
    const res = await POST(createRequest({ paymentId: "pay_1", confirmed: true }))
    expect(res.status).toBe(403)
    expect(m.mockActivate).not.toHaveBeenCalled()
  })

  it("exige sesión (401)", async () => {
    m.mockSession.mockResolvedValue(null)
    const res = await POST(createRequest({ paymentId: "pay_1", confirmed: true }))
    expect(res.status).toBe(401)
  })

  it("exige CSRF válido (403)", async () => {
    m.mockValidateCsrf.mockReturnValue(false)
    const res = await POST(createRequest({ paymentId: "pay_1", confirmed: true }))
    expect(res.status).toBe(403)
  })

  it("exige la confirmación explícita del administrador (400)", async () => {
    const res = await POST(createRequest({ paymentId: "pay_1" }))
    expect(res.status).toBe(400)
    expect(m.mockActivate).not.toHaveBeenCalled()
  })

  it("exige paymentId o reference (400)", async () => {
    const res = await POST(createRequest({ confirmed: true }))
    expect(res.status).toBe(400)
  })

  it("devuelve 404 si el pago no existe", async () => {
    m.mockFindUnique.mockResolvedValue(null)
    m.mockFindFirst.mockResolvedValue(null)
    const res = await POST(createRequest({ paymentId: "pay_x", confirmed: true }))
    expect(res.status).toBe(404)
  })

  it("rechaza un pago que no es de TropiPay (400)", async () => {
    m.mockFindUnique.mockResolvedValue({ ...PAYMENT, provider: "paypal" })
    const res = await POST(createRequest({ paymentId: "pay_1", confirmed: true }))
    expect(res.status).toBe(400)
    expect(m.mockActivate).not.toHaveBeenCalled()
  })

  it("es idempotente si el pago ya estaba completado", async () => {
    m.mockFindUnique.mockResolvedValue({ ...PAYMENT, status: "completed" })
    const res = await POST(createRequest({ paymentId: "pay_1", confirmed: true }))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.alreadyCompleted).toBe(true)
    expect(m.mockActivate).not.toHaveBeenCalled()
  })

  it("activa el plan y deja rastro en AuditLog", async () => {
    const res = await POST(createRequest({ paymentId: "pay_1", confirmed: true, note: "pagado en el panel" }))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.reconciled).toBe(true)
    expect(data.data.plan).toBe("PREMIUM")
    expect(m.mockActivate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        payment: expect.objectContaining({ id: "pay_1", userId: "u1", plan: "PREMIUM" }),
        eventType: "manual-reconcile:pay_1"
      })
    )
    expect(m.mockAuditLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: "admin_1",
          action: "payment.reconcile.tropipay",
          targetId: "pay_1"
        })
      })
    )
  })

  it("busca por reference cuando no hay paymentId", async () => {
    m.mockFindFirst.mockResolvedValue(PAYMENT)
    const res = await POST(createRequest({ reference: "pay_1", confirmed: true }))
    expect(res.status).toBe(200)
    expect(m.mockFindFirst).toHaveBeenCalledWith({
      where: { provider: "tropipay", remoteId: "pay_1" }
    })
  })

  it("responde alreadyCompleted si otro proceso activó el pago a la vez", async () => {
    m.mockActivate.mockRejectedValue(new AlreadyActivatedError())
    const res = await POST(createRequest({ paymentId: "pay_1", confirmed: true }))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.alreadyCompleted).toBe(true)
  })
})
