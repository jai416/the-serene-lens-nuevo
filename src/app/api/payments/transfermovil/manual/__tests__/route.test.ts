import { describe, it, expect, vi, beforeEach } from "vitest"

const { mockTransferFindUnique, mockTransferCreate, mockValidateCsrf, mockRateLimit, mockGetConfig, mockSession } =
  vi.hoisted(() => ({
    mockTransferFindUnique: vi.fn(),
    mockTransferCreate: vi.fn(),
    mockValidateCsrf: vi.fn(),
    mockRateLimit: vi.fn(),
    mockGetConfig: vi.fn(),
    mockSession: vi.fn()
  }))

vi.mock("@/lib/db", () => ({
  db: {
    transferPayment: { findUnique: mockTransferFindUnique, create: mockTransferCreate }
  }
}))

vi.mock("next-auth", () => ({
  getServerSession: mockSession
}))

vi.mock("@/lib/csrf-middleware", () => ({
  validateCsrf: mockValidateCsrf
}))

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: mockRateLimit
}))

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() }
}))

vi.mock("@/lib/transfer-payment", () => ({
  getTransferConfig: mockGetConfig
}))

vi.mock("@/lib/client-ip", () => ({
  getClientIp: () => "1.2.3.4"
}))

import { POST } from "../route"

const URL = "http://localhost/api/payments/transfermovil/manual"
const EMAIL = "cliente@correo.com"

function makeRequest(body: unknown) {
  return new Request(URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  })
}

describe("Transfermóvil manual payment API", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockValidateCsrf.mockReturnValue(true)
    mockRateLimit.mockResolvedValue({ allowed: true, remaining: 4 })
    mockGetConfig.mockReturnValue({ account: "ACC-123", holder: "SERENE LENS" })
    mockSession.mockResolvedValue({ user: { id: "u1", email: EMAIL } })
    mockTransferFindUnique.mockResolvedValue(null)
    mockTransferCreate.mockImplementation(async ({ data }: any) => ({
      id: "tp1",
      referenceCode: data.referenceCode,
      plan: data.plan,
      amount: data.amount,
      status: data.status
    }))
  })

  it("rechaza sin CSRF válido", async () => {
    mockValidateCsrf.mockReturnValue(false)
    const res = await POST(makeRequest({ referenceCode: "ABC123", plan: "PREMIUM", email: EMAIL }))
    expect(res.status).toBe(403)
  })

  it("exige sesión iniciada", async () => {
    mockSession.mockResolvedValue(null)
    const res = await POST(makeRequest({ referenceCode: "ABC123", plan: "PREMIUM", email: EMAIL }))
    expect(res.status).toBe(401)
    expect(mockTransferCreate).not.toHaveBeenCalled()
  })

  it("no acepta un correo distinto al de la cuenta", async () => {
    const res = await POST(makeRequest({ referenceCode: "ABC123", plan: "PREMIUM", email: "otro@correo.com" }))
    expect(res.status).toBe(400)
    expect(mockTransferCreate).not.toHaveBeenCalled()
  })

  it("rechaza con datos inválidos (email y referencia)", async () => {
    const res = await POST(makeRequest({ referenceCode: "x", plan: "PREMIUM", email: "no-es-un-email" }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.message.length).toBeGreaterThan(0)
  })

  it("rechaza un plan inexistente", async () => {
    const res = await POST(makeRequest({ referenceCode: "ABC123", plan: "PLAN_FANTASMA", email: EMAIL }))
    expect(res.status).toBe(400)
  })

  it("registra el pago como pending con el ID que puso el cliente", async () => {
    const res = await POST(makeRequest({ referenceCode: "abc-999", plan: "PREMIUM", email: EMAIL }))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data.status).toBe("pending")
    expect(body.data.alreadyRegistered).toBe(false)
    expect(mockTransferCreate).toHaveBeenCalledTimes(1)
    const arg = mockTransferCreate.mock.calls[0][0].data
    expect(arg.referenceCode).toBe("ABC-999") // normalizado a mayúsculas
    expect(arg.status).toBe("pending")
    expect(arg.userId).toBe("u1")
    expect(arg.plan).toBe("PREMIUM")
    expect(arg.amount).toBe(7.99) // USD del plan (el CUP se deriva del plan)
    expect(arg.transferAccount).toBe("ACC-123")
  })

  it("no duplica un pago pendiente que ya existe del mismo usuario", async () => {
    mockTransferFindUnique.mockResolvedValue({
      id: "tp1",
      referenceCode: "TRF-20260710-AB12CD",
      status: "pending",
      userId: "u1",
      plan: "PREMIUM",
      amount: 7.99
    })
    const res = await POST(makeRequest({ referenceCode: "TRF-20260710-AB12CD", plan: "PREMIUM", email: EMAIL }))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data.alreadyRegistered).toBe(true)
    expect(mockTransferCreate).not.toHaveBeenCalled()
  })

  it("no deja reclamar el pago de otra cuenta", async () => {
    mockTransferFindUnique.mockResolvedValue({
      id: "tp1",
      referenceCode: "TRF-20260710-AB12CD",
      status: "pending",
      userId: "otra-cuenta",
      plan: "PREMIUM",
      amount: 7.99
    })
    const res = await POST(makeRequest({ referenceCode: "TRF-20260710-AB12CD", plan: "PREMIUM", email: EMAIL }))
    expect(res.status).toBe(403)
    expect(mockTransferCreate).not.toHaveBeenCalled()
  })

  it("informa cuando el pago ya fue procesado", async () => {
    mockTransferFindUnique.mockResolvedValue({
      id: "tp1",
      referenceId: "TRF-20260710-AB12CD",
      referenceCode: "TRF-20260710-AB12CD",
      status: "activated",
      userId: "u1",
      plan: "PREMIUM",
      amount: 7.99
    })
    const res = await POST(makeRequest({ referenceCode: "TRF-20260710-AB12CD", plan: "PREMIUM", email: EMAIL }))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data.status).toBe("activated")
    expect(mockTransferCreate).not.toHaveBeenCalled()
  })

  it("exige que el plan coincida con el del pago existente", async () => {
    mockTransferFindUnique.mockResolvedValue({
      id: "tp1",
      referenceCode: "TRF-20260710-AB12CD",
      status: "pending",
      userId: "u1",
      plan: "PRO",
      amount: 9.99
    })
    const res = await POST(makeRequest({ referenceCode: "TRF-20260710-AB12CD", plan: "PREMIUM", email: EMAIL }))
    expect(res.status).toBe(400)
    expect(mockTransferCreate).not.toHaveBeenCalled()
  })

  it("aplica el límite de envíos por IP", async () => {
    mockRateLimit.mockResolvedValue({ allowed: false, remaining: 0 })
    const res = await POST(makeRequest({ referenceCode: "ABC123", plan: "PREMIUM", email: EMAIL }))
    expect(res.status).toBe(429)
    expect(mockTransferCreate).not.toHaveBeenCalled()
  })
})
