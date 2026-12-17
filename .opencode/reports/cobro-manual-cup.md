# Cobro manual en CUP (Transfermóvil) — paso a paso para el primer cliente

> Preparado: 2026-12-16 · Objetivo: **cobrar en pesos_factor y activar el plan
> HOY, sin depender de QvaPay ni de PayPal**.

---

## 1. Qué existe ya (auditoría del repo)

El flujo de Transfermóvil **ya estaba completo** antes de este trabajo:

| Pieza | Dónde | Qué hace |
|---|---|---|
| Modelo `TransferPayment` | `prisma/schema.prisma` | `referenceCode @unique`, `status: pending|validated|activated|cancelled`, `validatedById/activatedById/validatedAt/activatedAt`, `transferAccount/transferHolder` |
| Crear el cobro | `POST /api/payments/create-transfer` | genera el `referenceCode` (`TRF-YYYYMMDD-XXXXXX`) y deja el pago en `pending` |
| Validar | `POST /api/payments/validate-transfer` (admin) | `pending` → `validated` (deja quién y cuándo) |
| **Activar** | `POST /api/payments/activate-transfer` (admin) | exige `validated`; cambio de estado **atómico** (`updateMany` con `status: "validated"`), **actualiza `user.plan`**, **crea la `Subscription` (`status: "active"`)**, **crea el `Payment` `completed`** y marca `activatedById/activatedAt` |
| Panel | `/admin/transfers` | lista los pagos (referencia, plan, importe, email) con botones **Validar** y **Activar** |
| Flujo de cliente | `/pricing` (pestaña Transfermóvil) | el usuario elige plan y recibe el código + cuenta a la que transferir |

**Lo que faltaba** (y es lo que se ha añadido en este PR):

- El cliente **podía transferir**, pero **no había forma de registrar el ID que
  él puso en su transferencia** ⇒ el admin tenía que buscarlo a mano en el
  estado de cuenta del banco.
- No había tests del camino de alta del pago.

---

## 2. Lo nuevo (este PR)

### 2.1 Página del cliente: `/pricing/transfermovil`

- Muestra la **cuenta** y el **titular** de Transfermóvil (de
  `TRANSFER_ACCOUNT` / `TRANSFER_HOLDER`) y los pasos.
- Formulario con: **correo** (debe ser el de la cuenta, pre-rellenado), **plan**,
  **ID de la transferencia** y **importe en CUP** (opcional).
- Si el usuario no ha iniciado sesión, la página lo pide (con
  `callbackUrl=/pricing/transfermovil`).

### 2.2 Endpoint: `POST /api/payments/transfermovil/manual`

- **CSRF + sesión obligatoria** (mismo criterio que el resto de la app) + límite
  de 5 peticiones / 10 min por IP.
- Body validado con Zod: `referenceCode` (4-64 chars `[A-Za-z0-9-]`), `plan`,
  `email`, `amountCUP` opcional.
- El correo **debe coincidir** con el de la sesión (evita registrar pagos a
  nombre de terceros y la enumeración de correos).
- Busca el pago por `referenceCode` (normalizado a mayúsculas):
  - si existe y es de **otro usuario** ⇒ `403`;
  - si ya no está en `pending` ⇒ responde con su estado (no se toca);
  - si el plan no coincide ⇒ `400`;
  - si **no existe** ⇒ lo **crea** en `pending` (así el admin lo encuentra y
    puede validarlo).
- **No crea tablas nuevas**: reutiliza `TransferPayment` ⇒ **sin migraciones**.

### 2.3 Tests

`src/app/api/payments/transfermovil/manual/__tests__/route.test.ts` — 11 casos:
CSRF, sesión, correo ajeno, datos inválidos, plan inexistente, alta en `pending`,
no duplicar, no reclamar pago ajeno, estado ya procesado, plan distinto y
límite de peticiones.

---

## 3. Paso a paso con el primer cliente (5 minutos)

1. **El cliente se registra** en la web (o ya tiene cuenta) ⇒ plan Premium/Pro.
2. Entra en **`/pricing`** ⇒ pestaña **Transfermóvil** ⇒ elige el plan ⇒ la app
   le da un **código de referencia** (`TRF-YYYYMMDD-XXXXXX`) y la **cuenta** a
   la que transferir.
3. El cliente **transfiere** desde su aplicación de Transfermóvil, poniendo ese
   **código en el concepto/número de la transferencia** ⇒ importe en CUP.
4. El cliente entra en **`/pricing/transfermovil`** y **registra el ID de su
   transferencia** (el número que le aparece en su app) ⇒ la web confirma que
   quedó en `pending`.
   - Si ya había hecho el traspaso por el flujo normal (con el código del
     sistema), aquí escribe **ese mismo código**: el sistema lo enlaza con el
     pago que ya estaba creado.
5. **El admin** entra en **`/admin/transfers`**:
   - comprueba el pago (referencia, plan, importe, email del cliente) contra el
     estado de cuenta de Transfermóvil;
   - pulsa **Validar** ⇒ `pending` → `validated`;
   - pulsa **Activar** ⇒ el plan se activa, se crea la `Subscription` activa y el
     `Payment` queda `completed`.
6. El usuario entra a `/dashboard` y ve su plan y su historial.

---

## 4. Comprobaciones y límites

- El `referenceCode` es **único**: si dos personas escriben el mismo ID, el
  segundo recibe un error claro (no se duplica el cobro).
- La activación es **atómica**: dos "Activar" simultáneos ⇒ sólo uno cambia el
  estado (el otro recibe `409`/error de Prisma) ⇒ **no se reactivan dos veces**.
- El panel `/admin/transfers` **sólo** muestra pagos; la activación la hace el
  endpoint con control de rol.
- **Pendiente de tu permiso** (no se ha tocado el panel):
  - botón **Rechazar** (la API `cancel-transfer` ya existe, pero sin UI);
  - mostrar el **importe en CUP** (ahora se ve el `amount` en USD, que es la
    convención del modelo);
  - **filtro por estado** (hoy salen todos juntos).

---

## 5. Qué NO hace falta para cobrar hoy

- No hace falta KYC de QvaPay, ni claves LIVE de PayPal, ni ningún proveedor
  externo: **Transfermóvil + un par de clics del admin** bastan para vender en
  CUP mientras el producto crece.
