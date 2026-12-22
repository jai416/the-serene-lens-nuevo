import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * Cron `onboarding` — la parte nueva: "tu siguiente paso" por Telegram.
 *
 * Lo que se garantiza aquí:
 *   - sin secreto de cron → 401 y ni una consulta;
 *   - un usuario registrado SIN ANÁLISIS hace N días recibe su siguiente paso;
 *   - se envía UNA SOLA VEZ por chat: la deduplicación real es el TelegramLog
 *     (command "onboarding_next_step"), sin spam y sin migraciones;
 *   - si el envío a Telegram falla NO se registra el log → el siguiente cron
 *     reintenta (no se pierde el mensaje para siempre);
 *   - la secuencia de tips (tip1/tip2) sigue intacta.
 */

const {
  mockTelegramLogFindMany,
  mockTelegramLogCreate,
  mockSendTelegramMessage,
  mockGetStuckUserGuides,
  mockVerifyCronSecret
} = vi.hoisted(() => ({
  mockTelegramLogFindMany: vi.fn(),
  mockTelegramLogCreate: vi.fn(),
  mockSendTelegramMessage: vi.fn(),
  mockGetStuckUserGuides: vi.fn(),
  mockVerifyCronSecret: vi.fn()
}))

vi.mock("@/lib/cron-auth", () => ({ verifyCronSecret: mockVerifyCronSecret }))
vi.mock("@/lib/db", () => ({
  db: {
    telegramLog: { findMany: mockTelegramLogFindMany, create: mockTelegramLogCreate }
  }
}))
vi.mock("@/lib/telegram", () => ({ sendTelegramMessage: mockSendTelegramMessage }))
vi.mock("@/lib/user-guide", () => ({
  getStuckUserGuides: mockGetStuckUserGuides,
  GUIDE_STUCK_DAYS: 3
}))
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() }
}))

import { GET } from "@/app/api/cron/onboarding/route"

const DAY = 24 * 60 * 60 * 1000

function createRequest() {
  return new Request("http://localhost/api/cron/onboarding", { method: "GET" }) as any
}

/**
 * `db.telegramLog.findMany` se llama 5 veces en paralelo (una por `command`).
 * Este mock responde según el filtro para poder simular el estado del log.
 */
function setTelegramLogState(state: {
  starts?: Array<{ chatId: string; createdAt: Date }>
  analyzed?: Array<{ chatId: string }>
  tip1?: Array<{ chatId: string }>
  tip2?: Array<{ chatId: string }>
  nextStep?: Array<{ chatId: string }>
}) {
  mockTelegramLogFindMany.mockImplementation(async ({ where }: any) => {
    if (where?.command === "start") return state.starts ?? []
    if (where?.command === "onboarding_tip1") return state.tip1 ?? []
    if (where?.command === "onboarding_tip2") return state.tip2 ?? []
    if (where?.command === "onboarding_next_step") return state.nextStep ?? []
    if (where?.command?.in) return state.analyzed ?? []
    return []
  })
}

function stuckCandidate(chatId = "555") {
  return {
    userId: "user_1",
    chatId,
    steps: [
      {
        id: "first_analysis",
        titleKey: "guide.step.firstAnalysis.title",
        descriptionKey: "guide.step.firstAnalysis.description",
        actionLabelKey: "guide.step.firstAnalysis.action",
        href: "/analysis",
        urgency: "high",
        params: { days: 7 }
      }
    ],
    state: {}
  }
}

describe("cron onboarding · siguiente paso por Telegram", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockVerifyCronSecret.mockReturnValue(true)
    setTelegramLogState({})
    mockSendTelegramMessage.mockResolvedValue(true)
    mockTelegramLogCreate.mockResolvedValue({ id: "log_1" })
    mockGetStuckUserGuides.mockResolvedValue([])
  })

  it("rechaza sin secreto de cron y no toca la BD", async () => {
    mockVerifyCronSecret.mockReturnValue(false)

    const res = await GET()

    expect(res.status).toBe(401)
    expect(mockTelegramLogFindMany).not.toHaveBeenCalled()
    expect(mockSendTelegramMessage).not.toHaveBeenCalled()
  })

  it("envía el siguiente paso al usuario registrado sin análisis", async () => {
    mockGetStuckUserGuides.mockResolvedValue([stuckCandidate("555")])

    const res = await GET()
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.sentNextStep).toBe(1)
    expect(mockSendTelegramMessage).toHaveBeenCalledTimes(1)

    const [chatId, text] = mockSendTelegramMessage.mock.calls[0]
    expect(chatId).toBe("555")
    expect(text).toContain("Haz tu primer análisis")
    expect(text).toContain("/analysis")
  })

  it("registra la deduplicación en TelegramLog (una sola vez por chat)", async () => {
    mockGetStuckUserGuides.mockResolvedValue([stuckCandidate("555")])

    await GET()

    const createCall = mockTelegramLogCreate.mock.calls.find(
      (call: any[]) => call[0].data.command === "onboarding_next_step"
    )
    expect(createCall).toBeDefined()
    expect(createCall![0].data.chatId).toBe("555")
  })

  it("NO vuelve a enviar si el chat ya recibió su siguiente paso (dedup real)", async () => {
    setTelegramLogState({ nextStep: [{ chatId: "555" }] })
    mockGetStuckUserGuides.mockResolvedValue([stuckCandidate("555")])

    const res = await GET()
    const data = await res.json()

    expect(data.sentNextStep).toBe(0)
    expect(data.nextStepSkipped).toBe(1)
    expect(mockSendTelegramMessage).not.toHaveBeenCalled()
    expect(
      mockTelegramLogCreate.mock.calls.filter(
        (call: any[]) => call[0].data.command === "onboarding_next_step"
      )
    ).toHaveLength(0)
  })

  it("si el envío falla NO registra el log (el siguiente cron reintenta)", async () => {
    mockSendTelegramMessage.mockResolvedValue(false)
    mockGetStuckUserGuides.mockResolvedValue([stuckCandidate("555")])

    const res = await GET()
    const data = await res.json()

    expect(data.sentNextStep).toBe(0)
    expect(data.nextStepSkipped).toBe(1)
    expect(
      mockTelegramLogCreate.mock.calls.filter(
        (call: any[]) => call[0].data.command === "onboarding_next_step"
      )
    ).toHaveLength(0)
  })

  it("un error de un chat no aborta el resto del lote", async () => {
    mockGetStuckUserGuides.mockResolvedValue([stuckCandidate("555"), stuckCandidate("666")])
    mockSendTelegramMessage
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue(true)

    const res = await GET()
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.sentNextStep).toBe(1)
  })

  it("pide los usuarios atascados con el umbral de días configurable", async () => {
    await GET()

    expect(mockGetStuckUserGuides).toHaveBeenCalledWith(
      expect.objectContaining({ minDaysWithoutAnalysis: 3 })
    )
  })

  it("un fallo al cargar los atascados no rompe el cron (500 controlado)", async () => {
    mockGetStuckUserGuides.mockRejectedValue(new Error("db down"))

    const res = await GET()

    // El bloque de "siguiente paso" está aislado: el cron sigue respondiendo 200.
    expect(res.status).toBe(200)
  })
})

describe("cron onboarding · secuencia de tips tip1/tip2 (regresión)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockVerifyCronSecret.mockReturnValue(true)
    setTelegramLogState({})
    mockSendTelegramMessage.mockResolvedValue(true)
    mockTelegramLogCreate.mockResolvedValue({ id: "log_1" })
    mockGetStuckUserGuides.mockResolvedValue([])
  })

  it("día 1 sin fotos → tip1", async () => {
    setTelegramLogState({ starts: [{ chatId: "111", createdAt: new Date(Date.now() - 1 * DAY) }] })

    const res = await GET()
    const data = await res.json()

    expect(data.sent1).toBe(1)
    expect(data.sent2).toBe(0)
    expect(
      mockTelegramLogCreate.mock.calls.some((c: any[]) => c[0].data.command === "onboarding_tip1")
    ).toBe(true)
  })

  it("día 3 sin fotos → tip2 (el CTA final)", async () => {
    setTelegramLogState({ starts: [{ chatId: "111", createdAt: new Date(Date.now() - 5 * DAY) }] })

    const res = await GET()
    const data = await res.json()

    expect(data.sent2).toBe(1)
    expect(
      mockTelegramLogCreate.mock.calls.some((c: any[]) => c[0].data.command === "onboarding_tip2")
    ).toBe(true)
  })

  it("el chat que ya envió fotos no recibe tips", async () => {
    setTelegramLogState({
      starts: [{ chatId: "111", createdAt: new Date(Date.now() - 5 * DAY) }],
      analyzed: [{ chatId: "111" }]
    })

    const res = await GET()
    const data = await res.json()

    expect(data.sent1).toBe(0)
    expect(data.sent2).toBe(0)
    expect(mockSendTelegramMessage).not.toHaveBeenCalled()
  })
})
