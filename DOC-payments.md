# Pagos en The Serene Lens

## Pasarelas
- **Transfermóvil (CUP)** — método real para clientes en Cuba. Validación manual (ver flujo abajo).
  **Habilitación comercial:** contrato Bulevar MiTransfer (transfermovil.etecsa.cu → anexo → Joven Club).
- **QvaPay (USD)** — **canal internacional desde Cuba** (cliente de cualquier país). Integración
  COMPLETA en código (factura + webhook HMAC + verificación directa + activación atómica), pero
  **APAGADA**: requiere cuenta comercial aprobada + KYC + credenciales (ver sección QvaPay).
- **PayPal (USD)** — código completo y endurecido (PHASE 2/2.1), pero **DESHABILITADO por defecto**
  con el flag `PAYPAL_CHECKOUT_ENABLED` porque **PayPal no admite cuentas de residentes en Cuba**
  (fuente oficial: lista worldwide sin CU). El código se conserva por si existiera una cuenta
  admitida en otro país; para reactivarlo hay que poner en `true` AMBAS flags
  (`PAYPAL_CHECKOUT_ENABLED` en el servidor y `NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED` en el build).

## Planes y Precios

### Suscripciones (USD)
| Plan | Mensual | Anual | Análisis |
|------|---------|-------|----------|
| Essential | Gratis | — | 3 al mes |
| Premium | $7.99 | $79.99 | Ilimitados |
| Pro | $9.99 | $99.99 | Ilimitados |
| Pro+ | $14.99 | $199.99 | Ilimitados |
| Esteticista | $49.99 | $499.99 | Ilimitados + 200 clientes |

> Todos los usuarios **registrados** reciben además una **prueba de Premium de 7 días**
> (`trialEndsAt` se fija en el registro y en el login con OAuth).

### Packs de Análisis
| Pack | Análisis | Precio |
|------|----------|--------|
| Basic | 3 | $1.99 |
| Popular | 5 | $4.99 |
| Pack 10 | 10 | $4.99 |
| Avanzado | 15 | $6.99 |
| Pack 25 | 25 | $9.99 |

Los créditos de pack **caducan a los 30 días** y se consumen antes que los del plan.

## Métodos de Pago

### PayPal (USD) — DESHABILITADO por defecto (flag)
- **Flag**: `isPaypalCheckoutEnabled()` en `src/lib/paypal.ts` (default OFF). Solo se bloquea la
  CREACIÓN (`create`, `create-pack`, `gift` → 503); `verify` y `webhook` siguen activos para
  órdenes existentes.
- **Flujo**: CreateOrder → usuario autoriza → webhook `CHECKOUT.ORDER.APPROVED` → **captura con
  `PayPal-Request-Id` estable por orden** (`capture-order-{orderId}`, idempotencia documentada de
  PayPal:6h en Orders v2 — la garantía primaria es el reclamo atómico de BD) → plan activado
- **Endurecimiento PHASE 2/2.1**: verificación de firma oficial del webhook
  (`verify-webhook-signature` + `PAYPAL_WEBHOOK_ID`, fail-closed), importe/moneda contra la orden
  local (tolerancia medio céntavo), idempotencia verify+webhook (reclamo `pending→completed`),
  returnUrl sin `token=` vacío, health con diagnóstico PayPal sin secretos
- **Endpoints**: `/api/payments/create`, `create-pack`, `create-guide`, `webhook`, `verify`, `verify-guide`
- **CSRF protegido**: todos los endpoints de cobro validan `validateCsrf()` (el webhook no, lo llama PayPal)
- **Entorno**: `PAYPAL_API_URL` — `https://api-m.sandbox.paypal.com` (sandbox) o `https://api-m.paypal.com` (producción)
- **Variables**: `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_API_URL`, `PAYPAL_WEBHOOK_ID`
  (obligatoria para verificar la firma), `PAYPAL_CHECKOUT_ENABLED`, `NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED`

### QvaPay (USD) — canal internacional, APAGADO pendiente de cuenta comercial
- **Flujo**: `POST /api/payments/create-qvapay` (plan o pack) → factura QvaPay → el cliente paga en
  `qvapay.com/pay/{uuid}` → **webhook firmado** `POST /api/payments/webhook-qvapay` → verificación
  **directa** a QvaPay (`POST /v2/transactions/:uuid` → `status: paid`) → importe ±0.005 → activación
  atómica (plan/pack con `provider: "qvapay"`) → o bien el usuario vuelve a
  `/pricing/success?transaction_uuid=…` y `/api/payments/verify-qvapay` confirma (espejo de verify).
- **Seguridad**: HMAC-SHA256 del cuerpo crudo con `app-secret` vs `x-qvapay-signature` +
  `x-qvapay-timestamp` (ventana ±300 s, anti-replay), **fail-closed** (`401` firma inválida,
  `400` headers ausentes, `503` sin configurar); tope de cuerpo **64KB** (`413`); traza del evento
  acotada a4.000 chars; dedup por `transaction_uuid` en `webhookEvent`; **rate-limit** en verify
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
  `disabled` es el estado esperado pendiente de aprobación y **no** degrada el health.
- **Pendiente para activar**: cuenta comercial QvaPay aprobada (TCP/MIPYME) → KYC → credenciales
  en Render → Webhook URL `{APP_URL}/api/payments/webhook-qvapay` y URL de Éxito
  `{APP_URL}/pricing/success` en el panel → flag `true` + redeploy → smoke test real con
  autorización. Preguntas de soporte pendientes: comisión de factura (0.5% pagador vs1% partners),
  idempotencia/reembolsos en facturas, plazos de retiro, `purposeCode` de ingresos propios.

### Transfermóvil (CUP)
- Solo para suscripciones en CUP desde Cuba
- **Proceso**:
  1. Usuario solicita pago → admin genera referencia
  2. Usuario transfiere por Transfermóvil
  3. **Validador** confirma con `/validar REF` (o desde `/admin/transfers`)
  4. **Admin** activa con `/activar REF` → crea la suscripción y el pago

#### Registro manual del ID de la transferencia (nuevo)
El cliente **registra el ID que puso en su transferencia** para que el admin no
tenga que buscarlo a mano en el estado de cuenta:

- Página: **`/pricing/transfermovil`** (muestra cuenta y titular de Transfermóvil).
- Endpoint: **`POST /api/payments/transfermovil/manual`** (`referenceCode`, `plan`,
  `email`, `amountCUP` opcional). Requiere sesión (el correo debe coincidir con
  el de la cuenta) y CSRF; límite 5 peticiones / 10 min por IP.
- Si el `referenceCode` corresponde a un pago ya creado por el sistema, lo
  enlaza; si no, **crea** el pago en `pending` (reutiliza `TransferPayment`:
  **sin cambios de esquema ni migraciones**).
- El admin lo ve en **`/admin/transfers`** ⇒ **Validar** (`pending` → `validated`)
  ⇒ **Activar** (cambio atómico de estado + `user.plan` + `Subscription` activa +
  `Payment` `completed`).
- Procedimiento completo y verificación: `.opencode/reports/cobro-manual-cup.md`.

### Gift (regalo)
- El usuario compra un pack de regalo (`/api/payments/gift`) y lo redimee con un código (`/api/payments/redeem-gift`)

## IA y pagos
- **Asistente IA** (Telegram `/asistente`): Groq `openai/gpt-oss-120b`
- Límites diarios: Premium 10, Pro 25, Pro+ 50, Esteticista 100

## Solución de Problemas

### PayPal: usuario pagó pero no recibe el plan
1. Verificar en `/admin/payments` si el webhook llegó
2. Si `PAYPAL_API_URL` no está en Render Dashboard → el default es producción
3. Timeout de 25s con 1 reintento automático
4. Contactar a PayPal Support si el webhook no llega

### Transfermóvil: nadie valida
1. `POST /api/cron/keep-alive` mantiene el bot activo
2. `/pendientes` para ver transferencias pendientes, o `/admin/transfers`
3. Si el bot no responde, revisar logs en `/admin/logs`

### QvaPay: el botón no aparece en /pricing
1. Revisar `NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED` en Render → debe ser `true`
2. Es una variable de BUILD: guardar el cambio **sí** fuerza redeploy (o redeploy manual)
3. Sin `QVAPAY_APP_ID`/`QVAPAY_APP_SECRET` la creación responde503 aunque el botón esté visible

### QvaPay: webhook responde401/400/503
- `401` → firma inválida: el `app-secret` del panel no coincide con `QVAPAY_APP_SECRET` (rotación pendiente)
- `400` → faltan headers `x-qvapay-signature`/`x-qvapay-timestamp`, cuerpo >64KB, o `transaction_uuid` ausente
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

### La app da error 500 en pagos (admin/payments o admin/analytics)
Sintoma: `The column "Payment.paypalOrderId" does not exist in the current database`.
Causa: el schema de Prisma se actualizó en código pero no en la base de datos.
Solución: `npx prisma db push` (revisar antes el diff con `prisma migrate diff`).

### Reembolsos
- Política completa en `/refunds`
- Suscripciones: reembolso completo primeros 7 días
- Packs no usados: reembolso en 7 días
- Guías digitales: no reembolsables
- PayPal: gestionar desde el panel de PayPal
- Transfermóvil: el admin cancela desde `/admin/transfers`

## Notas
- Anual = mismo flujo que mensual, periodo de 365 días
- El plan se compara por su **plan base** (sin `_ANNUAL`): un `ESTHETICIAN_ANNUAL` tiene los mismos
  accesos que `ESTHETICIAN` (ver `basePlan()` en `src/lib/pricing.ts`)
