import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * M3.5.21-FIX F4 — Cron de limpieza de AnalysisJob.
 * Cubre: PENDING cobrado, reembolso fallido conservado, ejecución repetida,
 * materialización de resultados persistidos y las cláusulas de seguridad del
 * borrado. DB/servicios mockeados; sin IA; sin producción; sin SkinAnalysis
 * (el mock no lo expone: cualquier uso reventaría el test).
 */

const m = vi.hoisted(() => ({
  analysisJob: { findMany: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  materializeFromJob: vi.fn(),
  refundJobUsage: vi.fn(),
  verifyCronSecret: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

vi.mock("@/lib/db", () => ({ db: { analysisJob: m.analysisJob } }))
vi.mock("@/lib/queue", () => ({ analysisQueue: { materializeFromJob: m.materializeFromJob } }))
vi.mock("@/lib/usage", () => ({ refundJobUsage: m.refundJobUsage }))
vi.mock("@/lib/cron-auth", () => ({ verifyCronSecret: m.verifyCronSecret }))
vi.mock("@/lib/logger", () => ({ logger: m.logger }))

import { POST } from "../route"

const req = () => new Request("http://localhost/api/cron/cleanup-analysis-jobs", { method: "POST" })

beforeEach(() => {
  vi.clearAllMocks()
  m.verifyCronSecret.mockReturnValue(true)
  m.analysisJob.findMany.mockResolvedValue([])
  m.analysisJob.updateMany.mockResolvedValue({ count: 1 })
  m.analysisJob.deleteMany.mockResolvedValue({ count: 0 })
  m.materializeFromJob.mockResolvedValue(undefined)
  m.refundJobUsage.mockResolvedValue({ refunded: true })
})

describe("cleanup-analysis-jobs — F4", () => {
  it("sin CRON_SECRET válido → 401 y no toca nada", async () => {
    m.verifyCronSecret.mockReturnValue(false)
    const res = await POST(req())
    expect(res.status).toBe(401)
    expect(m.analysisJob.deleteMany).not.toHaveBeenCalled()
    expect(m.refundJobUsage).not.toHaveBeenCalled()
  })

  it("F4 — PENDING abandonado >7d con cargo → FAILED terminal + reembolso ANTES de borrar", async () => {
    m.analysisJob.findMany
      .mockResolvedValueOnce([]) // paso0: nada que materializar
      .mockResolvedValueOnce([]) // paso1: sin FAILED antiguos
      .mockResolvedValueOnce([
        { id: "jP", userId: "u1", status: "PENDING", quotaRefundedAt: null, analysisId: null, result: null },
      ]) // paso2: abandonado
    m.analysisJob.deleteMany.mockResolvedValue({ count: 1 })
    const res = await POST(req())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ abandoned: 1, refunded: 1, refundPending: 0, deleted: 1 })
    // transición CONDICIONAL (nunca pisa un job que avanzó) y motivo claro
    const tr = m.analysisJob.updateMany.mock.calls[0][0]
    expect(tr.where).toMatchObject({ id: "jP", status: "PENDING" })
    expect(tr.data).toMatchObject({ status: "FAILED", leaseUntil: null, aiStartedAt: null })
    expect(tr.data.error).toContain("CLEANUP_ABANDONED")
    // el cargo se resuelve con el job YA en estado refundable
    expect(m.refundJobUsage).toHaveBeenCalledWith({ id: "jP", userId: "u1" })
    expect(m.refundJobUsage.mock.invocationCallOrder[0]).toBeGreaterThan(m.analysisJob.updateMany.mock.invocationCallOrder[0])
  })

  it("F4 — reembolso NO confirmado → refunded:false NO es éxito: el job se CONSERVA", async () => {
    m.analysisJob.findMany
      .mockResolvedValueOnce([]) // paso0
      .mockResolvedValueOnce([
        { id: "jF", userId: "u1", status: "FAILED", quotaRefundedAt: null, analysisId: null, result: null },
      ]) // paso1: FAILED con cargo sin resolver
      .mockResolvedValueOnce([]) // paso2
    m.refundJobUsage.mockResolvedValue({ refunded: false, reason: "error_db" })
    const res = await POST(req())
    const body = await res.json()
    expect(body.refunded).toBe(0)
    expect(body.refundPending).toBe(1) // nunca se cuenta como éxito
    expect(m.logger.error).toHaveBeenCalledTimes(1)
    // la cláusula de borrado exige la bandera (o entrega) para FAILED:
    const w = m.analysisJob.deleteMany.mock.calls[0][0].where
    expect(w.AND[0].OR).toContainEqual({ status: "FAILED", quotaRefundedAt: { not: null } })
    expect(w.AND[0].OR).toContainEqual({ status: "FAILED", analysisId: { not: null } })
    // y prohíbe borrar resultados pendientes de materializar
    expect(w.AND[1].OR).toContainEqual({ result: null })
    expect(w.AND[1].OR).toContainEqual({ analysisId: { not: null } })
  })

  it("F4 — ejecución repetida: la transición condicional evita el doble reembolso", async () => {
    const job = [{ id: "jR", userId: "u1", status: "PENDING", quotaRefundedAt: null, analysisId: null, result: null }]
    m.analysisJob.findMany
      .mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce(job) // run1
      .mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce(job) // run2 (stale read)
    m.analysisJob.updateMany
      .mockResolvedValueOnce({ count: 1 }) // run1: la transición gana
      .mockResolvedValueOnce({ count: 0 }) // run2: ya no es PENDING → no se toca
    await POST(req())
    await POST(req())
    expect(m.refundJobUsage).toHaveBeenCalledTimes(1) // UN reembolso en total
    expect(m.analysisJob.updateMany).toHaveBeenCalledTimes(2) // el2º intento fue un no-op
  })

  it("F4 — FAILED con resultado persistido → se MATERIALIZA (sin IA) en vez de perderlo", async () => {
    m.analysisJob.findMany
      .mockResolvedValueOnce([
        { id: "jM", userId: "u1", body: "{}", result: '{"skinType":"Mixta"}', status: "FAILED", quotaRefundedAt: null, analysisId: null },
      ]) // paso0
      .mockResolvedValueOnce([]) // paso1: ya no está FAILED
      .mockResolvedValueOnce([]) // paso2
    const res = await POST(req())
    const body = await res.json()
    expect(body.materialized).toBe(1)
    expect(m.materializeFromJob).toHaveBeenCalledWith({
      id: "jM", userId: "u1", body: "{}", result: '{"skinType":"Mixta"}',
    })
    expect(m.refundJobUsage).not.toHaveBeenCalled() // entregado → nada que reembolsar
  })

  it("N2 — materialización fallida → resultado conservado, job conservado y SIN reembolso automático", async () => {
    const failed = [{ id: "jM2", userId: "u1", body: null, result: "{}", status: "FAILED", quotaRefundedAt: null, analysisId: null }]
    m.analysisJob.findMany
      .mockResolvedValueOnce(failed) // paso0: intenta materializar…
      .mockResolvedValueOnce(failed) // …falló: sigue FAILED con resultado → prioridad de recuperación
      .mockResolvedValueOnce([]) // paso2
    m.materializeFromJob.mockRejectedValueOnce(new Error("DB caída"))
    const res = await POST(req())
    const body = await res.json()
    expect(body.materialized).toBe(0)
    expect(body.refunded).toBe(0)
    expect(body.refundPending).toBe(0) // N2: no es un fallo de reembolso: NO se intenta reembolsar
    expect(m.refundJobUsage).not.toHaveBeenCalled() // N2: cargo en espera de materialización
    expect(m.logger.error).toHaveBeenCalled() // el fallo de materialización queda registrado
    // el job sigue FAILED sin bandera → la cláusula de borrado lo CONSERVA
    expect(m.analysisJob.deleteMany).toHaveBeenCalledTimes(1)
  })

  it("F4 — FAILED ya entregado (analysisId) → sin reembolso (isRefundEligible lo excluye)", async () => {
    m.analysisJob.findMany
      .mockResolvedValueOnce([]) // paso0
      .mockResolvedValueOnce([
        { id: "jE", userId: "u1", status: "FAILED", quotaRefundedAt: null, analysisId: "an1", result: "{}" },
      ]) // paso1: entregado
      .mockResolvedValueOnce([]) // paso2
    await POST(req())
    expect(m.refundJobUsage).not.toHaveBeenCalled()
  })

  it("F4 — el borrado NUNCA incluye PROCESSING ni trabajos jóvenes (nunca SkinAnalysis)", async () => {
    await POST(req())
    const w = m.analysisJob.deleteMany.mock.calls[0][0].where
    expect(JSON.stringify(w.AND[0].OR)).not.toContain("PROCESSING") // activos intactos
    expect(JSON.stringify(w.AND[0].OR)).not.toContain("PENDING") // los vivos quedan para el paso2
    expect(w.createdAt.lt).toBeInstanceOf(Date) // >7d obligatorio
    expect(m.analysisJob.deleteMany).toHaveBeenCalledTimes(1) // una sola barrida por ejecución
  })

  // ── N1 — conservación del contexto (body) al materializar ──────────────

  it("N1 — PENDING antiguo con body válido: la materialización recibe el body ORIGINAL (clientId/concerns)", async () => {
    m.analysisJob.findMany
      .mockResolvedValueOnce([]) // paso0
      .mockResolvedValueOnce([]) // paso1
      .mockResolvedValueOnce([
        {
          id: "jPB", userId: "u1", status: "PENDING",
          body: '{"clientId":"c1","concerns":"acne"}',
          result: '{"skinType":"Mixta"}',
          quotaRefundedAt: null, analysisId: null,
        },
      ]) // paso2
    const res = await POST(req())
    const data = await res.json()
    expect(data.materialized).toBe(1)
    expect(m.materializeFromJob).toHaveBeenCalledWith({
      id: "jPB", userId: "u1",
      body: '{"clientId":"c1","concerns":"acne"}', // ← N1: body original, NUNCA null
      result: '{"skinType":"Mixta"}',
    })
    expect(m.refundJobUsage).not.toHaveBeenCalled() // entregado → N2: sin reembolso
    expect(m.analysisJob.updateMany).not.toHaveBeenCalled() // no transiciona si se entregó
  })

  it("N1 — PENDING con body null (legado): compatible, sin fabricar body sustituto", async () => {
    m.analysisJob.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { id: "jPN", userId: "u1", status: "PENDING", body: null, result: "{}", quotaRefundedAt: null, analysisId: null },
      ])
    const res = await POST(req())
    const data = await res.json()
    expect(data.materialized).toBe(1)
    expect(m.materializeFromJob).toHaveBeenCalledWith({ id: "jPN", userId: "u1", body: null, result: "{}" })
  })

  it("N1 — repetir el cleanup no duplica materializaciones (entregado ya no vuelve a entrar)", async () => {
    const job = [{ id: "jRep", userId: "u1", status: "PENDING", body: "{}", result: "{}", quotaRefundedAt: null, analysisId: null }]
    m.analysisJob.findMany
      .mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce(job) // run1
      .mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([]) // run2: ya no es PENDING
    await POST(req())
    await POST(req())
    expect(m.materializeFromJob).toHaveBeenCalledTimes(1) // una sola entrega (la unicidad real la da unique(jobId) en BD)
    expect(m.analysisJob.updateMany).not.toHaveBeenCalled() // jamás transicionó
    expect(m.refundJobUsage).not.toHaveBeenCalled()
  })

  // ── N2 — PENDING con resultado: recuperación antes que reembolso ───────

  it("N2 — PENDING con resultado cuya materialización falla → FAILED + resultado conservado + SIN reembolso", async () => {
    const job = [{ id: "jPR", userId: "u1", status: "PENDING", body: "{}", result: '{"x":1}', quotaRefundedAt: null, analysisId: null }]
    m.analysisJob.findMany
      .mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce(job) // run1
    m.materializeFromJob.mockRejectedValueOnce(new Error("DB caída"))
    const res = await POST(req())
    const data = await res.json()
    expect(data.materialized).toBe(0)
    expect(data.abandoned).toBe(1) // queda en FAILED terminal
    expect(data.refundPending).toBe(0) // N2: no se intenta reembolso (prioridad de recuperación)
    expect(m.refundJobUsage).not.toHaveBeenCalled()
    expect(m.analysisJob.updateMany.mock.calls[0][0].data.error).toContain("CLEANUP_ABANDONED")
    expect(m.logger.error).toHaveBeenCalled() // fallo de materialización registrado
    // y el resultado NO se borra: el job (FAILED sin bandera) queda fuera de la cláusula de borrado
    const w = m.analysisJob.deleteMany.mock.calls[0][0].where
    expect(JSON.stringify(w.AND[0].OR)).toContain("quotaRefundedAt") // exige bandera/entrega para FAILED
  })
})
