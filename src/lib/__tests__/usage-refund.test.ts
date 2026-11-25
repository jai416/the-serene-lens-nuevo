import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * M3.5.21-FIX — Reembolso IDEMPOTENTE de cuota (usage.refundJobUsage).
 * F6: el resultado refleja el EFECTO REAL en BD (count===0 → sin_efecto;
 * plan ilimitado legado → jamás refunded:true falso; bandera previa →
 * confirmado). F3/F7: un SkinAnalysis ya materializado para el job se
 * VINCULA en vez de reembolsar (nunca entrega + reembolso a la vez).
 * DB mockeada; sin red; sin IA.
 */

const m = vi.hoisted(() => ({
  analysisJob: { findUnique: vi.fn(), updateMany: vi.fn() },
  usageTracking: { findFirst: vi.fn(), delete: vi.fn() },
  user: { updateMany: vi.fn(), findUnique: vi.fn() },
  skinAnalysis: { findFirst: vi.fn() },
  $transaction: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  db: {
    analysisJob: m.analysisJob,
    usageTracking: m.usageTracking,
    user: m.user,
    skinAnalysis: m.skinAnalysis,
    // delega en m.$transaction para poder contar/aislar transacciones por test
    $transaction: (cb: (tx: unknown) => Promise<unknown>) => m.$transaction(cb),
  },
}))
vi.mock("@/lib/feature-flags", () => ({ getFeatureFlag: vi.fn(async () => null) }))
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

import { refundJobUsage } from "@/lib/usage"

const eligibleJob = {
  id: "j1", userId: "u1", status: "FAILED",
  quotaRefundedAt: null, analysisId: null, result: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  m.analysisJob.findUnique.mockResolvedValue(eligibleJob)
  m.analysisJob.updateMany.mockResolvedValue({ count: 1 })
  m.usageTracking.findFirst.mockResolvedValue({ id: "ut1", jobId: "j1", type: "analysis" })
  m.usageTracking.delete.mockResolvedValue({})
  m.user.updateMany.mockResolvedValue({ count: 1 })
  m.user.findUnique.mockResolvedValue({ plan: "FREE" }) // plan limitado por defecto
  m.skinAnalysis.findFirst.mockResolvedValue(null) // sin análisis materializado
  m.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb({
    analysisJob: m.analysisJob, usageTracking: m.usageTracking, user: m.user,
  }))
})

describe("refundJobUsage — idempotencia real", () => {
  it("primer reembolso: gana la bandera, borra el cargo del job y devuelve refunded=true", async () => {
    const r = await refundJobUsage({ id: "j1", userId: "u1" })
    expect(r.refunded).toBe(true)
    expect(m.analysisJob.updateMany.mock.calls[0][0].where).toMatchObject({ id: "j1", quotaRefundedAt: null, status: "FAILED" })
    expect(m.usageTracking.delete).toHaveBeenCalledTimes(1)
    expect(m.usageTracking.delete).toHaveBeenCalledWith({ where: { id: "ut1" } })
    expect(m.user.updateMany).not.toHaveBeenCalled() // unlimited/pack con fila: sin decremento
  })

  it("SEGUNDO reembolso (bandera ya puesta) → refunded=true CONFIRMADO y sin ningún efecto nuevo", async () => {
    await refundJobUsage({ id: "j1", userId: "u1" })
    // la bandera ya quedó puesta: la entrada corta y confirma el reembolso previo
    m.analysisJob.findUnique.mockResolvedValue({ ...eligibleJob, quotaRefundedAt: new Date() })
    const r2 = await refundJobUsage({ id: "j1", userId: "u1" })
    expect(r2).toEqual({ refunded: true, reason: "ya_reembolsado" }) // F6: confirmado, no un2º efecto
    expect(m.usageTracking.delete).toHaveBeenCalledTimes(1) // ← solo UNA vez en total
    expect(m.$transaction).toHaveBeenCalledTimes(1) // la2ª llamada no entró en transacción
  })

  it("la bandera concurrente (count=0 con flag ya confirmada) impide el doble reembolso", async () => {
    m.analysisJob.updateMany.mockResolvedValue({ count: 0 }) // otro proceso ya ganó
    m.analysisJob.findUnique
      .mockResolvedValueOnce(eligibleJob) // lectura inicial
      .mockResolvedValueOnce({ ...eligibleJob, quotaRefundedAt: new Date() }) // re-lectura: confirmado
    const r = await refundJobUsage({ id: "j1", userId: "u1" })
    expect(r).toEqual({ refunded: true, reason: "ya_reembolsado" })
    expect(m.usageTracking.delete).not.toHaveBeenCalled() // la transacción aborta sin efectos
    expect(m.user.updateMany).not.toHaveBeenCalled()
  })

  it("count=0 sin bandera (el estado DEL JOB cambió: entregado por otro proceso) → false/estado_cambio", async () => {
    m.analysisJob.updateMany.mockResolvedValue({ count: 0 })
    m.analysisJob.findUnique
      .mockResolvedValueOnce(eligibleJob)
      .mockResolvedValueOnce({ ...eligibleJob, quotaRefundedAt: null, status: "COMPLETED" }) // avanzó
    const r = await refundJobUsage({ id: "j1", userId: "u1" })
    expect(r).toEqual({ refunded: false, reason: "estado_cambio" })
    expect(m.usageTracking.delete).not.toHaveBeenCalled()
    expect(m.user.updateMany).not.toHaveBeenCalled()
  })

  it("plan limitado sin fila de cargo → decrementa analysisUsed con protección (count=1 → true)", async () => {
    m.usageTracking.findFirst.mockResolvedValue(null) // sin fila: cargo vía incremento
    const r = await refundJobUsage({ id: "j1", userId: "u1" })
    expect(r.refunded).toBe(true)
    expect(m.user.updateMany.mock.calls[0][0].where).toMatchObject({ id: "u1", analysisUsed: { gt: 0 } })
    expect(m.user.updateMany.mock.calls[0][0].data).toEqual({ analysisUsed: { decrement: 1 } })
  })

  it("F6 — count=0 en el decremento (contador ya en0) → refunded=false/sin_efecto con la bandera puesta", async () => {
    m.usageTracking.findFirst.mockResolvedValue(null)
    m.user.updateMany.mockResolvedValue({ count: 0 }) // nada que decrementar
    const r = await refundJobUsage({ id: "j1", userId: "u1" })
    expect(r).toEqual({ refunded: false, reason: "sin_efecto" })
    // la bandera SÍ se puso (resolución duradera para el cleanup)
    expect(m.analysisJob.updateMany.mock.calls[0][0].where).toMatchObject({ quotaRefundedAt: null, status: "FAILED" })
    expect(m.analysisJob.updateMany.mock.calls[0][0].data.quotaRefundedAt).toBeInstanceOf(Date)
  })

  it("F6 — plan ILIMITADO legado sin fila de cargo → NUNCA refunded:true falso ni decrementa", async () => {
    m.usageTracking.findFirst.mockResolvedValue(null)
    m.user.findUnique.mockResolvedValue({ plan: "PREMIUM" }) // analysesPerMonth: -1
    const r = await refundJobUsage({ id: "j1", userId: "u1" })
    expect(r).toEqual({ refunded: false, reason: "sin_efecto" })
    expect(m.user.updateMany).not.toHaveBeenCalled() // jamás toca un contador que no se cobró
  })

  it("F6 — plan ilimitado CON fila de cargo (creación M3.5.21) → borra la fila → true", async () => {
    m.user.findUnique.mockResolvedValue({ plan: "PREMIUM" })
    const r = await refundJobUsage({ id: "j1", userId: "u1" })
    expect(r.refunded).toBe(true)
    expect(m.usageTracking.delete).toHaveBeenCalledTimes(1)
  })

  it("F3/F7 — el análisis YA existe para este job (crash crear→vincular) → lo VINCULA y NO reembolsa", async () => {
    m.skinAnalysis.findFirst.mockResolvedValue({ id: "anHuérfano" })
    const r = await refundJobUsage({ id: "j1", userId: "u1" })
    expect(r).toEqual({ refunded: false, reason: "ya_entregado" })
    expect(m.$transaction).not.toHaveBeenCalled() // ni bandera ni borrado
    const link = m.analysisJob.updateMany.mock.calls[0][0]
    expect(link.where).toMatchObject({ id: "j1", analysisId: null })
    expect(link.data).toMatchObject({ status: "COMPLETED", analysisId: "anHuérfano" })
    expect(m.usageTracking.delete).not.toHaveBeenCalled()
  })

  it("COMPLETED o con análisis materializado → nunca reembolsa", async () => {
    m.analysisJob.findUnique.mockResolvedValue({ ...eligibleJob, status: "COMPLETED" })
    expect((await refundJobUsage({ id: "j1", userId: "u1" })).refunded).toBe(false)
    m.analysisJob.findUnique.mockResolvedValue({ ...eligibleJob, analysisId: "an1" })
    expect((await refundJobUsage({ id: "j1", userId: "u1" })).refunded).toBe(false)
    expect(m.usageTracking.delete).not.toHaveBeenCalled()
  })

  it("job inexistente → refunded=false sin tocar nada", async () => {
    m.analysisJob.findUnique.mockResolvedValue(null)
    const r = await refundJobUsage({ id: "fantasma", userId: "u1" })
    expect(r).toEqual({ refunded: false, reason: "job_inexistente" })
    expect(m.usageTracking.delete).not.toHaveBeenCalled()
  })

  // ── N2 — resultado persistido con prioridad de RECUPERACIÓN ────────────

  it("N2 — FAILED + result persistido sin materializar → NO se reembolsa (sin tx, sin efectos)", async () => {
    m.analysisJob.findUnique.mockResolvedValue({ ...eligibleJob, result: '{"skinType":"Mixta"}' })
    const r = await refundJobUsage({ id: "j1", userId: "u1" })
    expect(r).toEqual({ refunded: false, reason: "no_elegible" })
    expect(m.$transaction).not.toHaveBeenCalled() // ni bandera ni cargo
    expect(m.usageTracking.delete).not.toHaveBeenCalled()
    expect(m.user.updateMany).not.toHaveBeenCalled()
    expect(m.skinAnalysis.findFirst).not.toHaveBeenCalled() // ni chequeo de huérfano: corto en la entrada
  })

  it("N2 — PROCESSING nunca se reembolsa por estos mecanismos", async () => {
    m.analysisJob.findUnique.mockResolvedValue({ ...eligibleJob, status: "PROCESSING" })
    const r = await refundJobUsage({ id: "j1", userId: "u1" })
    expect(r).toEqual({ refunded: false, reason: "no_elegible" })
    expect(m.$transaction).not.toHaveBeenCalled()
  })

  it("N2 — la condición de bandera DENTRO de la transacción re-valida result:null (estado persistido bajo lock)", async () => {
    m.usageTracking.findFirst.mockResolvedValue(null)
    const r = await refundJobUsage({ id: "j1", userId: "u1" })
    expect(r.refunded).toBe(true)
    // el UPDATE condicional exige FAILED + sin flag + SIN resultado actual:
    expect(m.analysisJob.updateMany.mock.calls[0][0].where).toMatchObject({
      id: "j1", quotaRefundedAt: null, status: "FAILED", result: null,
    })
  })

  it("N2 — la bandera no matchea porque apareció un resultado (carrera tx) → re-lectura: resultado_pendiente, sin reembolso", async () => {
    m.analysisJob.updateMany.mockResolvedValue({ count: 0 }) // el WHERE (result:null) ya no matchea
    m.analysisJob.findUnique
      .mockResolvedValueOnce({ ...eligibleJob }) // lectura inicial: aún elegible
      .mockResolvedValueOnce({ ...eligibleJob, result: '{"skinType":"Mixta"}' }) // re-lectura: resultado apareció
    const r = await refundJobUsage({ id: "j1", userId: "u1" })
    expect(r).toEqual({ refunded: false, reason: "resultado_pendiente" })
    expect(m.usageTracking.delete).not.toHaveBeenCalled()
    expect(m.user.updateMany).not.toHaveBeenCalled()
  })
})
