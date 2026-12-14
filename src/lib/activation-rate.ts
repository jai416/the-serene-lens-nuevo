/**
 * Tasa de Activación — la métrica que más importa en un producto de análisis
 * de piel: NO las visitas, sino el porcentaje de usuarios que llega a ver su
 * primer resultado.
 *
 * Decisión de diseño: el cálculo es PURO (sin I/O) para poder testearlo sin BD
 * y para que el mismo código alimente el cron, el script local y el informe
 * diario. Los datos (usuarios registrados y análisis completados) los trae
 * quien llama.
 *
 * Semántica de cohorte:
 *   - Cada usuario pertenece a la cohorte del día en que se REGISTRÓ.
 *   - Ese usuario cuenta como "activado" si tiene ≥1 análisis completado
 *     (sin importar el día: un usuario registrado el lunes y que analiza el
 *     martes sigue activating su cohorte del lunes).
 *   - `rate` = activados / registrados de esa cohorte.
 *   - `cumulativeRate` = activados acumulados hasta ese día / registrados
 *     acumulados hasta ese día (muestra si el embudo se está degradando).
 */

export interface Registration {
  userId: string
  registeredAt: Date
}

export interface AnalysisRecord {
  userId: string
  createdAt: Date
}

export interface DailyActivation {
  /** YYYY-MM-DD (UTC) */
  date: string
  registered: number
  activated: number
  /** activated / registered (null si no se registró nadie ese día) */
  rate: number | null
  /** acumulados hasta ese día */
  cumulativeRate: number | null
}

export interface ActivationReport {
  daily: DailyActivation[]
  /** activados / registrados (acumulado) */
  overallRate: number | null
  totalRegistered: number
  totalActivated: number
  /** días con cohorte (para el informe diario) */
  cohortDays: number
}

/** Clave de día en UTC (determinista, independiente del TZ del servidor). */
export function toDateKey(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/**
 * Primer análisis de cada usuario. Si un usuario tiene varios, gana el más
 * antiguo (es el que "activa").
 */
export function firstAnalysisByUser(records: AnalysisRecord[]): Map<string, Date> {
  const first = new Map<string, Date>()
  for (const record of records) {
    const current = first.get(record.userId)
    if (!current || record.createdAt < current) {
      first.set(record.userId, record.createdAt)
    }
  }
  return first
}

function rateOf(activated: number, registered: number): number | null {
  if (registered <= 0) return null
  return activated / registered
}

/**
 * Construye la serie diaria por cohorte de registro.
 */
export function buildDailyActivation(
  registrations: Registration[],
  firstAnalyses: Map<string, Date>
): DailyActivation[] {
  const cohorts = new Map<string, { registered: number; activated: number }>()
  const ordered = [...registrations].sort((a, b) => a.registeredAt.getTime() - b.registeredAt.getTime())

  for (const registration of ordered) {
    const key = toDateKey(registration.registeredAt)
    const cohort = cohorts.get(key) ?? { registered: 0, activated: 0 }
    cohort.registered += 1
    if (firstAnalyses.has(registration.userId)) cohort.activated += 1
    cohorts.set(key, cohort)
  }

  let cumulativeRegistered = 0
  let cumulativeActivated = 0

  return [...cohorts.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, cohort]) => {
      cumulativeRegistered += cohort.registered
      cumulativeActivated += cohort.activated
      return {
        date,
        registered: cohort.registered,
        activated: cohort.activated,
        rate: rateOf(cohort.activated, cohort.registered),
        cumulativeRate: rateOf(cumulativeActivated, cumulativeRegistered)
      }
    })
}

/**
 * Informe completo de activación.
 */
export function buildActivationReport(registrations: Registration[], analyses: AnalysisRecord[]): ActivationReport {
  const firstAnalyses = firstAnalysisByUser(analyses)
  const daily = buildDailyActivation(registrations, firstAnalyses)
  const totalRegistered = registrations.length
  const totalActivated = registrations.filter((r) => firstAnalyses.has(r.userId)).length

  return {
    daily,
    overallRate: rateOf(totalActivated, totalRegistered),
    totalRegistered,
    totalActivated,
    cohortDays: daily.length
  }
}

/**
 % de activación con 1 decimal; "—" si no hay denominador.
 */
export function formatRate(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return "—"
  return `${(rate * 100).toFixed(1)}%`
}

/**
 * Resumen en texto para el informe diario (markdown).
 */
export function formatActivationSummary(report: ActivationReport): string {
  const lines: string[] = []
  lines.push(
    `Tasa de activación global: **${formatRate(report.overallRate)}** ` +
      `(${report.totalActivated}/${report.totalRegistered} usuarios)`
  )
  if (report.daily.length === 0) {
    lines.push("Sin registros en el periodo.")
    return lines.join("\n")
  }
  lines.push("")
  lines.push("| Fecha | Registrados | Activados | Tasa | Acumulada |")
  lines.push("| --- | ---: | ---: | ---: | ---: |")
  for (const day of report.daily) {
    lines.push(
      `| ${day.date} | ${day.registered} | ${day.activated} | ` +
        `${formatRate(day.rate)} | ${formatRate(day.cumulativeRate)} |`
    )
  }
  return lines.join("\n")
}
