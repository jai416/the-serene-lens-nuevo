# Pagos en The Serene Lens

> Estado verificado contra el código el **2026-12-22** (base `origin/main` = `8d839ff`, que ya incluye TropiPay #24).
> Fuente de verdad de precios: `src/lib/pricing.ts`. Clientes: `src/lib/paypal.ts`, `src/lib/qvapay.ts`,
> `src/lib/tropipay.ts`, `src/lib/transfer-payment.ts`.

## Pasarelas — resumen

| Pasarela | Moneda | Estado en `main` | Flags / variables | Cobrar hoy |
|----------|--------|------------------|------------------|------------|
| **Transfermóvil** | CUP | **Operativo** (validación manual) | `TRANSFER_ACCOUNT`, `TRANSFER_HOLDER` | ✅ `/pricing/transfermovil` → `/admin/transfers` |
| **QvaPay** | USD | **Checkout ACTIVO en producción** (health 2026-12-17; ver `ESTADO.md`) | `NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED=true` | ✅ con dinero real **solo tras el smoke test pendiente** |
| **PayPal** | USD | Código endurecido, **checkout apagado**, en **sandbox** | `PAYPAL_CHECKOUT_ENABLED` / `NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED` | ❌ (PayPal no admite cuentas de residentes en Cuba) |
| **TropiPay** | EUR | **Integrado en `main`** (PR #24); **no desplegado en producción**, sin credenciales | `NEXT_PUBLIC_TROPIPAY_ENABLED` (flag de build) + `TROPIPAY_*` |

- **Transfermóvil (CUP)** — método real para clientes en Cuba. Validación manual (ver flujo abajo).
  **Habilitación comercial:** contrato Bulevar MiTransfer (transfermovil.etecsa.cu → anexo → Joven Club).
- **QvaPay (USD)** — canal internacional desde Cuba. Integración **COMPLETA** en código (factura + webhook
  HMAC + verificación directa + activación atómica), credenciales aplicadas en Render y **checkout ACTIVO
  en producción** (según `ESTADO.md`, 2026-12-21). ⚠️ **Sin smoke test con dinero real**: pasar de
  "activo" a "verificado con dinero" requiere una compra pequeña real, autorizada por el dueño
  (ver sección QvaPay).
- **PayPal (USD)** — código completo y endurecido (PHASE 2/2.1), pero **DESHABILITADO por defecto**
  porque **PayPal no admite cuentas de residentes en Cuba** (fuente oficial: lista worldwide sin CU).
  En Render apunta a **sandbox** (`PAYPAL_API_URL=https://api-m.sandbox.paypal.com`) ⇒ no cobra dinero
  real. El código se conserva por si existiera una cuenta admitida en otro país; para habilitar la API
  y el botón **basta UNA de las dos flags** en `true` (`PAYPAL_CHECKOUT_ENABLED` o
  `NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED` — `isPaypalCheckoutEnabled()` las evalúa con `||`).
- **TropiPay (EUR, tarjeta)** — **integrado en `main`** (PR #24) pero **NO desplegado en producción**
  (el deploy activo es anterior al merge) y **APAGADO por defecto**: faltan las credenciales de la
  cuenta TropiPay (`TROPIPAY_CLIENT_ID/SECRET/WEBHOOK_SECRET` en Render) + el flag de build
  `NEXT_PUBLIC_TROPIPAY_ENABLED=true` + redeploy (ver sección TropiPay). Cobra en **EUR** (importes en
  céntimos) con el precio derivado de la tasa `TROPIPAY_EUR_RATE` (ver sección TropiPay).

## Planes y Precios

### Suscripciones (USD)

| Plan | ID | Mensual | Anual | Análisis |
|------|----|---------|-------|----------|
| Essential | `FREE` | Gratis | — | 3 al mes |
| Premium | `PREMIUM` | $7.99 | $79.99 | Ilimitados |
| Pro | `PRO` | $9.99 | $99.99 | Ilimitados |
| Pro+ | `PRO_PLUS` | $14.99 | $199.99 | Ilimitados |
| Esteticista | `ESTHETICIAN` | $49.99 | $499.99 | Ilimitados + 200 clientes |

> Todos los usuarios **registrados** reciben además una **prueba de Premium de 7 días**
> (`trialEndsAt` se fija en el registro y en el login con OAuth).

> El precio en CUP se deriva de `NEXT_PUBLIC_CUP_FALLBACK` (por defecto `500`): `priceCUP = precioUSD × tasa`.
> No hay una tabla de precios en CUP aparte, así que no puede desincronizarse del catálogo.

### Packs de Análisis

| Pack | ID | Análisis | Precio USD |
|------|----|----------|-----------|
| Pack Básico | `BASIC` | 3 | $1.99 |
| Pack Popular | `POPULAR` | 5 | $4.99 |
| Pack de 10 | `PACK_10` | 10 | $4.99 |
| Pack Avanzado | `ADVANCED` | 15 | $6.99 |
| Pack de 25 | `PACK_25` | 25 | $9.99 |

Los créditos de pack **caducan a los 30 días** (`PACK_EXPIRY_DAYS`) y se consumen antes que los del plan.
El pack "más popular" de la web es `PACK_10` (`popular: true`).

## Métodos de Pago

### PayPal (USD) — DESHABILITADO por defecto (flag)

- **Flag**: `isPaypalCheckoutEnabled()` en `src/lib/paypal.ts`.
  ```ts
  return process.env.PAYPAL_CHECKOUT_ENABLED === "true" || process.env.NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED === "true"
  ```
  ⇒ **basta con una de las dos flags** para habilitar la API y el botón.
  (La documentación anterior decía que había que poner **las dos** — incorrecto.)
  Solo se bloquea la CREACIÓN (`create`, `create-pack`, `gift` → `503`); `verify` y `webhook` siguen
  activos para órdenes existentes. `create-guide` **no** comprueba el flag (solo `isPaypalConfigured()`).
- **Flujo**: CreateOrder → usuario autoriza → webhook `CHECKOUT.ORDER.APPROVED` → **captura con
  `PayPal-Request-Id` estable por orden** (`capture-order-{orderId}`; la garantía primaria es el reclamo
  atómico de BD) → plan activado solo con `COMPLETED`.
- **Endurecimiento PHASE 2/2.1**: verificación de firma oficial del webhook
  (`verify-webhook-signature` + `PAYPAL_WEBHOOK_ID`, fail-closed), importe/moneda contra la orden local
  (tolerancia `AMOUNT_EPSILON = 0.005`, medio céntimo), idempotencia verify+webhook (reclamo
  `pending → completed`), `returnUrl` sin `token=` vacío, health con diagnóstico PayPal sin secretos.
- **Endpoints**: `/api/payments/create`, `create-pack`, `create-guide`, `gift`, `webhook`, `verify`, `verify-guide`
- **CSRF protegido**: todos los endpoints de cobro validan `validateCsrf()` (el webhook no, lo llama PayPal)
- **Entorno**: `PAYPAL_API_URL` — `https://api-m.sandbox.paypal.com` (sandbox) o `https://api-m.paypal.com`
  (producción). En `render.yaml` está puesto **sandbox**.
- **Variables**: `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_API_URL`, `PAYPAL_WEBHOOK_ID`
  (obligatoria para verificar la firma), `PAYPAL_CHECKOUT_ENABLED`, `NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED`

### QvaPay (USD) — canal internacional, checkout ACTIVO (sin smoke test con dinero real)

- **Estado verificado (2026-12-17, health de producción; `ESTADO.md` 2026-12-21)**: credenciales
  `QVAPAY_APP_ID` / `QVAPAY_APP_SECRET` **presentes y válidas** en Render y
  `NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED=true` aplicada ⇒ el health reporta
  `ok · Configurado · checkout: activo`. (El sondeo de negocio del 2026-12-16 respondía
  `403 KYC_REQUIRED` ⇒ el bloqueo era de **cuenta**, no de código; ya resuelto a efectos del checkout.)
  ⇒ **el botón de QvaPay está visible en `/pricing`**.
- **Flujo**: `POST /api/payments/create-qvapay` (plan o pack) → factura QvaPay (`POST /v2/create_invoice`)
  → el cliente paga en `qvapay.com/pay/{uuid}` → **webhook firmado** `POST /api/payments/webhook-qvapay`
  → verificación **directa** a QvaPay (`POST /v2/transactions/:uuid` → `status: paid`) → importe ±0.005 →
  activación atómica (plan/pack con `provider: "qvapay"`) → o bien el usuario vuelve a
  `/pricing/success?transaction_uuid=…` y `/api/payments/verify-qvapay` confirma (espejo de verify).
- **Seguridad**: HMAC-SHA256 del cuerpo crudo con `app-secret` vs `x-qvapay-signature` +
  `x-qvapay-timestamp` (ventana ±300 s, anti-replay), **fail-closed** (`401` firma inválida,
  `400` headers ausentes, `503` sin configurar); tope de cuerpo **64 KB** (`413`); traza del evento
  acotada a 4.000 chars; dedup por `transaction_uuid` en `webhookEvent`; **rate-limit** en verify
  (10/min por usuario+IP); **lock de intención** en create (dos llamadas simultáneas → UNA factura).
- **Variables**: `QVAPAY_APP_ID`, `QVAPAY_APP_SECRET` (credenciales de "Mis Aplicaciones"),
  `QVAPAY_API_URL` (opcional, default `https://api.qvapay.com`),
  `NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED` (muestra/oculta el botón en `/pricing`; se lee en BUILD →
  cambiarlo exige redeploy).
- **Cobro directo (mueve fondos al instante)**: `chargeQvaPayUser()` (`POST /v2/charge`) para usuarios
  que autorizaron pagos a la app. **QvaPay NO deduplica por `remote_id`: usa `idempotency_key`**
  (8–64 chars `[A-Za-z0-9._-]`, se recuerda 24 h) ⇒ `buildQvaPayIdempotencyKey(scope, id)` la genera
  de forma determinista por cobro (nunca por cliente). Semántica: misma clave+mismos datos ⇒ `200` con
  `duplicate: true` (no cobra otra vez) · misma clave en curso ⇒ `409 DUPLICATE_REQUEST` · misma clave
  con otros datos ⇒ `422 IDEMPOTENCY_KEY_REUSED`. Exige `auth_secret` (obligatorio desde el
  24 dic 2026) y el permiso `allowed_payment_auth`.
- **Errores de la API tipados** (`QvaPayApiError` con `status`/`code`/`retryAfter`/`fee`/`total`) y su
  traducción a HTTP en `/api/payments/create-qvapay`: `429 RATE_LIMITED` ⇒ **429** con el
  `retry_after` · `409 DUPLICATE_REQUEST` ⇒ **409** · `422` ⇒ **409** · credenciales inválidas /
  `WEBHOOK_NOT_ALLOWED` / `KYC_REQUIRED` ⇒ **503** (problema de configuración, no del usuario).
  Nunca se filtra el cuerpo crudo de QvaPay al cliente.
- **MCP de QvaPay** (`@qvapay/mcp-server`) para operación de comerciante desde el agente:
  `qvapay_create_invoice`, `qvapay_modify_invoice`, `qvapay_charge_user`, `qvapay_app_transactions`,
  `qvapay_transaction_detail`, `qvapay_merchant_info`, `qvapay_merchant_balance`.
- **Health**: `checks.qvapay` informa `ok`/`disabled` + estado del checkout SIN valores;
  `disabled` es el estado esperado mientras no se configure y **no** degrada el health.
- **Estado (2026-12-22)**: credenciales en Render y **checkout ACTIVO en producción** (verificado por el
  health, ver `ESTADO.md`). ⚠️ **Sin smoke test con dinero real**: pendiente una compra pequeña con
  autorización del dueño. El webhook sigue necesitando la URL
  `{APP_URL}/api/payments/webhook-qvapay` y la URL de Éxito `{APP_URL}/pricing/success` en el panel de
  QvaPay. Script de verificación: `npx tsx scripts/verificar-qvapay-golive.ts`.

### TropiPay (EUR, tarjeta) — **en `main` desde PR #24, apagado sin credenciales**

> Integración **mergeada en `origin/main`** (PR #24, 2026-12-21). Estado real: **NO desplegada en
> producción** (el deploy activo es anterior al merge) y **apagada**: faltan las credenciales
> `TROPIPAY_*` en Render + `NEXT_PUBLIC_TROPIPAY_ENABLED=true` (flag de BUILD ⇒ redeploy). El
> checkout activa el cobro solo con credenciales válidas; mientras tanto no cobra nada.

- **Flujo**: `POST /api/payments/tropipay/create` (CSRF + sesión + rate-limit) → se crea una *payment card*
  (paylink) en TropiPay → el cliente paga con tarjeta → `POST /api/payments/webhook-tropipay` →
  activación atómica (`claimPaymentCompletion`) → traza en `WebhookEvent` con índice único.
- **Precio en EUR**: `src/lib/pricing-fx.ts` convierte el precio de catálogo en USD a EUR con la tasa
  `TROPIPAY_EUR_RATE` (por defecto `0.92`) y lo redondea a céntimos ⇒ **lo que se muestra es lo que se cobra**.
  No hay tabla de precios EUR fija que pueda desincronizarse de la tasa.
- **Firma del webhook** (dos formas, fail-closed):
  1. Cabecera `x-tropipay-signature` = HMAC-SHA256 hex del cuerpo crudo con `TROPIPAY_WEBHOOK_SECRET`
     (preferida: **cubre todo el cuerpo**).
  2. Campo `signatureV3` / `signature` dentro del payload =
     `sha256(bankOrderCode + apiKey + sha1(apiSecret) + originalCurrencyAmount)`
     (fallback: cubre referencia e importe, **no** el estado del evento).
  Respuestas: `503` sin configuración · `400` sin firma · `401` firma inválida · `413` cuerpo >64 KB ·
  `429` rate-limit (60/min por IP).
- **Estados**: el vocabulario real de TropiPay es `transaction_completed` / `transaction_failed`
  (se normalizan quitando separadores). **Solo `COMPLETED` activa.**
- **Importe**: tolerancia `AMOUNT_EPSILON_CENTS = 5` (0,05 EUR) contra la orden local.
- **Reconciliación manual**: TropiPay **no expone consulta de estado** de una payment card ⇒ si el webhook
  se pierde el pago queda huérfano. Botón de emergencia: `POST /api/admin/payments/reconcile-tropipay`
  (sólo ADMIN + CSRF + `confirmed: true` explícito + reclamo atómico + traza en `WebhookEvent` y `AuditLog`).
  No mueve dinero: sólo marca el pago como cobrado en nuestro sistema.
- **Variables**: `TROPIPAY_CLIENT_ID`, `TROPIPAY_CLIENT_SECRET`, `TROPIPAY_WEBHOOK_SECRET`,
  `TROPIPAY_SERVER` (el SDK apunta a **desarrollo** `https://tropipay-dev.herokuapp.com` por defecto ⇒
  en producción hay que fijar el servidor), `TROPIPAY_EUR_RATE`, `NEXT_PUBLIC_TROPIPAY_ENABLED` (botón en
  `/pricing`; se lee en BUILD ⇒ exige redeploy).
- **Health**: `checks.tropipay` informa presencia de credenciales, entorno (desarrollo/producción) y estado
  del checkout, **sin valores**.

### TropiPay (EUR, tarjeta) — canal internacional con tarjeta, APAGADO a falta de credenciales
- **Flujo**: `POST /api/payments/tropipay/create` (plan) → se crea el pago local en `pending`
  (`Payment` con `provider: "tropipay"`, `currency: "EUR"`, `amountUsd` = precio de catálogo USD) →
  se pide a TropiPay una **payment card** y se devuelve su `shortUrl` → el cliente paga con tarjeta en
  la pasarela de TropiPay → **webhook firmado** `POST /api/payments/webhook-tropipay` → se comprueba
  el estado **pagado** y el **importe exacto** → **reclamo atómico** y activación del plan
  (`Subscription` + `user.plan`) → dedup por `reference`.
- **Identificadores**: `reference` = **id del `Payment`** local (viaja a TropiPay y es la clave de
  idempotencia/dedup); `remoteId` = **id de la payment card** devuelto por TropiPay.
- **SDK**: `sertropipay` (v1.4.9) **no publica tipos** ⇒ declaración propia en
  `src/types/sertropipay.d.ts`. El SDK lee `TROPIPAY_*` **al importarse** ⇒ se carga con `import()`
  dinámico en `src/lib/tropipay.ts` (así el build no depende de credenciales). Métodos usados:
  `Authorize()` (token) y `CreatePaymentCard(payload)`.
- **Importes (EUR)**: `src/lib/pricing-fx.ts` — **el precio en euros se DERIVA de la tasa**:
  `precio EUR = round2(precio USD × TROPIPAY_EUR_RATE)` con tasa por defecto **0,92** (1 USD ≈ 0,92 EUR)
  ⇒ un único sitio donde cambiar el precio en euros (`TROPIPAY_EUR_RATE` en el entorno). Ejemplos:
  PREMIUM 7,99 $ → **7,35 €** · PRO 9,99 $ → 9,19 € · PRO+ 14,99 $ → 13,79 € · ESTHETICIAN 49,99 $ → 45,99 €
  · PRO+ ANUAL 199,99 $ → 183,99 €. Todo se redondea a céntimos (`eurCentsFor`) ⇒ **lo que se muestra
  es exactamente lo que se cobra** (test: el número del rótulo × 100 === céntimos enviados).
  El rótulo usa formato español: **"7,35 €"**.
- **Vocabulario de eventos**: TropiPay notifica con **`transaction_completed`** y
  **`transaction_failed`**. El webhook acepta ambos (y los nombres propios genéricos `paid`,
  `completed`, `confirmed`, `success`) ⇒ **`transaction_completed` activa** y **`transaction_failed`
  no activa**. `approved` **NO** activa (aprobado ≠ cobrado; mismo criterio que el hardening de PayPal).
- **Firma del webhook — dos formas (fail-closed)**:
  1. **Cabecera `x-tropipay-signature`** = HMAC-SHA256 hexadecimal del **cuerpo crudo** con
     `TROPIPAY_WEBHOOK_SECRET` ⇒ cubre **todo** el cuerpo (preferida). Códigos: `503` sin secreto,
     `400` sin firma, `401` firma inválida.
  2. **Firma en el propio payload** (`signatureV3`, o `signature`) ⇒ `sha256(bankOrderCode + apiKey
     + sha1(apiSecret) + originalCurrencyAmount)`, con `apiKey` = `TROPIPAY_CLIENT_ID` y `apiSecret`
     = `TROPIPAY_CLIENT_SECRET`; comparación con `timingSafeEqual` (se aceptan las dos
     representaciones del sha1 — hex y base64 — y varias representaciones del importe). Se usa
     **sólo si no viene la cabecera**.
  ⚠️ **Riesgo residual del `signatureV3`**: al no cubrir el **estado**, una firma válida podría
  reusarse con otro `eventType`. Mitigaciones aplicadas: se prefiere la HMAC de cabecera, el
  **importe debe coincidir exactamente** (±5 céntimos), dedup por `reference` y `WebhookEvent`
  único. Para eliminar el riesgo por completo: usar la cabecera HMAC (o un secreto en la URL del
  webhook) y exigir `TROPIPAY_WEBHOOK_SECRET` en Render.
- **Importe obligatorio**: si el payload no trae importe (o no coincide con el de la orden ±5
  céntimos) **no se activa** (dato ausente = falla cerrada).
- **Seguridad**: HMAC-SHA256 del cuerpo crudo con `TROPIPAY_WEBHOOK_SECRET` vs la cabecera
  `x-tropipay-signature`, comparado con `timingSafeEqual`; **fail-closed**: `503` sin secreto
  configurado, `400` sin cabecera, `401` firma inválida; tope de cuerpo **64 KB** (`413`); traza del
  evento acotada; **rate-limit** en el webhook; reclamo atómico (`claimPaymentCompletion`) ⇒ dos
  entregas simultáneas activan **una sola vez** (`AlreadyActivatedError` / `DuplicateWebhookError` ⇒
  respuesta `duplicate: true`, sin volver a activar). **Importe obligatorio**: si el payload no trae
  importe (o no coincide con el de la orden ±5 céntimos) **no se activa** (dato ausente = falla
  cerrada). **`approved` NO activa**: aprobado ≠ cobrado (mismo criterio que el hardening de PayPal).
- **Variables**: `TROPIPAY_CLIENT_ID`, `TROPIPAY_CLIENT_SECRET`, `TROPIPAY_WEBHOOK_SECRET`,
  `TROPIPAY_SERVER` (⚠️ el **default del SDK es el servidor de DESARROLLO**
  `https://tropipay-dev.herokuapp.com` ⇒ hay que fijar la URL de **producción**),
  `TROPIPAY_EUR_RATE` (def. 0.92) y `NEXT_PUBLIC_TROPIPAY_ENABLED` (muestra/oculta el botón
  "Pagar con tarjeta" en `/pricing`; se lee en BUILD ⇒ cambiarlo exige redeploy).
- **Health**: `checks.tropipay` informa `ok`/`disabled` + **entorno** (desarrollo/producción según
  `TROPIPAY_SERVER`) + `checkout: activo|inactivo` **sin exponer ningún valor**; `disabled` es el
  estado esperado y **no** degrada el health.
- **`verify-tropipay` (sólo lectura)**: `POST /api/payments/verify-tropipay` (`{paymentId}`) — CSRF +
  sesión + rate-limit 10/min por usuario+IP + ownership (dueño o ADMIN). Informa si el webhook **ya
  activó** el pago (`completed:true` / `alreadyCompleted:true`) o si sigue pendiente. **NO activa**
  nada: el SDK `sertropipay` no expone consulta de estado de una payment card ⇒ no se puede
  confirmar un pago bajo demanda.
- **Reconciliación manual (botón de emergencia)**: `POST /api/admin/payments/reconcile-tropipay`
  (**sólo ADMIN**) con `{paymentId | reference, confirmed: true, note?}` ⇒ fuerza la activación
  cuando el administrador **confirma en el panel de TropiPay** que el dinero entró (p. ej. el
  webhook se perdió). Valida CSRF, limita a 10/min por admin, exige la confirmación explícita
  (`confirmed: true`), exige que el pago sea de TropiPay, es **idempotente** (si ya estaba `completed`
  devuelve `alreadyCompleted`) y deja **auditoría** (`AuditLog`, acción `payment.reconcile.tropipay`)
  con el `note` del admin. No se puede usar para activar un pago que no se ha recibido: es una
  confirmación manual del operador.
- **Pendiente para activar**: credenciales de la cuenta TropiPay (el usuario las tenía pero **no
  están en disco**: hay que volver a pedirlas) → escribirlas en Render → `TROPIPAY_SERVER` de
  producción → webhook URL `{APP_URL}/api/payments/webhook-tropipay` en el panel de TropiPay →
  `NEXT_PUBLIC_TROPIPAY_ENABLED=true` + **redeploy** (Render no reinicia al cambiar env vars) →
  smoke test real con autorización.

### Transfermóvil (CUP)

- Solo para suscripciones en CUP desde Cuba.
- **Proceso**:
  1. Usuario solicita pago → admin genera referencia (`TRF-YYYYMMDD-XXXXXX`)
  2. Usuario transfiere por Transfermóvil
  3. **Validador** confirma con `/validar REF` (o desde `/admin/transfers`)
  4. **Admin** activa con `/activar REF` → crea la suscripción y el pago
- **Estados** de `TransferPayment`: `pending` → `validated` → `activated`, más `cancelled` (botón
  **Rechazar** → `POST /api/payments/cancel-transfer`; no se puede deshacer).
- **Endpoints**: `create-transfer`, `validate-transfer`, `activate-transfer`, `cancel-transfer`
  (los tres últimos exigen sesión + rol + CSRF).

#### Registro manual del ID de la transferencia
El cliente **registra el ID que puso en su transferencia** para que el admin no tenga que buscarlo a mano
en el estado de cuenta:

- Página: **`/pricing/transfermovil`** (muestra cuenta y titular de Transfermóvil).
- Endpoint: **`POST /api/payments/transfermovil/manual`** (`referenceCode`, `plan`, `email`,
  `amountCUP` opcional). Requiere sesión (el correo debe coincidir con el de la cuenta) y CSRF;
  límite **5 peticiones / 10 min por IP**. Reutiliza `TransferPayment`: **sin cambios de esquema ni
  migraciones**.
- Si el `referenceCode` corresponde a un pago ya creado por el sistema, lo enlaza; si no, **crea** el pago
  en `pending`.
- El admin lo ve en **`/admin/transfers`** ⇒ **Validar** (`pending` → `validated`) ⇒ **Activar**
  (cambio atómico de estado + `user.plan` + `Subscription` activa + `Payment` `completed`).
- Procedimiento completo y verificación: `.opencode/reports/cobro-manual-cup.md`.

### Gift (regalo)
- El usuario compra un pack de regalo (`/api/payments/gift`) y lo redimee con un código
  (`/api/payments/redeem-gift`).
- El webhook y `/api/payments/verify` detectan la orden del regalo y activan **solo** el regalo
  (el comprador no recibe pack ni suscripción; el destinatario canjea con el código).
- Límites anti-abuso: 2 regalos/día por usuario y 5 canjes/hora.

## IA y pagos
- **Asistente IA** (Telegram `/asistente`): Groq `openai/gpt-oss-120b`
- Límites diarios: Premium 10, Pro 25, Pro+ 50, Esteticista 100 (`ASISTENTE_LIMITS` en
  `src/lib/telegram-handlers.ts`; el ADMIN no tiene límite).

## Solución de Problemas

### PayPal: usuario pagó pero no recibe el plan
1. Verificar en `/admin/payments` si el webhook llegó
2. Si `PAYPAL_API_URL` no está en Render Dashboard → el default es producción (¡cuidado: en `render.yaml` está sandbox!)
3. `GET /api/health?deep=1` → `checks.paypalDeep` dice si el servidor llega a PayPal y si las credenciales sirven
4. Contactar a PayPal Support si el webhook no llega

### Transfermóvil: nadie valida
1. `POST /api/cron/keep-alive` mantiene el bot activo
2. `/pendientes` para ver transferencias pendientes, o `/admin/transfers`
3. Si el bot no responde, revisar logs en `/admin/logs`

### QvaPay: el botón no aparece en /pricing
1. Revisar `NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED` en Render → debe ser `true`
2. Es una variable de BUILD: guardar el cambio **sí** fuerza redeploy (o redeploy manual)
3. Sin `QVAPAY_APP_ID`/`QVAPAY_APP_SECRET` la creación responde `503` aunque el botón esté visible

### QvaPay: webhook responde 401/400/503
- `401` → firma inválida: el `app-secret` del panel no coincide con `QVAPAY_APP_SECRET` (rotación pendiente)
- `400` → faltan headers `x-qvapay-signature`/`x-qvapay-timestamp`, cuerpo >64 KB, o `transaction_uuid` ausente
- `503` → `QVAPAY_APP_ID`/`QVAPAY_APP_SECRET` no configurados (fail-closed: nada se procesa)
- Timestamp fuera de ±300 s → rechazo anti-replay: revisar reloj del servidor

### QvaPay: el cliente pagó pero no se activó
1. `/admin/payments` → columna **Proveedor** (QvaPay) y estado del pago
2. La activación exige la consulta directa a QvaPay (`status: paid`) + importe exacto: si el webhook
   falla, el usuario puede volver a `/pricing/success` con `transaction_uuid` (verify-qvapay)
3. Webhook URL del panel debe apuntar a `{APP_URL}/api/payments/webhook-qvapay` (https)

### QvaPay: errores al crear el cobro
- `429` ⇒ rate limit del proveedor (`/v2/charge`: 1 req/s por app y 1 cada 3 s por usuario;
  `create_invoice`: 120 facturas/min por app). El mensaje incluye el `retry_after`.
- `409` ⇒ `DUPLICATE_REQUEST`: la misma `idempotency_key` sigue en curso. **Reintenta con la MISMA
  clave** ⇒ QvaPay devolverá el cobro original con `duplicate: true`.
- `422` ⇒ `IDEMPOTENCY_KEY_REUSED`: la clave se reutilizó con otros datos (usuario/monto/remote_id
  distintos). **Genera una clave nueva** con `buildQvaPayIdempotencyKey(scope, id)`.
- `503` ⇒ `APP_CREDENTIALS_MISSING`/`INVALID`, `WEBHOOK_NOT_ALLOWED` (la URL de webhook no es https o
  es interna) o `KYC_REQUIRED`. Revisar credenciales en Render y la URL de webhook en el panel.

### TropiPay: el cliente pagó pero no se activó
1. `/admin/payments` → columna **Proveedor** (TropiPay) y estado del pago (`pending` = el webhook
   aún no llegó o fue rechazado)
2. La activación exige **webhook firmado** + **importe exacto en céntimos**. Si el webhook falló o
   se perdió: (a) `POST /api/payments/verify-tropipay` (`{paymentId}`) para **ver** el estado
   (sólo lectura, no activa); (b) si el panel de TropiPay confirma que el dinero entró ⇒
   `POST /api/admin/payments/reconcile-tropipay` (`{paymentId|reference, confirmed:true, note}`) para
   **forzar la activación** con auditoría.
3. Webhook URL del panel de TropiPay: `{APP_URL}/api/payments/webhook-tropipay` (https) y el secreto
   debe coincidir con `TROPIPAY_WEBHOOK_SECRET` en Render
4. `reference` = id del `Payment`: es lo que empareja el webhook con el pago local (si no coincide,
   el webhook responde "pago no encontrado")
5. Si el webhook responde `401` ⇒ la firma no valió: puede venir en la cabecera
   `x-tropipay-signature` (HMAC del cuerpo con `TROPIPAY_WEBHOOK_SECRET`) o en el payload
   (`signatureV3`/`signature`). Si responde `400` ⇒ no llegó **ninguna** firma ⇒ revisar qué envía
   TropiPay y si `TROPIPAY_WEBHOOK_SECRET` está definido.

### TropiPay: errores al crear el cobro
- El botón no aparece en `/pricing` ⇒ `NEXT_PUBLIC_TROPIPAY_ENABLED=true` + **redeploy** (variable de
  BUILD); `TROPIPAY_SERVER` debe apuntar a **producción**, no al servidor de desarrollo del SDK
- `503` ⇒ faltan `TROPIPAY_CLIENT_ID`/`TROPIPAY_CLIENT_SECRET`, o `NEXT_PUBLIC_APP_URL` no empieza
  por `https://` (el botón se oculta, pero la API responde 503 igual)
- `502` ⇒ TropiPay rechazó la creación del enlace (no se filtra su respuesta al cliente) ⇒ revisar
  credenciales/scope y los métodos de pago solicitados (`EXT`, `TPP`)
- `400` ⇒ plan inexistente, plan gratuito o importe no calculable
- `401`/`403`/`429` ⇒ sesión, CSRF o límite de peticiones (10/min por IP)
- Un pago `pending` equivalente se **reutiliza**: no se crean varios paylinks cobrables del mismo plan

### La app da error 500 en pagos (admin/payments o admin/analytics)
Síntoma: `The column "Payment.paypalOrderId" does not exist in the current database`.
Causa: el schema de Prisma se actualizó en código pero no en la base de datos.
Solución: `npx prisma db push` (revisar antes el diff con `prisma migrate diff`).

### Reembolsos
- Política completa en `/refunds`
- Suscripciones: reembolso completo primeros 7 días
- Packs no usados: reembolso en 7 días
- Guías digitales: no reembolsables
- PayPal: gestionar desde el panel de PayPal
- Transfermóvil: el admin cancela desde `/admin/transfers` (botón **Rechazar**)

## Notas
- Anual = mismo flujo que mensual, periodo de 365 días
- El plan se compara por su **plan base** (sin `_ANNUAL`): un `ESTHETICIAN_ANNUAL` tiene los mismos
  accesos que `ESTHETICIAN` (ver `basePlan()` en `src/lib/pricing.ts`)
- Ninguna pasarela activa un plan por su cuenta: el estado **`COMPLETED` verificado directamente contra el
  proveedor** es la única condición para activar, y el reclamo en BD es atómico (una sola activación).

---

## Cambios en esta actualización (2026-12-22)

- **Flags de PayPal**: se corrige "hay que poner las dos flags" → **basta una** (`isPaypalCheckoutEnabled()`
  evalúa `PAYPAL_CHECKOUT_ENABLED` **o** `NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED`).
- **QvaPay**: el estado real es "credenciales configuradas y válidas en Render y **checkout ACTIVO en
  producción** (health 2026-12-17, `ESTADO.md`), pero **sin smoke test con dinero real**". La
  documentación anterior lo describía como todo pendiente.
- **TropiPay (EUR, tarjeta)**: sección nueva — **mergeada en `main`** (PR #24, 2026-12-21); sigue sin
  credenciales, sin desplegar en producción y con el flag de build apagado.
- **Precios**: se añade la columna de **ID** de cada plan/pack (los IDs reales llevan doble N en los
  anuales: `PREMIUM_ANNUAL`, `PRO_ANNUAL`, `PRO_PLUS_ANNUAL`, `ESTHETICIAN_ANNUAL`).
- **Transfermóvil**: se documenta el estado `cancelled` y el botón **Rechazar** (`cancel-transfer`).
- **Endpoints**: se completa la lista de PayPal (`gift`, `verify-guide`) y de Transfermóvil (`cancel-transfer`).
- **Tolerancia de importe**: se unifica la referencia (`AMOUNT_EPSILON = 0.005`, medio céntimo) con la de
  QvaPay (`AMOUNT_EPSILON = 0.005`).
- **Reembolsos**: se corrige "el admin cancela desde `/admin/transfers`" → botón **Rechazar**.
- Se añade el rate-limit exacto del verify de QvaPay (10/min por usuario+IP) y la nota de que `create-guide`
  **no** está bloqueado por el flag de PayPal.
