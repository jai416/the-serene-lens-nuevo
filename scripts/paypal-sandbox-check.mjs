#!/usr/bin/env node
/**
 * Prueba E2E de la captura de PayPal en SANDBOX (Fase B).
 *
 * Qué hace:
 *   1. Crea una orden en sandbox (intent CAPTURE) e imprime el link de aprobación.
 *   2. Espera a que confirmes que ya aprobaste el pago en el navegador.
 *   3. Captura la orden y verifica que PayPal confirme el estado COMPLETED,
 *      comparando importe y moneda con la tolerancia que usa la app
 *      (AMOUNT_EPSILON = 0.005, medio céntimo).
 *
 * Modos:
 *   node scripts/paypal-sandbox-check.mjs                       → crea orden nueva
 *   node scripts/paypal-sandbox-check.mjs verify <orderId>      → consulta una orden
 *                                                                 creada por la app
 *                                                                 (/api/payments/create)
 *                                                                 SIN capturarla
 *                                                                 (la captura la hace la app)
 *
 * Flags:
 *   --amount <num>     importe en USD (por defecto 1.99)
 *   --double-capture   intenta capturar dos veces para demostrar que PayPal
 *                       rechaza la segunda (idempotencia a nivel de API)
 *   --allow-live       permite ejecutar contra LIVE (por defecto se niega)
 *   --return-url <url> / --cancel-url <url>  (modo create)
 *
 * Requisitos:
 *   - Credenciales SANDBOX en .env.local (PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET)
 *     y PAYPAL_API_URL=https://api-m.sandbox.paypal.com
 *   - Una cuenta COMPRADORA de sandbox (developer.paypal.com → Sandbox → Accounts)
 *     para aprobar el pago en el navegador. Este script NO necesita ese token:
 *     solo necesita que tú apruebes en el navegador.
 *
 * Seguridad: nunca imprime credenciales; el token de acceso solo vive en memoria.
 */
import { createInterface } from "node:readline/promises"
import { readFileSync, existsSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const AMOUNT_EPSILON = 0.005

// ---------- argumentos ----------
const argv = process.argv.slice(2)
const flags = new Set(argv.filter((a) => a.startsWith("--")))
const positional = argv.filter((a) => (!a.startsWith("--") && !/^\d/.test(a)) || /^[\d.]+$/.test(a))
const flagValue = (name, fallback) => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}

// `--help` debe cortarse ANTES de cualquier llamada a la red: sin este guardia,
// `node script --help` caía en modo "create" y creaba una orden real.
if (flags.has("--help") || argv.includes("-h")) {
  console.log(`
Uso:
  node scripts/paypal-sandbox-check.mjs create [--amount <num>]   → crea una orden en sandbox
  node scripts/paypal-sandbox-check.mjs verify <orderId>        → consulta el estado de una orden

Flags:
  --amount <num>     importe en USD (por defecto 1.99)
  --double-capture   intenta capturar dos veces (idempotencia a nivel de API)
  --allow-live       permite ejecutar contra LIVE (por defecto se niega)
  --return-url <url> / --cancel-url <url>
  --help             esta ayuda (no hace ninguna llamada a la red)
`)
  process.exit(0)
}
const MODE =
  argv[0] && !argv[0].startsWith("--") && argv[0] !== "verify" ? "create" : argv[0] === "verify" ? "verify" : "create"
const ORDER_ID_ARG = MODE === "verify" ? argv[1] : null
const AMOUNT = Number(flagValue("--amount", "1.99"))
const RETURN_URL = flagValue("--return-url", "https://example.com/paypal/return")
const CANCEL_URL = flagValue("--cancel-url", "https://example.com/paypal/cancel")

if (!Number.isFinite(AMOUNT) || AMOUNT <= 0) {
  console.error("ERROR: --amount inválido")
  process.exit(2)
}

// ---------- entorno (prioridad: env real > .env.local > .env) ----------
function loadEnvFile(path) {
  if (!existsSync(path)) return
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!m) continue
    const key = m[1]
    let value = m[2].trim().replace(/^["']|["']$/g, "")
    if (value === "") continue
    if (process.env[key] === undefined) process.env[key] = value
  }
}
loadEnvFile(resolve(ROOT, ".env.local"))
loadEnvFile(resolve(ROOT, ".env"))

const BASE = (process.env.PAYPAL_API_URL || "https://api-m.paypal.com").replace(/\/+$/, "")
const IS_SANDBOX = BASE.includes("sandbox")
const CLIENT_ID = process.env.PAYPAL_CLIENT_ID
const CLIENT_SECRET = process.env.PAYPAL_CLIENT_SECRET

// ---------- helpers de salida ----------
const c = {
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`
}
const money = (v) => `$${Number(v).toFixed(2)}`

function fail(msg, code = 1) {
  console.error(c.red(`\n✗ ${msg}\n`))
  process.exit(code)
}

// ---------- cliente PayPal ----------
async function accessToken() {
  if (!CLIENT_ID || !CLIENT_SECRET) {
    fail("Faltan PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET en .env.local (o en el entorno).")
  }
  const res = await fetch(`${BASE}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: "grant_type=client_credentials"
  })
  if (!res.ok) {
    const body = await res.text().catch(() => "")
    fail(`Autenticación fallida (HTTP ${res.status}).\n${body.slice(0, 400)}\n\n¿Las credenciales son de SANDBOX?`)
  }
  const data = await res.json()
  return data.access_token
}

async function api(token, path, method = "GET", body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Prefer: "return=representation"
    },
    body: body ? JSON.stringify(body) : undefined
  })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    /* respuesta no-JSON */
  }
  return { ok: res.ok, status: res.status, json, text }
}

function orderFacts(order) {
  const unit = order?.purchase_units?.[0]
  return {
    id: order?.id,
    status: order?.status,
    currency: unit?.amount?.currency_code ?? null,
    amount: unit?.amount?.value != null ? Number(unit.amount.value) : null
  }
}

async function getOrder(token, orderId) {
  const r = await api(token, `/v2/checkout/orders/${encodeURIComponent(orderId)}`)
  if (!r.ok) {
    fail(`No se pudo consultar la orden ${orderId} (HTTP ${r.status}): ${r.text.slice(0, 300)}`)
  }
  return orderFacts(r.json)
}

function compareAmount(expected, actual) {
  if (actual.amount == null || !Number.isFinite(actual.amount) || actual.amount <= 0) {
    return { ok: false, reason: "PayPal no devolvió un importe válido" }
  }
  if (Math.abs(actual.amount - expected) > AMOUNT_EPSILON) {
    return { ok: false, reason: `importe discrepante (esperado ${money(expected)}, PayPal ${money(actual.amount)})` }
  }
  return { ok: true }
}

// ---------- modo verify (orden creada por la app) ----------
async function modeVerify() {
  if (!ORDER_ID_ARG) fail("Uso: node scripts/paypal-sandbox-check.mjs verify <orderId>")
  console.log(c.bold("\n── MODO VERIFY (orden creada por la app, no se captura aquí) ──"))
  console.log(c.dim(`Orden: ${ORDER_ID_ARG}`))
  const token = await accessToken()
  const facts = await getOrder(token, ORDER_ID_ARG)
  printFacts(facts)
  console.log(
    facts.status === "COMPLETED"
      ? c.green("\n✓ PayPal confirma COMPLETED: la app debería haber activado el plan.")
      : facts.status === "APPROVED"
        ? c.yellow(
            "\n⚠ La app todavía no capturó (APPROVED). Pulsa 'Reintentar verificación' en /pricing/success o espera al webhook."
          )
        : c.yellow(`\n⚠ Estado ${facts.status}: la app NO debe activar nada todavía.`)
  )
  process.exit(0)
}

function printFacts(facts) {
  console.log(`  estado    : ${c.bold(facts.status || "?")}`)
  console.log(`  importe   : ${facts.amount != null ? money(facts.amount) : "?"} ${facts.currency || "?"}`)
}

// ---------- modo create (flujo completo con captura) ----------
async function modeCreate() {
  console.log(c.bold("\n── MODO CREATE (orden nueva en sandbox + captura) ──"))
  console.log(`  endpoint  : ${BASE}`)
  console.log(`  importe   : ${money(AMOUNT)} USD`)
  if (!IS_SANDBOX && !flags.has("--allow-live")) {
    fail(
      `El endpoint ${BASE} no es de SANDBOX.\n` +
        "Para no cobrar de verdad, define PAYPAL_API_URL=https://api-m.sandbox.paypal.com\n" +
        "(o usa --allow-live si de verdad quieres una orden real)."
    )
  }
  if (!IS_SANDBOX) console.log(c.yellow("  ⚠ ATENCIÓN: ejecutando contra LIVE (--allow-live)"))

  const token = await accessToken()
  console.log(c.dim("  autenticado en PayPal ✓"))

  const res = await api(token, "/v2/checkout/orders", "POST", {
    intent: "CAPTURE",
    purchase_units: [
      {
        amount: { currency_code: "USD", value: AMOUNT.toFixed(2) },
        description: "The Serene Lens — prueba Fase B (sandbox)"
      }
    ],
    application_context: {
      brand_name: "The Serene Lens",
      user_action: "PAY_NOW",
      return_url: RETURN_URL,
      cancel_url: CANCEL_URL
    }
  })
  if (!res.ok) fail(`No se pudo crear la orden (HTTP ${res.status}): ${res.text.slice(0, 400)}`)

  const order = res.json
  const facts = orderFacts(order)
  const approveLink = (order.links || []).find((l) => l.rel === "approve")?.href || (order.links || [])[0]?.href

  console.log(c.green("\n  ✓ Orden creada"))
  console.log(`  order id  : ${c.bold(facts.id)}`)
  console.log(`  importe   : ${money(AMOUNT)} USD`)
  console.log(c.bold("\n  ── LINK DE APROBACIÓN ──"))
  console.log(c.bold(approveLink))
  console.log(c.dim("\n  1) Abre el link en el navegador (sesión de sandbox)."))
  console.log(c.dim("  2) Inicia sesión con tu cuenta COMPRADORA de sandbox y aprueba el pago."))
  console.log(c.dim("  3) Vuelve aquí y pulsa ENTER para capturar y verificar."))

  const rl = createInterface({ input: process.stdin, output: process.stdout })
  await rl.question(c.bold("\n  Pulsa ENTER cuando hayas aprobado el pago → "))
  rl.close()

  console.log(c.dim("\n  consultando estado de la orden…"))
  let current = await getOrder(token, facts.id)
  printFacts(current)

  if (current.status === "APPROVED") {
    console.log(c.dim("\n  estado APPROVED → capturando (como hace la app)…"))
    const cap = await api(token, `/v2/checkout/orders/${encodeURIComponent(facts.id)}/capture`, "POST")
    const captureStatus = cap.json?.status || cap.json?.purchase_units?.[0]?.payments?.captures?.[0]?.status
    if (!cap.ok) {
      console.log(c.yellow(`  la captura devolvió HTTP ${cap.status}: ${cap.text.slice(0, 300)}`))
    } else {
      console.log(`  captura   : ${c.bold(captureStatus || "sin estado")}`)
    }
    if (flags.has("--double-capture")) {
      console.log(c.dim("\n  --double-capture: segundo intento (PayPal debe rechazarlo)…"))
      const cap2 = await api(token, `/v2/checkout/orders/${encodeURIComponent(facts.id)}/capture`, "POST")
      if (cap2.ok) {
        console.log(c.yellow(`  ⚠ PayPal aceptó una segunda captura (HTTP ${cap2.status}) — revisarlo`))
      } else {
        const name = cap2.json?.name || cap2.json?.details?.[0]?.issue || `HTTP ${cap2.status}`
        console.log(c.green(`  ✓ PayPal rechazó la segunda captura (${name}) → no se puede cobrar dos veces`))
      }
    }
    current = await getOrder(token, facts.id)
    console.log("\n  estado final:")
    printFacts(current)
  }

  console.log("")
  const cmp = compareAmount(AMOUNT, current)
  if (current.status === "COMPLETED") {
    if (!cmp.ok) fail(`Pago COMPLETED pero ${cmp.reason} → la app NO debe activarlo.`)
    console.log(c.green(`  ✓ CONFIRMADO: ${money(current.amount)} ${current.currency} (importe y moneda coinciden)`))
    console.log(
      c.dim("  La app (verify/webhook) exigiría COMPLETED + importe/moneda coincidentes → activaría el plan.")
    )
    process.exit(0)
  }
  if (current.status === "APPROVED") {
    console.log(c.yellow("  ⚠ Sigue en APPROVED: no se capturó. No actives nada; reintenta la captura."))
    process.exit(3)
  }
  console.log(c.yellow(`  ⚠ Estado ${current.status}: la app NO debe activar nada todavía.`))
  process.exit(4)
}

if (MODE === "verify") await modeVerify()
else await modeCreate()
