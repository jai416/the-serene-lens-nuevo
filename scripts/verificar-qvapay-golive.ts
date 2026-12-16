/**
 * Verificación de "QvaPay Go-Live" — SOLO LECTURA por defecto.
 *
 * Responde a tres preguntas sin mover un solo peso:
 *   1. ¿El health de producción dice `qvapay: ok`?
 *   2. ¿Las credenciales de la app (QVAPAY_APP_ID / QVAPAY_APP_SECRET) están
 *      presentes y son aceptadas por QvaPay?
 *   3. ¿La cuenta ya pasó el KYC?
 *
 * El sondeo del KYC usa un POST a `/v2/transactions/{uuid-inexistente}`:
 *   - 403 + KYC_REQUIRED  => la cuenta sigue SIN KYC (no se puede cobrar)
 *   - 401                  => las credenciales no son válidas
 *   - 404 / otro           => el KYC está aprobado (la API responde de negocio)
 *
 * Con `--crear-factura` (y sólo si el KYC está aprobado) crea UNA factura de
 * prueba de 1 USD para probar el cobro de extremo a extremo. Sin ese flag
 * nunca se escribe nada en QvaPay.
 *
 * Uso:
 *   npx tsx scripts/verificar-qvapay-golive.ts
 *   npx tsx scripts/verificar-qvapay-golive.ts --crear-factura
 *
 * NOTA: la cuenta de QvaPay es de la mamá del operador (KYC con carnet de
 * plástico). Las credenciales de la app siguen siendo las mismas.
 */

import "dotenv/config"

const PROD_URL = process.env.NEXT_PUBLIC_APP_URL || "https://the-serene-lens-nuevo.onrender.com"
const API_URL = process.env.QVAPAY_API_URL || "https://api.qvapay.com"
const PROBE_UUID = "00000000-0000-0000-0000-000000000000"

/** Línea de resultado: `ok("texto")` o `ok("✓", "texto")`. */
function ok(icon: string, text?: string) {
  console.log(text === undefined ? `${icon}` : `${icon} ${text}`)
}

function fail(text: string) {
  console.log(`✗ ${text}`)
}

async function checkHealth() {
  console.log("\n── 1. Health de producción ─────────────────────────────")
  try {
    const res = await fetch(`${PROD_URL}/api/health`, { cache: "no-store" })
    if (!res.ok) {
      fail(`El health respondió HTTP ${res.status}`)
      return null
    }
    const data: any = await res.json()
    const qvapay = data?.checks?.qvapay
    ok(`status general: ${data?.status}`)
    ok(`build: ${(data?.buildCommit || "").slice(0, 7)} · uptime ${data?.uptime}s`)
    if (qvapay?.status === "ok") {
      ok(`qvapay: ${qvapay.detail || "configurado"}`)
    } else {
      fail(`qvapay: ${qvapay?.status || "desconocido"} — ${qvapay?.detail || "sin detalle"}`)
    }
    return data
  } catch (e) {
    fail(`No se pudo consultar el health: ${e instanceof Error ? e.message : String(e)}`)
    return null
  }
}

function checkEnv() {
  console.log("\n── 2. Credenciales en este entorno ──────────────────────")
  const appId = process.env.QVAPAY_APP_ID
  const appSecret = process.env.QVAPAY_APP_SECRET
  if (!appId || !appSecret) {
    fail("Faltan QVAPAY_APP_ID y/o QVAPAY_APP_SECRET en este entorno")
    return false
  }
  ok(`QVAPAY_APP_ID presente (${appId.length} caracteres)`)
  ok(`QVAPAY_APP_SECRET presente (${appSecret.length} caracteres)`)
  ok(`API: ${API_URL}`)
  return true
}

async function probeKyc() {
  console.log("\n── 3. Estado del KYC de la cuenta ──────────────────────")
  const appId = process.env.QVAPAY_APP_ID
  const appSecret = process.env.QVAPAY_APP_SECRET
  if (!appId || !appSecret) return "unknown"

  try {
    const res = await fetch(`${API_URL}/v2/transactions/${PROBE_UUID}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "app-id": appId,
        "app-secret": appSecret
      },
      body: "{}"
    })
    const text = await res.text()
    let body: any = {}
    try {
      body = JSON.parse(text)
    } catch {
      body = { raw: text.slice(0, 200) }
    }
    if (res.status === 403 && body?.code === "KYC_REQUIRED") {
      fail(`KYC PENDIENTE — ${body?.error || "la cuenta debe verificar su identidad"}`)
      ok("Siguiente paso: completar el KYC (ver .opencode/reports/qvapay-golive.md)")
      return "kyc_pending"
    }
    if (res.status === 401) {
      fail(`CREDENCIALES INVÁLIDAS — ${body?.error || "401"}`)
      return "bad_credentials"
    }
    ok(`El KYC está APROBADO (la API respondió ${res.status} a una transacción inexistente)`)
    return "kyc_ok"
  } catch (e) {
    fail(`Sondeo fallido: ${e instanceof Error ? e.message : String(e)}`)
    return "unknown"
  }
}

async function createTestInvoice() {
  console.log("\n── 4. Factura de prueba ─────────────────────────────────")
  const appId = process.env.QVAPAY_APP_ID
  const appSecret = process.env.QVAPAY_APP_SECRET
  if (!appId || !appSecret) {
    fail("Sin credenciales no se puede crear la factura")
    return
  }
  try {
    const res = await fetch(`${API_URL}/v2/create_invoice`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "app-id": appId,
        "app-secret": appSecret
      },
      body: JSON.stringify({
        amount: 1,
        description: "The Serene Lens — factura de prueba (1 USD)",
        remote_id: `smoke-test-${Date.now()}`,
        webhook_url: `${PROD_URL}/api/payments/webhook-qvapay`
      })
    })
    const text = await res.text()
    if (!res.ok) {
      fail(`No se pudo crear la factura (HTTP ${res.status}): ${text.slice(0, 300)}`)
      return
    }
    const data = JSON.parse(text)
    const invoice = data?.data?.invoice || data?.data || data
    ok("Factura de prueba creada")
    console.log(`   URL de pago: ${invoice?.url || invoice?.payment_url || "(ver respuesta completa)"}`)
    console.log(`   UUID: ${invoice?.uuid || invoice?.transaction_uuid || "?"}`)
    ok(`Págala y comprueba /admin/payments + /admin/transfers en 1-2 minutos`)
  } catch (e) {
    fail(`Error creando la factura: ${e instanceof Error ? e.message : String(e)}`)
  }
}

async function main() {
  console.log("══ Verificación QvaPay Go-Live (The Serene Lens) ══")
  console.log(`Producción: ${PROD_URL}`)

  await checkHealth()
  const envOk = checkEnv()
  const kyc = await probeKyc()

  const wantsInvoice = process.argv.includes("--crear-factura")
  if (!wantsInvoice) {
    console.log("\n(Modo lectura. Añade --crear-factura para generar una factura de prueba de 1 USD.)")
  } else if (!envOk) {
    console.log("\nNo se crea la factura: faltan credenciales en este entorno.")
  } else if (kyc !== "kyc_ok") {
    console.log("\nNo se crea la factura: el KYC todavía no está aprobado (o las credenciales fallan).")
  } else {
    await createTestInvoice()
  }

  console.log("\n══ Fin ══")
}

main().catch((e) => {
  console.error("Error inesperado:", e)
  process.exit(1)
})
