# QvaPay Go-Live — checklist para cuando mamá complete el KYC

> Fecha de preparation: 2026-12-16 · Servicio: `the-serene-lens-nuevo` (`srv-d8arlkuq1p3s73drdc0g`) · Dominio: `https://the-serene-lens-nuevo.onrender.com`

La cuenta de QvaPay es de la mamá del operador (KYC con carnet de plástico). Las
credenciales de la **app** (`QVAPAY_APP_ID` + `QVAPAY_APP_SECRET`) ya están
configuradas en Render y **son válidas** (verificado: con credenciales falsas la
API responde `401 APP_CREDENTIALS_INVALID`; con las reales responde
`403 KYC_REQUIRED` ⇒ el bloqueo es de **cuenta**, no de código).

---

## 0. Estado verificado hoy (2026-12-16)

| Comprobación | Estado |
|---|---|
| `GET /api/health` → `checks.qvapay` | `ok · Configurado · checkout: inactivo` |
| `QVAPAY_APP_ID` / `QVAPAY_APP_SECRET` en Render | presentes (61 env vars) |
| `NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED` | **ausente** ⇒ equivale a `false` ⇒ botón oculto |
| `POST /v2/transactions/{uuid}` (sondeo) | `403 KYC_REQUIRED` ⇒ **falta el KYC** |
| Ruta de webhook implementada | `POST /api/payments/webhook-qvapay` ✔ (firma HMAC + anti-replay) |

---

## 1. Webhook que hay que registrar en QvaPay

```
https://the-serene-lens-nuevo.onrender.com/api/payments/webhook-qvapay
```

- Método **POST**; cuerpo JSON.
- QvaPay envía la firma en la cabecera **`x-qvapay-signature`** (hex HMAC-SHA256
  del cuerpo crudo) y **`x-qvapay-timestamp`** (Unix). La ruta acepta sólo
  firmas dentro de **±300 s** y compara en tiempo constante ⇒ **replay
  bloqueado**.
- Requisitos del servidor: `QVAPAY_APP_ID` y `QVAPAY_APP_SECRET` presentes (si
  faltan, la ruta responde `503`, nunca `200`).
- Sin la firma correcta la ruta responde **401** ⇒ no se puede falsear un pago.

> Importante: la URL del webhook **no** es `/api/payments/webhook` (esa es la de
> PayPal). Registrar la de PayPal en QvaPay no activará nada.

---

## 2. Encender el checkout (2 pasos, ambos obligatorios)

`NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED` es `NEXT_PUBLIC_*` ⇒ **se compila dentro
del bundle** ⇒ guardar la variable **no basta**: hay que **volver a desplegar**
para que el botón aparezca.

### 2.1 Guardar la variable (API de Render)

```bash
KEY=$(cat ~/.config/opencode/.opencode/render-key)   # key con permisos
SID=srv-d8arlkuq1p3s73drdc0g

curl -s -X PUT "https://api.render.com/v1/services/$SID/env-vars/NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED" \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"value":"true"}'
```

> Ojo: Render **no reinicia** el servicio al cambiar variables de entorno
> (comprobado: el `uptime` seguía subiendo) ⇒ sin el paso 2.2 el cambio no
> surte efecto.

### 2.2 Forzar el despliegue con caché limpia

```bash
curl -s -X POST "https://api.render.com/v1/services/$SID/deploys" \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"clearCache":"true"}'
```

Y esperar a que el deploy pase a `live` (~2-3 min) y comprobar:

```bash
curl -s https://the-serene-lens-nuevo.onrender.com/api/health | python3 -m json.tool | grep -A3 qvapay
# esperado: "status": "ok", "detail": "Configurado · checkout: activo"
```

### 2.3 Verificar que el botón aparece

```bash
curl -s https://the-serene-lens-nuevo.onrender.com/pricing | grep -c -i "qvapay"
# > 0 => el botón está en el HTML
```

---

## 3. Script de verificación (solo lectura)

```bash
cd /home/jai/theserene
npx tsx scripts/verificar-qvapay-golive.ts
```

Imprime: (1) el health de producción y el estado de `qvapay`, (2) si las
credenciales están presentes (longitudes, **nunca los valores**), (3) el estado
del KYC mediante un sondeo de negocio que **no mueve fondos**:

- `403 KYC_REQUIRED` ⇒ la cuenta sigue sin KYC.
- `401` ⇒ las credenciales de la app no son válidas.
- `404`/otro ⇒ **el KYC está aprobado**.

Para probar el cobro de extremo a extremo (crea **una** factura de 1 USD):

```bash
npx tsx scripts/verificar-qvapay-golive.ts --crear-factura
```

El script **sólo** crea la factura si el sondeo dice que el KYC está aprobado;
en cualquier otro caso se niega a escribir.

---

## 4. Orden final del go-live (para el día que pase el KYC)

1. Mamá completa el KYC en QvaPay (`kyc_url: /onboarding`).
2. `npx tsx scripts/verificar-qvapay-golive.ts` ⇒ debe decir "KYC APROBADO".
3. Registrar el webhook (§1) en el panel de QvaPay.
4. Encender el checkout (§2.1 + §2.2) ⇒ **esperar el deploy**.
5. Comprobar que `/pricing` muestra el botón y que el health dice `checkout: activo`.
6. Pagar la factura de prueba de 1 USD (§3) y verificar, en 1-2 minutos:
   - `/admin/payments` ⇒ la fila con `status: completed`.
   - el usuario tiene el plan activado y una fila en `Subscription`.
   - el webhook se registró en `WebhookEvent` (índice único por
     `(provider, eventType)` ⇒ un reenvío no duplica la activación).
7. Desactivar de nuevo el checkout si se quiere (mismo §2.1 con `"value":"false"`
   + §2.2).

---

## 5. Riesgos y plan B

| Riesgo | Mitigación |
|---|---|
| KYC rechazado o lento | Mientras tanto el canal real es **Transfermóvil manual** (ver `.opencode/reports/cobro-manual-cup.md`): cobro en CUP y activación desde `/admin/transfers` |
| Activar el checkout sin webhook ⇒ pagos sin activar | Registrar SIEMPRE el webhook antes de encender el botón (§4, pasos 3 y 4 en ese orden) |
| Reenvío del webhook ⇒ doble activación | Índice único `(provider, eventType)` + reclamo atómico del pago (`claimPaymentCompletion`) |
| Facturas de prueba olvidadas | `--crear-factura` es explícito y sólo actúa con KYC aprobado; el importe es 1 USD |

---

## 6. Nota (fuera de alcance ahora)

Se evaluaron **EnZona** (`api.enzona.net`) y **Zeno Bank** (`zenobank.io`) como
canales futuros, pero no se ha hecho investigación especulativa: la prioridad
de esta ronda era **cobro en CUP sin depender de QvaPay** y **conversión**.
Cuando haga falta, el orden de decisión sería: (1) Transfermóvil manual (ya
listo), (2) QvaPay tras el KYC, (3) pasarela ELISA/EnZona o Zeno Bank según
comisiones y cobertura en Cuba.
