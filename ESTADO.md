# ESTADO — The Serene Lens (verdad única, actualizada a mano)

> **Propósito**: una sola página que diga **qué está en producción, qué no, y qué
> está verificado**. Si este documento contradice `AGENTS.md`, manda este (y se
> arregla el otro). Última revisión: **2026-12-21** (verificado contra el código
> de la rama `feat/tropipay-tarjeta` y el health de producción).

## 1. Producción (Render: `srv-d8arlkuq1p3s73drdc0g`)

| Tema | Estado en PRODUCCIÓN | Verificado | Nota |
|---|---|---|---|
| **Deploy** | commit `1da02379` (main) — deploy `dep-dci0ql6asnac738gvln0` | ✅ 2026-12-17 | health `/api/health` responde `status: ok` con `buildCommit`/`buildTime` reales |
| **PayPal** | `ok · Configurado · entorno: sandbox` | ✅ 2026-12-17 | claves sandbox ⇒ **no cobra dinero real**; canal internacional apagado por flags (`PAYPAL_CHECKOUT_ENABLED`) |
| **QvaPay** | `ok · Configurado · checkout: activo` | ✅ 2026-12-17 | credenciales aplicadas en Render (`QVAPAY_APP_ID/SECRET` + `NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED=true`); **falta smoke test con dinero real** (pendiente de autorización) |
| **TropiPay** | **ausente en producción** | ✅ 2026-12-17 | vive sólo en el PR #24 (rama `feat/tropipay-tarjeta`); faltan credenciales del usuario |
| **Base de datos** | Supabase Postgres; **63 tablas = 63 modelos** | ✅ 2026-12-13 | `migrate diff` contra PROD vacío; el parche `20261124_servicekey_additive.sql` es NO-OP |
| **ServiceKey** | `ServiceKey` existe en producción | ✅ 2026-12-13 | la verificación del 12-dic que decía lo contrario era un **falso positivo** (se comparó contra otra base) |
| **Análisis** | `AnalysisJob` **0 filas**; último `SkinAnalysis` del **22-nov** | ✅ 2026-12-13 | no es un fallo de esquema: **no entra trabajo desde entonces** |

## 2. ¿Qué se verifica con pruebas reales y qué no?

| Área | ¿Verificado? | Cómo |
|---|---|---|
| Suite de tests | ✅ 1593 tests ✓ / 1 skipped (116 ficheros) | `npx vitest run` (2026-12-21, rama feat/tropipay-tarjeta) |
| Type-check | ✅ | `npx tsc --noEmit` |
| Pagos con dinero real | ❌ **NO** | PayPal está en sandbox; QvaPay activo pero **sin compra real**; TropiPay sin credenciales. "Funcional" ≠ "verificado con dinero" |
| Webhooks (PayPal/QvaPay/TropiPay) | ✅ solo con mocks | 35 tests de webhook PayPal + 19 TropiPay + suites de QvaPay |
| Registro/verificación de email | ✅ con mocks; el **email real no existe** | `src/lib/email.ts` es **stub** (`sendEmail()` no envía) |

## 3. Modelo de IA (pregunta frecuente)

- `src/lib/groq-chat.ts` usa **`openai/gpt-oss-120b`** (Groq), línea 8:
  `const MODEL = "openai/gpt-oss-120b"`. El comentario del propio fichero lo
  dice: *gpt-oss-120b: el modelo más capaz disponible en la key actual
  (llama-3.3-70b fue retirado)*. ⇒ **NO es llama-3.3-70b**.
- El cap de gasto de IA (fix 9) se aplica por usuario (200/día) y global
  (800/día) con aviso Telegram al 80 %: `src/lib/ai-usage.ts`.

## 4. Guías (¿64 o 50?)

- Pendiente de contar contra la base de datos: la cifra que aparece en los docs
  (64) aún no se ha verificado contra producción. **Regla**: antes de afirmar un
  número de guías, contar `DigitalProductPurchase`/`Guide` reales. (No se
  afirma un número aquí porque no hay evidencia nueva en esta revisión.)

## 5. Documentos obsoletos (leer con cautela)

| Documento | Estado | Razón |
|---|---|---|
| `docs/M3.5.21-FINAL-REPORT.md` (si existiera en otra carpeta de history) | Histórico | describe etapas de migración ya cerradas; los estados "pendientes" que diga no se consideran actuales si aquí se marca lo contrario |
| `docs/PRODUCTION-MIGRATION.md` | Runbook | válido como **procedimiento**; los estados de "producción no verificada" que diga quedan **actualizados por este ESTADO.md** (producción verificada el 13-dic: 63/63 tablas, diff vacío) |

## 6. Qué queda abierto (decisión pendiente del dueño)

1. **TropiPay**: PR #24 abierto (CI verde, no mergeado). Faltan credenciales
   (`TROPIPAY_CLIENT_ID/SECRET/WEBHOOK_SECRET`), `TROPIPAY_SERVER` de
   producción y redeploy (flag `NEXT_PUBLIC_TROPIPAY_ENABLED=true` es de build).
2. **Smoke test QvaPay con dinero real** (pequeño) para pasar de "activo" a
   "verificado con dinero". Requiere autorización explícita.
3. **Email real**: `src/lib/email.ts` es stub ⇒ el código de verificación de
   email se muestra en pantalla (`EMAIL_VERIFICATION_SHOW_CODE`, default true);
   cuando el email funcione, poner el flag en `false`.
4. **Alertas proactivas a Telegram** (error rate, cola, pagos fallidos) y
   **runbooks de escalación**: pendientes (P1).
5. **Renovaciones automáticas / cancelación**: no implementadas (cobro único).
   La política de pagos no debe prometer renovación automática.
