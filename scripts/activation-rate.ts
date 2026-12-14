/**
 * Tasa de Activación diaria — script local (solo lectura).
 *
 * Lo usa la automatización "Orden del Día" para incluir la métrica en el
 * informe diario. NO escribe nada en la base de datos.
 *
 * Uso:
 *   npx tsx scripts/activation-rate.ts            # JSON + resumen markdown
 *   npx tsx scripts/activation-rate.ts --markdown  # sólo markdown
 *
 * Nota de red: el pooler de Supabase en modo "session" (puerto 5432) no
 * completa el handshake desde esta máquina ⇒ se reescribe a 6543
 * ("transaction mode"), que sí funciona.
 */
import "dotenv/config"
import { Pool } from "pg"
import {
  buildActivationReport,
  formatActivationSummary,
  type AnalysisRecord,
  type Registration
} from "../src/lib/activation-rate"

function resolveDatabaseUrl(): string {
  const raw = process.env.DATABASE_URL
  if (!raw) throw new Error("Falta DATABASE_URL")
  const url = new URL(raw)
  if (url.port === "5432") url.port = "6543"
  url.searchParams.delete("pgbouncer")
  url.searchParams.delete("connection_limit")
  url.searchParams.delete("pool_timeout")
  return url.toString()
}

async function main() {
  const pool = new Pool({ connectionString: resolveDatabaseUrl(), max: 2 })

  try {
    const users = await pool.query<{ id: string; createdAt: Date }>('SELECT id, "createdAt" FROM "User"')
    const analyses = await pool.query<{ userId: string; createdAt: Date }>(
      'SELECT "userId", "createdAt" FROM "SkinAnalysis"'
    )

    const registrations: Registration[] = users.rows.map((row) => ({
      userId: row.id,
      registeredAt: new Date(row.createdAt)
    }))
    const analysisRecords: AnalysisRecord[] = analyses.rows.map((row) => ({
      userId: row.userId,
      createdAt: new Date(row.createdAt)
    }))

    const report = buildActivationReport(registrations, analysisRecords)
    const markdown = formatActivationSummary(report)

    if (process.argv.includes("--markdown")) {
      console.log(markdown)
    } else {
      console.log(JSON.stringify(report, null, 2))
      console.log("")
      console.log(markdown)
    }
  } finally {
    await pool.end()
  }
}

main().catch((error) => {
  console.error("No se pudo calcular la tasa de activación:", error instanceof Error ? error.message : error)
  process.exit(1)
})
