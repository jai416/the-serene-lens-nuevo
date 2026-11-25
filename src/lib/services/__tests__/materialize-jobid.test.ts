import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * M3.5.21-FIX F3 — el jobId llega a SkinAnalysis (garantía unique en BD).
 * AnalysisService/side-effects mockeados; sin IA; sin red; sin producción.
 */

const m = vi.hoisted(() => ({
  create: vi.fn(),
  analyzeSkinWithGroq: vi.fn(),
  checkAndDeductUsage: vi.fn(),
  skinDiary: { upsert: vi.fn() },
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

vi.mock("@/lib/repositories", () => ({ AnalysisRepository: { create: m.create } }))
vi.mock("@/lib/groq", () => ({ analyzeSkinWithGroq: m.analyzeSkinWithGroq }))
vi.mock("@/lib/usage", () => ({ checkAndDeductUsage: m.checkAndDeductUsage }))
vi.mock("@/lib/analysis-cache", () => ({ getCachedAnalysis: vi.fn(async () => null), setCachedAnalysis: vi.fn(async () => {}) }))
vi.mock("@/lib/weather", () => ({ getWeather: vi.fn(async () => null), buildClimateContext: () => "clima" }))
vi.mock("@/lib/logger", () => ({ logger: m.logger, getCorrelationId: () => "test" }))
vi.mock("@/lib/db", () => ({ db: { skinDiary: m.skinDiary } }))
vi.mock("@/lib/services/group.service", () => ({ checkAndCompleteReferral: vi.fn(async () => {}) }))
vi.mock("@/lib/services/badge.service", () => ({ BadgeService: { checkAfterAnalysis: vi.fn(async () => {}) } }))

import { materializeAnalysis } from "@/lib/services/analysis.service"

beforeEach(() => {
  vi.clearAllMocks()
  m.create.mockResolvedValue({ id: "an1" })
  m.skinDiary.upsert.mockResolvedValue({})
})

describe("materializeAnalysis — F3 jobId → SkinAnalysis", () => {
  it("con jobId: AnalysisRepository.create lo recibe (base del unique en BD)", async () => {
    const r = await materializeAnalysis("u1", { clientId: "c1" }, { skinType: "Mixta" }, { jobId: "j1" })
    expect(r.id).toBe("an1")
    expect(m.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "u1", clientId: "c1", jobId: "j1" })
    )
  })

  it("sin jobId (flujos legacy: guest/stream/telegram): el dato NO se envía (compatibilidad)", async () => {
    await materializeAnalysis("u1", {}, { skinType: "Mixta" })
    expect(m.create).toHaveBeenCalledWith(expect.not.objectContaining({ jobId: expect.anything() }))
  })

  it("el clientId del body se conserva junto al jobId (atribución correcta)", async () => {
    await materializeAnalysis("u1", { clientId: "clienta-2", concerns: "acne" }, { skinType: "Mixta" }, { jobId: "j9" })
    expect(m.create).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: "clienta-2", jobId: "j9", concerns: "acne" })
    )
  })
})
