# RUNBOOKS + MATRIZ DE ESCALACIÓN — The Serene Lens

> **Propósito**: qué hace cada nivel (agente / operador / dueño) cuando algo falla,
> sin depender de la memoria de nadie. Complementa `ESTADO.md` (la verdad de qué
> está en producción) y `CRON-SETUP.md` (cómo se operan los cron).

## Matriz de escalación (nivel 0/1/2)

| Situación | Nivel | Quién actúa | Acción |
|---|---|---|---|
| Fallo **conocido** con runbook (ver catálogo abajo) | **0** | Agente (yo) | Ejecutar el runbook tal cual; registrar en `AuditLog` (`action: "runbook.<id>"`) |
| Fallo **desconocido** de impacto bajo/medio | **0+** | Agente | Diagnóstico + **propuesta**; NO aplicar cambios de producto sin autorización; informe al dueño |
| Fallo desconocido de **impacto alto** (cobro caído, datos, app caída) | **1** | **Dueño** | Aviso inmediato (Telegram) con diagnóstico y propuesta; esperar decisión |
| Emergencia de seguridad (secretos expuestos, abuso masivo) | **2** | Dueño + agente | Desactivar flag (apagar canal de pago/registro), luego investigación |

**Regla de oro del nivel 0**: el agente ejecuta runbooks documentados y reversibles;
**nunca** escribe en producción (BD de clientes, Render env vars, merges) sin orden
explícita del dueño. Toda acción de agente deja rastro en `AuditLog`.

## Catálogo de runbooks (nivel 0)

### R1 · App caída / health rojo
1. `curl https://the-serene-lens-nuevo.onrender.com/api/health` → anotar `buildCommit` y el check caído.
2. Si `database` caído: verificar Supabase (estado del proyecto, pooler 6543). No tocar nada más.
3. Si el deploy es el culpable (build rojo en GitHub tras un merge): `git revert` del commit de squash en una rama + PR urgente (el dueño ordena el merge).
4. Registrar: `AuditLog` + informe.

### R2 · Cobro caído (PayPal/QvaPay/TropiPay)
1. `/api/health` → mirar el bloque del proveedor (`ok|disabled|entorno`).
2. QvaPay "disabled" ⇒ variables ausentes en Render (el dueño las aplica; el agente NO toca env vars de prod).
3. Pagos que no activan ⇒ revisar `/admin/payments` (proveedor + estado) y los logs del webhook; si hay pagos pagados sin activar, **propuesta de reconciliación** (TropiPay tiene endpoint admin; QvaPay requiere verificación directa; PayPal requiere confirmación PayPal) → **nivel 1**.
4. Nunca simular cobros ni activar pagos sin orden del dueño.

### R3 · Cola de análisis atascada (jobs PENDING/PROCESSING > 0 sostenido)
1. `/api/admin/queue-status` + `analysisJob` con `leaseUntil` vencido.
2. Reiniciar leases vencidos es operación de código (no BD manual); si el flujo está roto ⇒ nivel 1.
3. Alertas: el cron `daily-report` ya avisa si hay fallos/pagos anómalos; el cap de IA (`src/lib/ai-usage.ts`) avisa al 80% del gasto.

### R4 · Abuso (trials/gratis farmeados)
1. Mitigaciones ya en pie: rate-limit por IP **y subred** (`/24 IPv4`, `/64 IPv6`), Turnstile en registro, cap de IA diario.
2. Si se abusa igual: proponer bloqueo por subred en el middleware (nivel 1 si afecta usuarios legítimos).

### R5 · Webhook de pago perdido (pago pagado, plan no activado)
1. Verificar en el panel del proveedor que el pago existe.
2. PayPal/QvaPay: el usuario puede volver a `/pricing/success` (verify espejo) o el admin fuerza con las rutas de verificación.
3. TropiPay: `POST /api/admin/payments/reconcile-tropipay` (`{paymentId|reference, confirmed:true}`, sólo ADMIN, deja `AuditLog`).
4. Si el pago NO existe en el proveedor ⇒ no se activa nada (falla cerrada).

### R6 · Certificados/env vars de producción
- Cambios de env vars = **nivel 1** siempre (el dueño los aplica; recordar que Render **no reinicia** al cambiar env vars ⇒ deploy con `clearCache: "true"`; los flags `NEXT_PUBLIC_*` son de build ⇒ redeploy obligatorio).

## Registro de acciones de agente
- Toda acción de nivel 0 ⇒ `AuditLog` con `action` (`runbook.r1`, …), `targetId`, `details` (JSON), `ip`/`userAgent` cuando aplique.
- Los informes al dueño se quedan en el chat (no en documentos), según su preferencia.

## Referencias
- `ESTADO.md` — verdad de producción (qué está live y qué verificado).
- `DOC-payments.md` — flujos de cobro por pasarela + go-live TropiPay/QvaPay.
- `CRON-SETUP.md` — crons y secretos (nombres, no valores).
- `AGENTS.md` — reglas del proyecto (precios, planes, verificaciones).
