import { describe, it, expect } from "vitest"
import {
  buildActivationReport,
  buildDailyActivation,
  firstAnalysisByUser,
  formatActivationSummary,
  formatRate,
  toDateKey
} from "@/lib/activation-rate"

const d = (iso: string) => new Date(iso)

describe("toDateKey", () => {
  it("devuelve la fecha en UTC con formato YYYY-MM-DD", () => {
    expect(toDateKey(d("2026-12-13T23:30:00Z"))).toBe("2026-12-13")
    expect(toDateKey(d("2026-12-14T00:15:00Z"))).toBe("2026-12-14")
  })
})

describe("firstAnalysisByUser", () => {
  it("conserva el análisis más antiguo de cada usuario", () => {
    const map = firstAnalysisByUser([
      { userId: "u1", createdAt: d("2026-12-02T10:00:00Z") },
      { userId: "u1", createdAt: d("2026-12-01T09:00:00Z") },
      { userId: "u2", createdAt: d("2026-12-03T12:00:00Z") }
    ])

    expect(map.size).toBe(2)
    expect(map.get("u1")?.toISOString()).toBe("2026-12-01T09:00:00.000Z")
    expect(map.get("u2")?.toISOString()).toBe("2026-12-03T12:00:00.000Z")
  })

  it("devuelve un mapa vacío si no hay análisis", () => {
    expect(firstAnalysisByUser([]).size).toBe(0)
  })
})

describe("buildDailyActivation", () => {
  it("agrupa por día de registro y cuenta como activado aunque analice otro día", () => {
    const registrations = [
      { userId: "u1", registeredAt: d("2026-12-01T08:00:00Z") },
      { userId: "u2", registeredAt: d("2026-12-01T20:00:00Z") },
      { userId: "u3", registeredAt: d("2026-12-02T08:00:00Z") }
    ]
    const firstAnalyses = new Map<string, Date>([
      ["u1", d("2026-12-01T09:00:00Z")],
      ["u3", d("2026-12-05T09:00:00Z")]
    ])

    const daily = buildDailyActivation(registrations, firstAnalyses)

    expect(daily).toHaveLength(2)
    expect(daily[0]).toMatchObject({ date: "2026-12-01", registered: 2, activated: 1 })
    expect(daily[0].rate).toBeCloseTo(0.5)
    expect(daily[0].cumulativeRate).toBeCloseTo(0.5)
    expect(daily[1]).toMatchObject({ date: "2026-12-02", registered: 1, activated: 1 })
    expect(daily[1].rate).toBeCloseTo(1)
    expect(daily[1].cumulativeRate).toBeCloseTo(2 / 3)
  })

  it("devuelve una serie vacía si no hay registros", () => {
    expect(buildDailyActivation([], new Map())).toEqual([])
  })
})

describe("buildActivationReport", () => {
  it("calcula la tasa global sobre todos los usuarios registrados", () => {
    const report = buildActivationReport(
      [
        { userId: "u1", registeredAt: d("2026-12-01T08:00:00Z") },
        { userId: "u2", registeredAt: d("2026-12-01T09:00:00Z") },
        { userId: "u3", registeredAt: d("2026-12-02T09:00:00Z") },
        { userId: "u4", registeredAt: d("2026-12-02T10:00:00Z") }
      ],
      [
        { userId: "u1", createdAt: d("2026-12-01T11:00:00Z") },
        { userId: "u3", createdAt: d("2026-12-03T11:00:00Z") }
      ]
    )

    expect(report.totalRegistered).toBe(4)
    expect(report.totalActivated).toBe(2)
    expect(report.overallRate).toBeCloseTo(0.5)
    expect(report.cohortDays).toBe(2)
  })

  it("devuelve tasa nula si no hay usuarios registrados", () => {
    const report = buildActivationReport([], [])
    expect(report.overallRate).toBeNull()
    expect(report.totalRegistered).toBe(0)
    expect(report.totalActivated).toBe(0)
    expect(report.daily).toEqual([])
  })
})

describe("formatRate", () => {
  it("formatea con un decimal y usa — cuando no hay denominador", () => {
    expect(formatRate(0.5)).toBe("50.0%")
    expect(formatRate(1)).toBe("100.0%")
    expect(formatRate(0)).toBe("0.0%")
    expect(formatRate(null)).toBe("—")
  })
})

describe("formatActivationSummary", () => {
  it("genera un resumen markdown con la tabla por cohorte", () => {
    const report = buildActivationReport(
      [
        { userId: "u1", registeredAt: d("2026-12-01T08:00:00Z") },
        { userId: "u2", registeredAt: d("2026-12-01T09:00:00Z") }
      ],
      [{ userId: "u1", createdAt: d("2026-12-01T11:00:00Z") }]
    )

    const summary = formatActivationSummary(report)

    expect(summary).toContain("Tasa de activación global: **50.0%** (1/2 usuarios)")
    expect(summary).toContain("| Fecha | Registrados | Activados | Tasa | Acumulada |")
    expect(summary).toContain("| 2026-12-01 | 2 | 1 | 50.0% | 50.0% |")
  })

  it("indica que no hay registros cuando el periodo está vacío", () => {
    expect(formatActivationSummary(buildActivationReport([], []))).toContain("Sin registros en el periodo.")
  })
})
