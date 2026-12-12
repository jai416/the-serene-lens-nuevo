/**
 * scripts/paypal-sandbox-sim.ts
 * ---------------------------------------------------------------------------
 * SIMULADOR DE PAYPAL (offline) para validar la lógica de pagos sin navegador
 * y sin acceso a una cuenta compradora de sandbox.
 *
 * Contexto: desde Cuba, el flujo de aprobación de PayPal Sandbox (página web
 * + login de comprador) está bloqueado por la IP, así que no se puede
 * "aprobar" una orden a mano. Este script sustituye SOLO el transporte HTTP:
 * intercepta `globalThis.fetch` con un PayPal simulado en memoria y ejecuta el
 * CÓDIGO REAL del proyecto (`src/lib/paypal.ts` y `src/lib/paypal-confirmation.ts`)
 * contra él.
 *
 * Qué valida de verdad:
 *   - que `APPROVED` NO active (se exige `COMPLETED` confirmado por PayPal),
 *   - que la captura se intente UNA sola vez y solo cuando procede,
 *   - que importe y moneda se comparen contra la orden local (tolerancia de
 *     medio céntimo) y que un pago parcial/discrepante NO active,
 *   - que datos ausentes fallen cerrado,
 *   - que un error de PayPal produzca `paypal_error` (nunca un falso éxito),
 *   - que dos confirmaciones simultáneas compartan una sola captura
 *     (idempotencia en memoria de `paypal-confirmation.ts`),
 *   - que el parser de webhook entienda el payload REAL de PayPal
 *     (`id` = WH-…, `event_type`, `resource.id` = orderId) y deduplique por
 *     el id del evento,
 *   - que la creación de orden envíe intent CAPTURE, USD y el importe con 2
 *     decimales, y devuelva el enlace de aprobación (`rel: payer-action`).
 *
 * Qué NO valida (queda pendiente de un entorno con IP no bloqueada):
 *   - el contrato real de la API de PayPal (respuestas reales, errores reales),
 *   - la aprobación real en el navegador y la captura real de fondos,
 *   - la firma real del webhook (`transmission-sig`) y su entrega a la ruta,
 *   - el flujo completo dentro de la app (que además escribe en la BD real).
 *
 * Garantías:
 *   - NO hace peticiones de red: cualquier URL que no sea del PayPal simulado
 *     aborta el script (y lo deja claro).
 *   - NO toca la base de datos: no importa Prisma ni lee `DATABASE_URL`.
 *   - NO imprime credenciales (el token del sandbox simulado es una constante
 *     falsa) ni ningún valor de `.env.local`.
 *
 * Uso (no ejecutar sin autorización):
 *   npx tsx scripts/paypal-sandbox-sim.ts            # todas las escenarios
 *   npx tsx scripts/paypal-sandbox-sim.ts --only webhook
 *   npx tsx scripts/paypal-sandbox-sim.ts --verbose   # muestra el tráfico HTTP
 */

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

type Check = { pass: boolean; detail: string }

function expect(condition: boolean, message: string): Check {
  return { pass: condition, detail: message }
}

function ok(detail: string): Check {
  return { pass: true, detail }
}

function ko(detail: string): Check {
  return { pass: false, detail }
}

const VERBOSE = process.argv.includes("--verbose")
const ONLY = (() => {
  const i = process.argv.indexOf("--only")
  return i >= 0 ? String(process.argv[i + 1] ?? "") : null
})()

// ---------------------------------------------------------------------------
// PayPal simulado
// ---------------------------------------------------------------------------

type CaptureMode = "ok" | "fail500" | "fail422" | "fail422-still-approved" | "throw"
type OrderStatus = "CREATED" | "APPROVED" | "COMPLETED"

type FakeOrder = {
  id: string
  status: OrderStatus
  amount: string
  currency: string | null
  captureMode: CaptureMode
  verifyThrows: boolean
}

type FakePayPal = {
  fetch: typeof fetch
  calls: { token: number; create: number; verify: number; capture: number }
  lastCreateBody: unknown
  orders: Map<string, FakeOrder>
}

const FAKE_BASE = "https://api-m.sandbox.paypal.com"

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  })
}

function makeFakePayPal(seed?: Partial<FakeOrder>): FakePayPal {
  const orders = new Map<string, FakeOrder>()
  const calls = { token: 0, create: 0, verify: 0, capture: 0 }
  let lastCreateBody: unknown = null

  // Orden pre-sembrada: los escenarios de confirmación consultan/cierran esta
  // orden sin pasar por la creación (así el escenario queda aislado).
  const seeded: FakeOrder = {
    id: "ORDER-SIM-0001",
    status: "APPROVED",
    amount: "7.99",
    currency: "USD",
    captureMode: "ok",
    verifyThrows: false,
    ...seed
  }
  orders.set(seeded.id, seeded)

  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    const method = (init?.method ?? "GET").toUpperCase()

    if (!url.startsWith(FAKE_BASE)) {
      throw new Error(
        `SIMULADOR: se intentó salir a la red (${url}). Este script solo debe hablar con el PayPal simulado.`
      )
    }
    if (VERBOSE) console.log(`      ↳ ${method} ${url.replace(FAKE_BASE, "")}`)

    if (url.endsWith("/v1/oauth2/token")) {
      calls.token++
      return jsonResponse(200, { access_token: "SIMULATED-TOKEN", token_type: "Bearer" })
    }

    if (url.endsWith("/v2/checkout/orders") && method === "POST") {
      calls.create++
      lastCreateBody = init?.body ? JSON.parse(String(init.body)) : null
      const id = "ORDER-SIM-0001"
      orders.set(id, {
        id,
        status: "CREATED",
        amount: "7.99",
        currency: "USD",
        captureMode: "ok",
        verifyThrows: false,
        ...seed
      })
      return jsonResponse(201, {
        id,
        status: "CREATED",
        links: [
          { rel: "self", href: `${FAKE_BASE}/v2/checkout/orders/${id}` },
          { rel: "payer-action", href: `https://www.sandbox.paypal.com/checkoutnow?token=${id}` }
        ]
      })
    }

    const captureMatch = url.match(/\/v2\/checkout\/orders\/([^/]+)\/capture$/)
    if (captureMatch && method === "POST") {
      calls.capture++
      const order = orders.get(captureMatch[1])
      if (!order) return jsonResponse(404, { name: "RESOURCE_NOT_FOUND" })
      if (order.captureMode === "throw") throw new Error("Error de red simulado al capturar")
      if (order.captureMode === "fail500") {
        return jsonResponse(500, { name: "INTERNAL_SERVER_ERROR" })
      }
      if (order.captureMode === "fail422") {
        // PayPal real: 422 ORDER_ALREADY_CAPTURED significa que la orden YA está
        // capturada (otra vía lo hizo). El GET posterior devuelve COMPLETED, así
        // que el fake debe dejar ese estado o la re-verificación vería APPROVED.
        order.status = "COMPLETED"
        return jsonResponse(422, { name: "ORDER_ALREADY_CAPTURED" })
      }
      if (order.captureMode === "fail422-still-approved") {
        // Caso inconsistente (no debería ocurrir): PayPal dice ya capturada pero el
        // GET sigue devolviendo APPROVED → la app debe fallar cerrado (pending).
        return jsonResponse(422, { name: "ORDER_ALREADY_CAPTURED" })
      }
      order.status = "COMPLETED"
      return jsonResponse(201, {
        id: order.id,
        status: "COMPLETED",
        purchase_units: [
          {
            payments: { captures: [{ id: "CAP-SIM-0001", status: "COMPLETED" }] }
          }
        ]
      })
    }

    const verifyMatch = url.match(/\/v2\/checkout\/orders\/([^/]+)$/)
    if (verifyMatch && method === "GET") {
      calls.verify++
      const order = orders.get(verifyMatch[1])
      if (!order) return jsonResponse(404, { name: "RESOURCE_NOT_FOUND" })
      if (order.verifyThrows) throw new Error("Error de red simulado al verificar")
      return jsonResponse(200, {
        id: order.id,
        status: order.status,
        purchase_units: [{ amount: { value: order.amount, currency_code: order.currency ?? undefined } }]
      })
    }

    return jsonResponse(404, { name: "UNSUPPORTED_ENDPOINT", url })
  }) as typeof fetch

  return {
    fetch: fakeFetch,
    calls,
    get lastCreateBody() {
      return lastCreateBody
    },
    orders
  }
}

/**
 * Instala el PayPal simulado como `globalThis.fetch` y devuelve un restaurador.
 * El código del proyecto llama a `fetch(...)` en tiempo de ejecución, así que
 * sustituir el global basta (no hace falta monkey-patchear módulos).
 */
function installFakePayPal(fake: FakePayPal): () => void {
  const previous = globalThis.fetch
  globalThis.fetch = fake.fetch
  return () => {
    globalThis.fetch = previous
  }
}

/**
 * Prepara el entorno para que `src/lib/paypal.ts` funcione contra el simulador:
 *  - `PAYPAL_API_URL` debe ser la del sandbox (se fija antes de importar),
 *  - las credenciales son constantes falsas (el token se genera en el fake).
 */
function prepareEnv() {
  process.env.PAYPAL_API_URL = FAKE_BASE
  process.env.PAYPAL_CLIENT_ID = "SIMULATED-CLIENT-ID"
  process.env.PAYPAL_CLIENT_SECRET = "SIMULATED-CLIENT-SECRET"
}

// ---------------------------------------------------------------------------
// Escenarios
// ---------------------------------------------------------------------------

type Scenario = {
  id: string
  title: string
  expects: string
  run: () => Promise<Check[]>
}

const scenarios: Scenario[] = [
  {
    id: "create",
    title: "Crear orden: intent CAPTURE, USD, importe con 2 decimales y enlace de aprobación",
    expects: "El cuerpo enviado a PayPal es el esperado y se devuelve el link `payer-action`.",
    run: async () => {
      const fake = makeFakePayPal()
      const restore = installFakePayPal(fake)
      try {
        const { createPayPalOrder } = await import("../src/lib/paypal")
        const created = await createPayPalOrder({
          amount: 7.99,
          description: "Plan Premium",
          returnUrl: "https://example.test/pricing/success?provider=paypal",
          cancelUrl: "https://example.test/pricing"
        })
        const body = fake.lastCreateBody as {
          intent?: string
          purchase_units?: { amount?: { currency_code?: string; value?: string } }[]
          payment_source?: { paypal?: { experience_context?: { return_url?: string; user_action?: string } } }
        }
        const checks = [
          expect(fake.calls.create === 1, `1 llamada de creación (realmente ${fake.calls.create})`),
          expect(body?.intent === "CAPTURE", `intent=CAPTURE (realmente ${body?.intent})`),
          expect(body?.purchase_units?.[0]?.amount?.currency_code === "USD", "moneda USD"),
          expect(body?.purchase_units?.[0]?.amount?.value === "7.99", "importe 7.99 (2 decimales)"),
          expect(
            body?.payment_source?.paypal?.experience_context?.return_url ===
              "https://example.test/pricing/success?provider=paypal",
            "return_url sin `token=` vacío"
          ),
          expect(created.approvalUrl.includes("checkoutnow"), "se devuelve el enlace de aprobación")
        ]
        return checks
      } finally {
        restore()
      }
    }
  },
  {
    id: "approved-no-activa",
    title: "APPROVED sin captura NO activa el plan",
    expects: "Si la captura falla, el resultado es `pending` (nunca `confirmed`).",
    run: async () => {
      const fake = makeFakePayPal({ status: "APPROVED", captureMode: "fail500" })
      const restore = installFakePayPal(fake)
      try {
        const { confirmPayPalOrder } = await import("../src/lib/paypal-confirmation")
        const result = await confirmPayPalOrder("ORDER-SIM-0001", { amount: 7.99, currency: "USD" })
        return [
          expect(result.outcome === "pending", `resultado = ${result.outcome} (esperado pending)`),
          expect(fake.calls.capture === 1, `se intentó capturar 1 vez (realmente ${fake.calls.capture})`)
        ]
      } finally {
        restore()
      }
    }
  },
  {
    id: "confirmado",
    title: "APPROVED → captura → COMPLETED confirmado activa",
    expects: "`confirmed` y exactamente una captura.",
    run: async () => {
      const fake = makeFakePayPal({ status: "APPROVED" })
      const restore = installFakePayPal(fake)
      try {
        const { confirmPayPalOrder } = await import("../src/lib/paypal-confirmation")
        const result = await confirmPayPalOrder("ORDER-SIM-0001", { amount: 7.99, currency: "USD" })
        return [
          expect(result.outcome === "confirmed", `resultado = ${result.outcome} (esperado confirmed)`),
          expect(fake.calls.capture === 1, `una sola captura (realmente ${fake.calls.capture})`),
          expect(fake.calls.verify === 2, `verificación inicial + re-verificación (realmente ${fake.calls.verify})`)
        ]
      } finally {
        restore()
      }
    }
  },
  {
    id: "capture-ya-realizado",
    title: "Carrera: otra vía ya capturó (422 ORDER_ALREADY_CAPTURED)",
    expects: "La re-verificación decide: si PayPal dice COMPLETED, se confirma.",
    run: async () => {
      const fake = makeFakePayPal({ status: "APPROVED", captureMode: "fail422" })
      const restore = installFakePayPal(fake)
      try {
        const { confirmPayPalOrder } = await import("../src/lib/paypal-confirmation")
        const result = await confirmPayPalOrder("ORDER-SIM-0001", { amount: 7.99, currency: "USD" })
        return [
          expect(result.outcome === "confirmed", `resultado = ${result.outcome} (esperado confirmed)`),
          expect(fake.calls.capture === 1, `un intento de captura (realmente ${fake.calls.capture})`)
        ]
      } finally {
        restore()
      }
    }
  },
  {
    id: "capture-422-inconsistente",
    title: "PayPal inconsistente (422 pero la orden sigue APPROVED) falla cerrado",
    expects: "`pending`: nunca se confirma sin un COMPLETED verificado por la API.",
    run: async () => {
      const fake = makeFakePayPal({ status: "APPROVED", captureMode: "fail422-still-approved" })
      const restore = installFakePayPal(fake)
      try {
        const { confirmPayPalOrder } = await import("../src/lib/paypal-confirmation")
        const result = await confirmPayPalOrder("ORDER-SIM-0001", { amount: 7.99, currency: "USD" })
        return [
          expect(result.outcome === "pending", `resultado = ${result.outcome} (esperado pending)`),
          expect(fake.calls.capture === 1, `un intento de captura (realmente ${fake.calls.capture})`)
        ]
      } finally {
        restore()
      }
    }
  },
  {
    id: "error-paypal",
    title: "Error de PayPal al verificar no produce falso éxito",
    expects: "`paypal_error` y NINGUNA captura.",
    run: async () => {
      const fake = makeFakePayPal({ status: "APPROVED", verifyThrows: true })
      const restore = installFakePayPal(fake)
      try {
        const { confirmPayPalOrder } = await import("../src/lib/paypal-confirmation")
        const result = await confirmPayPalOrder("ORDER-SIM-0001", { amount: 7.99, currency: "USD" })
        return [
          expect(result.outcome === "paypal_error", `resultado = ${result.outcome} (esperado paypal_error)`),
          expect(fake.calls.capture === 0, `sin captura (realmente ${fake.calls.capture})`)
        ]
      } finally {
        restore()
      }
    }
  },
  {
    id: "importe-discrepante",
    title: "Importe incorrecto (pago parcial) NO activa",
    expects: "`mismatch` con reason=amount.",
    run: async () => {
      const fake = makeFakePayPal({ status: "APPROVED", amount: "1.00", currency: "USD" })
      const restore = installFakePayPal(fake)
      try {
        const { confirmPayPalOrder } = await import("../src/lib/paypal-confirmation")
        const result = await confirmPayPalOrder("ORDER-SIM-0001", { amount: 7.99, currency: "USD" })
        return [
          expect(result.outcome === "mismatch", `resultado = ${result.outcome} (esperado mismatch)`),
          expect(
            result.outcome === "mismatch" && result.reason === "amount",
            `reason = ${result.outcome === "mismatch" ? result.reason : "?"} (esperado amount)`
          )
        ]
      } finally {
        restore()
      }
    }
  },
  {
    id: "moneda-discrepante",
    title: "Moneda incorrecta NO activa",
    expects: "`mismatch` con reason=currency.",
    run: async () => {
      const fake = makeFakePayPal({ status: "APPROVED", amount: "7.99", currency: "EUR" })
      const restore = installFakePayPal(fake)
      try {
        const { confirmPayPalOrder } = await import("../src/lib/paypal-confirmation")
        const result = await confirmPayPalOrder("ORDER-SIM-0001", { amount: 7.99, currency: "USD" })
        return [
          expect(result.outcome === "mismatch", `resultado = ${result.outcome} (esperado mismatch)`),
          expect(
            result.outcome === "mismatch" && result.reason === "currency",
            `reason = ${result.outcome === "mismatch" ? result.reason : "?"} (esperado currency)`
          )
        ]
      } finally {
        restore()
      }
    }
  },
  {
    id: "datos-ausentes",
    title: "Importe/moneda ausentes fallan cerrado",
    expects: "`mismatch` con reason=missing_data.",
    run: async () => {
      const fake = makeFakePayPal({ status: "APPROVED", amount: "0", currency: null })
      const restore = installFakePayPal(fake)
      try {
        const { confirmPayPalOrder } = await import("../src/lib/paypal-confirmation")
        const result = await confirmPayPalOrder("ORDER-SIM-0001", { amount: 7.99, currency: "USD" })
        return [
          expect(result.outcome === "mismatch", `resultado = ${result.outcome} (esperado mismatch)`),
          expect(
            result.outcome === "mismatch" && result.reason === "missing_data",
            `reason = ${result.outcome === "mismatch" ? result.reason : "?"} (esperado missing_data)`
          )
        ]
      } finally {
        restore()
      }
    }
  },
  {
    id: "dos-simultaneas",
    title: "Dos confirmaciones simultáneas → una sola captura",
    expects: "Ambas confirman y el fake registra UNA captura (idempotencia).",
    run: async () => {
      const fake = makeFakePayPal({ status: "APPROVED" })
      const restore = installFakePayPal(fake)
      try {
        const { confirmPayPalOrder } = await import("../src/lib/paypal-confirmation")
        const [a, b] = await Promise.all([
          confirmPayPalOrder("ORDER-SIM-0001", { amount: 7.99, currency: "USD" }),
          confirmPayPalOrder("ORDER-SIM-0001", { amount: 7.99, currency: "USD" })
        ])
        return [
          expect(a.outcome === "confirmed", `primera = ${a.outcome}`),
          expect(b.outcome === "confirmed", `segunda = ${b.outcome}`),
          expect(fake.calls.capture === 1, `capturas = ${fake.calls.capture} (esperado 1)`),
          expect(fake.calls.verify === 2, `verificaciones = ${fake.calls.verify} (esperado 2: una vez compartida)`)
        ]
      } finally {
        restore()
      }
    }
  },
  {
    id: "webhook",
    title: "Parsing del webhook real de PayPal (id WH-…, event_type, resource.id)",
    expects: "orderId = resource.id y la deduplicación usa el id del evento (WH-…).",
    run: async () => {
      const { parsePayPalWebhook, webhookDedupKey } = await import("../src/lib/paypal-confirmation")
      const body = {
        id: "WH-9AB12345CD",
        event_version: "1.0",
        event_type: "CHECKOUT.ORDER.APPROVED",
        resource_type: "checkout-order",
        resource: { id: "ORDER-SIM-0001", status: "APPROVED" },
        create_time: "2026-12-12T10:00:00Z"
      }
      const parsed = parsePayPalWebhook(body)
      const dedup = webhookDedupKey(parsed)

      // Evento de captura (el que llega tras cobrar de verdad): resource.id es
      // el CAP-… y la orden está en supplementary_data.related_ids.order_id.
      const captureBody = {
        id: "WH-77777777ZZ",
        event_type: "PAYMENT.CAPTURE.COMPLETED",
        resource: {
          id: "CAP-SIM-0001",
          status: "COMPLETED",
          supplementary_data: { related_ids: { order_id: "ORDER-SIM-0001" } }
        }
      }
      const parsedCapture = parsePayPalWebhook(captureBody)

      return [
        expect(parsed.orderId === "ORDER-SIM-0001", `orderId = ${parsed.orderId} (esperado ORDER-SIM-0001)`),
        expect(parsed.eventType === "CHECKOUT.ORDER.APPROVED", `eventType = ${parsed.eventType}`),
        expect(dedup === "WH-9AB12345CD", `clave de dedup = ${dedup} (esperado WH-9AB12345CD)`),
        expect(
          parsedCapture.orderId === "ORDER-SIM-0001",
          `orderId del evento de captura = ${parsedCapture.orderId} (esperado ORDER-SIM-0001)`
        ),
        expect(
          webhookDedupKey(parsedCapture) === "WH-77777777ZZ",
          `dedup del evento de captura = ${webhookDedupKey(parsedCapture)}`
        )
      ]
    }
  }
]

// ---------------------------------------------------------------------------
// Ejecución
// ---------------------------------------------------------------------------

async function main() {
  prepareEnv()

  const selected = ONLY ? scenarios.filter((s) => s.id === ONLY) : scenarios
  if (selected.length === 0) {
    console.error(`Escenario desconocido: ${ONLY}`)
    process.exit(1)
  }

  console.log("\n=== SIMULADOR DE PAYPAL (offline, sin red, sin BD) ===\n")

  let passed = 0
  let failed = 0

  for (const scenario of selected) {
    console.log(`▶ ${scenario.id}: ${scenario.title}`)
    console.log(`  Objetivo: ${scenario.expects}`)
    let checks: Check[] = []
    try {
      checks = await scenario.run()
    } catch (err) {
      checks = [ko(`excepción inesperada: ${err instanceof Error ? err.message : String(err)}`)]
    }
    for (const check of checks) {
      console.log(`  ${check.pass ? "✓" : "✗"} ${check.detail}`)
      if (check.pass) passed++
      else failed++
    }
    console.log("")
  }

  console.log(`=== Resultado: ${passed} comprobaciones OK · ${failed} fallidas ===`)
  console.log(
    failed === 0
      ? "Lógica de confirmación validada contra el PayPal simulado.\n"
      : "Hay comprobaciones fallidas: revisa el escenario.\n"
  )
  process.exit(failed === 0 ? 0 : 1)
}

main().catch((err: unknown) => {
  console.error("\nERROR:", err instanceof Error ? err.message : String(err))
  process.exit(1)
})
