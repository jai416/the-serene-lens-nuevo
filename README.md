# The Serene Lens

Observación cosmética de tu piel con inteligencia artificial.

> Documentación sincronizada con el código el **2026-12-22** (base `origin/main` = `8d839ff`, que ya incluye TropiPay #24, fixes SEO #25/#27 y legales #29).
> Si el código y este documento discrepan, **manda el código** (ver `.operator-shared/operator.md`).

## Stack

| Capa | Tecnología |
|------|------------|
| Framework | Next.js 16 (App Router, Turbopack) + React 19 |
| Base de datos | PostgreSQL (Supabase) + Prisma 7 — 63 modelos, sin enums (todo `String`) |
| Autenticación | NextAuth v4 (JWT + Credentials + Google + GitHub) |
| AI Visión | Google Gemini `gemini-3.5-flash-lite` (proveedor **único**: análisis de piel y escáner de ingredientes) |
| AI Texto / Chat | Groq `openai/gpt-oss-120b` (RAG + `/asistente` de Telegram) con fallback a Gemini texto |
| Pagos | Transfermóvil (CUP, Cuba) · TropiPay (EUR, tarjeta) · QvaPay (USD, integración lista) · PayPal (USD, sandbox). Packs y regalos |
| Bot | Telegram (webhook con `after()`, RAG, `/asistente`, validación de pagos) |
| Cola | Cola durable en PostgreSQL (`AnalysisJob`) + worker en proceso (`src/lib/queue.ts`) |
| Notificaciones | Sistema propio web (el email es un **stub**: `src/lib/email.ts` no envía) |
| Caché / Rate limits | Upstash Redis con fallback a PostgreSQL |
| Despliegue | Render (plan `free`) + GitHub Actions (`keep-alive`, `cron-suscripciones`) |

## Estado real de los canales de pago

| Canal | Moneda | Estado | Cómo cobrar hoy |
|-------|--------|--------|-----------------|
| **Transfermóvil** | CUP | **Operativo** (validación manual) | `/pricing/transfermovil` → el cliente registra su ID → admin valida y activa en `/admin/transfers` |
| **QvaPay** | USD | **Checkout ACTIVO en producción** (según `ESTADO.md` 2026-12-21) | ⚠️ Sin smoke test con dinero real: una compra pequeña autorizada antes de considerarlo "verificado" |
| **PayPal** | USD | Código endurecido; **checkout apagado**; en Render apunta a **sandbox** | No usar: PayPal no admite cuentas de residentes en Cuba |
| **TropiPay** | EUR | **Integrado en `main`** (PR #24); **no desplegado en producción**; sin credenciales | Poner `TROPIPAY_*` en Render + `NEXT_PUBLIC_TROPIPAY_ENABLED=true` + redeploy |

Detalle de endpoints, idempotencia y troubleshooting: [`DOC-payments.md`](DOC-payments.md).

## Planes y packs

Fuente única de verdad: `src/lib/pricing.ts` (`PLANS`, `PACKS`).

### Suscripciones

| Plan | ID | Mensual | Anual | Análisis/mes |
|------|----|---------|-------|--------------|
| Essential | `FREE` | $0 | — | 3 |
| Premium | `PREMIUM` | $7.99 | $79.99 | Ilimitados |
| Pro | `PRO` | $9.99 | $99.99 | Ilimitados |
| Pro+ | `PRO_PLUS` | $14.99 | $199.99 | Ilimitados |
| Esteticista | `ESTHETICIAN` | $49.99 | $499.99 | Ilimitados + 200 clientes |

El plan anual se compara por su **plan base** (`basePlan()`): un `ESTHETICIAN_ANNUAL` tiene exactamente
los mismos accesos que `ESTHETICIAN`. El ahorro del badge anual se calcula contra el equivalente mensual
(`annualSavingsPercent()`) y **no se pinta si no hay ahorro real**.

### Packs de análisis

| Pack | ID | Análisis | Precio USD |
|------|----|----------|-----------|
| Pack Básico | `BASIC` | 3 | $1.99 |
| Pack Popular | `POPULAR` | 5 | $4.99 |
| Pack de 10 | `PACK_10` | 10 | $4.99 |
| Pack Avanzado | `ADVANCED` | 15 | $6.99 |
| Pack de 25 | `PACK_25` | 25 | $9.99 |

Los créditos de pack **caducan a los 30 días** (`PACK_EXPIRY_DAYS`) y se consumen antes que los del plan.
El precio en CUP se deriva de `NEXT_PUBLIC_CUP_FALLBACK` (por defecto `500`).

## Funcionalidades principales

| Funcionalidad | Dónde | Notas |
|---------------|-------|-------|
| Análisis de piel con IA | `/analysis` | Forma canónica v2 (`src/lib/analysis-shape.ts`): 6 métricas, `confidence`, `resumenGeneral`, `routine` |
| Análisis sin registro | `/analysis` | 1 análisis por IP y día (`analyze:guest:{ip}`); no se guarda en BD |
| Cola durable de análisis | `POST /api/analyze` | Devuelve `202` + `jobId`; worker en proceso; contrato en `docs/API-ANALYZE.md` |
| ServiceKey (API máquina) | `POST /api/analyze` | `gsk_v1_…`, scopes `analyze:write` / `analyze:read`; ver `docs/SERVICE-KEY.md` |
| Historial y evolución | `/dashboard/history`, `/dashboard/evolution` | Gráficos Recharts con 6 métricas |
| Diario de piel | `/dashboard/diary` | Registro diario con rachas |
| Chat de soporte | `/dashboard/chat` ↔ `/admin/chat` | Conversación en vivo entre usuario y panel |
| Asistente IA (Telegram) | `/asistente` | Groq, límite diario por plan (Premium 10 · Pro 25 · Pro+ 50 · Esteticista 100) |
| Notificaciones web | Campana del sidebar, `/dashboard/notifications` | Expiran a las 48 h (`/api/cron/cleanup-notifications`) |
| Productos guardados | `/dashboard/products` | Detección de conflictos de ingredientes |
| Escáner por webcam | `/ingredients-analyzer` | Captura → `POST /api/product-scan` → visión Gemini |
| Comunidad segmentada | `/community` | 6 grupos por tipo de piel, paginación por cursor |
| Insignias y desafíos | `/dashboard/challenges` | 8 insignias + desafíos semanales/mensuales |
| Blog, productos y guías | `/blog`, `/products`, `/guides` | 50 guías con SVG y PDF (10 PDF heredados sin SVG) |
| Panel de esteticista | `/dashboard/esthetician` | Pacientes propios, informes PDF, código QR de referido, exportación CSV |
| Panel admin | `/admin` | 15 páginas: métricas, usuarios, pagos, transferencias, blog, productos, guías, desafíos, soporte, Telegram, conocimiento, flags y logs |
| Motor visual editorial | `src/lib/visual/` | `produceCarouselVisuals()` → slides 1080×1350, preview y PDF (`npm run produce:visuals`) |
| Multiidioma | ES / EN | Detección automática + toggle manual |

## Requisitos

- Node.js 20+ (Render usa Node 22)
- PostgreSQL (Supabase)
- API keys: `GEMINI_API_KEY` (visión + fallback de texto), `GROQ_API_KEY` (chat),
  `PAYPAL_CLIENT_ID`/`PAYPAL_CLIENT_SECRET` (aunque el checkout esté apagado),
  `QVAPAY_APP_ID`/`QVAPAY_APP_SECRET`, `TELEGRAM_TOKEN`, `CRON_SECRET`
- Opcionales: Sentry, Clarity, PostHog, GA4, OpenWeather, Redis Upstash, Cloudinary, Supabase Storage
- `.npmrc` con `legacy-peer-deps=true` (necesario por `@sentry/nextjs` con Next.js 16)

## Variables de entorno

Todas las variables están en [`.env.example`](.env.example). Copiar y rellenar:

```bash
cp .env.example .env.local
```

### Obligatorias (validadas por `src/lib/env.ts`)

| Variable | Para | Nota |
|----------|------|------|
| `DATABASE_URL` | PostgreSQL | Obligatoria |
| `NEXTAUTH_SECRET` | Firma de la sesión | Obligatoria |
| `NEXTAUTH_URL` | URL de NextAuth | Por defecto `http://localhost:3000` |
| `GEMINI_API_KEY` | Visión (análisis de piel, escáner) y fallback de texto | Obligatoria |
| `GROQ_API_KEY` | Chat RAG y `/asistente` | Obligatoria |
| `PAYPAL_CLIENT_ID` | Credencial PayPal | Obligatoria en el schema, aunque el checkout esté apagado |
| `PAYPAL_CLIENT_SECRET` | Credencial PayPal | Ídem |

### Opcionales pero con efecto funcional

| Variable | Para | Efecto si falta |
|----------|------|-----------------|
| `NEXT_PUBLIC_APP_URL` | URLs absolutas (webhook de QvaPay, redirects) | El checkout de QvaPay responde `503` |
| `CRON_SECRET` | Autenticación de los crons | **Todos** los crons responden `401` (fail-closed) |
| `QVAPAY_APP_ID` / `QVAPAY_APP_SECRET` | Canal QvaPay | `checks.qvapay` = `disabled`; creación de cobro `503` |
| `NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED` | Muestra el botón de QvaPay en `/pricing` | Botón oculto (se compila en el bundle ⇒ exige redeploy) |
| `PAYPAL_CHECKOUT_ENABLED` / `NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED` | Habilitan PayPal | **Basta con una de las dos** para habilitar la API y el botón |
| `PAYPAL_API_URL` | Entorno PayPal | Por defecto `https://api-m.paypal.com` (live) |
| `PAYPAL_WEBHOOK_ID` | Verificación de firma del webhook | El webhook se rechaza (fail-closed) |
| `ROOT_ADMIN_EMAIL` | Acceso inicial de admin | Sin admin no se entra al panel |
| `TELEGRAM_TOKEN` | Bot de Telegram | Comandos y alertas(climáticas/UV) sin respuesta |
| `TELEGRAM_WEBHOOK_SECRET` | Firma del webhook de Telegram | El webhook responde `503` (fail-closed) |
| `TELEGRAM_ADMIN_TOKEN` / `TELEGRAM_VALIDATOR_TOKEN` | Roles admin y validador del bot | Comandos de pago restringidos |
| `TRANSFER_ACCOUNT` / `TRANSFER_HOLDER` | Datos que ve el cliente en `/pricing/transfermovil` | La página no muestra a quién transferir |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Caché y rate limits | Fallback a PostgreSQL / memoria |
| `NEXT_PUBLIC_CUP_FALLBACK` | Tasa USD→CUP | Por defecto `500` |
| `SENTRY_DSN` | Monitorización de errores | Errores solo en logs |
| `NEXT_PUBLIC_POSTHOG_KEY` / `NEXT_PUBLIC_POSTHOG_HOST` | Embudo (guest → registro → pago) | Sin eventos |
| `NEXT_PUBLIC_CLARITY_PROJECT_ID` | Analítica de comportamiento | Sin grabación de sesión |
| `OPENWEATHER_API_KEY` | Clima real | Clima tropical por defecto |
| `TROPIPAY_CLIENT_ID` / `TROPIPAY_CLIENT_SECRET` / `TROPIPAY_WEBHOOK_SECRET` | Canal TropiPay (EUR, tarjeta) | `checks.tropipay` = `disabled`; creación de cobro `503` |
| `TROPIPAY_SERVER` | Entorno TropiPay | Por defecto `https://tropipay-dev.herokuapp.com` (desarrollo) — en producción fijar el servidor real |
| `TROPIPAY_EUR_RATE` | Tasa USD→EUR para el precio en EUR | Por defecto `0,92` |
| `NEXT_PUBLIC_TROPIPAY_ENABLED` | Muestra el botón de TropiPay en `/pricing` | Botón oculto (variable de BUILD ⇒ exige redeploy) |
| `TURNSTILE_SECRET_KEY` | CAPTCHA server-side en el registro | Verificación saltada (`skipped`): registro como hasta ahora |
| `EMAIL_VERIFICATION_SHOW_CODE` | Código de verificación de email | `≠ false`: el código se muestra en pantalla (necesario mientras el email es stub) |
| `CLOUDINARY_URL` | Imágenes de marca | Logos en base64 en BD |

> El email está **desactivado**: `src/lib/email.ts` es un stub. Las notificaciones son web
> y el restablecimiento de contraseña devuelve el enlace en pantalla.

## Comandos

```bash
npm run dev              # next dev -p 3000
npm run build            # next build
npm run start            # next start
npm test                 # Tests UNITARIOS (Vitest, *.test.ts) — sin PostgreSQL
npm run test:watch       # Modo watch
npm run type-check       # tsc --noEmit
npm run lint             # ESLint
npm run db:generate      # prisma generate
npm run db:push          # Sincroniza el schema con la DB (¡revisar el diff antes!)
npm run db:studio        # Prisma Studio
npm run seed             # Seed principal (productos, desafíos, productos digitales)
npm run seed:guides      # Seed de guías digitales (50 guías con SVG y PDF)
npm run seed:community   # Seed de comunidades (6 grupos, 8 insignias)
npm run seed:knowledge   # Seed de la base de conocimiento RAG del bot
npm run demo:editorial   # Demo del pipeline editorial (custodia real, Groq mockeado)
npm run produce:visuals  # CLI del motor visual (slides PNG + preview + PDF)
```

Tests de **integración** contra PostgreSQL (no incluidos en `npm test`):

```bash
npx vitest run --config vitest.integration.config.ts --fileParallelism=false
```

> Requiere `DATABASE_URL` apuntando a una base **aislada**: el harness aborta si no coincide
> y nunca debe apuntar a producción.

> ⚠️ **Schema y base de datos**: este repo **no usa `prisma/migrations/`**. Los cambios de esquema
> se aplican como parches aditivos en `prisma/patches/` + `prisma/sql/`. Antes de `npx prisma db push`,
> revisa el diff:
> `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`
> Un `DROP COLUMN` borra datos reales. Runbook: `docs/PRODUCTION-MIGRATION.md`.

## Estructura de carpetas

```
src/
├── app/                  # App Router: páginas, API routes y assets
│   ├── api/              # 139 rutas API (80 con validateCsrf)
│   ├── admin/            # Panel de administración (15 páginas, rol ADMIN)
│   ├── dashboard/        # Área privada del usuario
│   └── pricing/          # Planes, packs y el flujo Transfermóvil
├── components/           # Componentes React (UI, cámara, gráficas, QR…)
├── lib/
│   ├── editorial/        # Pipeline editorial determinista (brief, scoring, evidencia)
│   ├── visual/           # Motor de producción visual (M3.5.31)
│   ├── trends/           # Recolector y scoring de tendencias
│   ├── services/         # Servicios de dominio (análisis, insignias, diario…)
│   ├── generated/prisma/ # Cliente Prisma generado (no editar)
│   ├── queue.ts          # Cola durable + worker en proceso
│   ├── pricing.ts        # Planes, packs y helpers de gating
│   └── env.ts            # Schema Zod de variables de entorno
├── types/                # Ampliación de tipos de NextAuth
└── instrumentation.ts    # Sentry
prisma/
├── schema.prisma         # 63 modelos
├── patches/              # SQL aditivos idempotentes
├── sql/                  # SQL de seguridad (RLS, índices únicos)
└── seed*.ts              # Seeds
docs/                     # Documentación técnica (índice en docs/README.md)
scripts/                  # Utilidades (backup, PDF de guías, simulador PayPal, visuales)
e2e/                      # Playwright (configurado, suite mínima)
.github/workflows/        # CI + keep-alive + aviso de vencimientos
```

## Cron Jobs

Todos los endpoints de `/api/cron/*` exigen `Authorization: Bearer <CRON_SECRET>`
(alternativa: header `x-cron-secret`) y **fallan cerrados** si `CRON_SECRET` no está definido.
Detalle y configuración en [`CRON-SETUP.md`](CRON-SETUP.md).

| Endpoint | Método | Propósito | Programación sugerida |
|----------|--------|-----------|-----------------------|
| `/api/cron/keep-alive` | GET | Evita que Render duerma | Cada 5–10 min |
| `/api/cron/cleanup-notifications` | POST | Elimina notificaciones >48 h | Diario 03:00 |
| `/api/cron/cleanup-trials` | POST | Expira trials vencidos | Diario 03:05 |
| `/api/cron/cleanup-cache` | POST | Limpia caché expirada | Diario 03:10 |
| `/api/cron/cleanup-rate-limit` | POST | Limpia rate limits antiguos | Diario 03:15 |
| `/api/cron/cleanup-analysis-jobs` | POST | Materializa, reembolsa y purga la cola | Diario 03:25 |
| `/api/cron/generate-seo` | POST (o GET) | Genera 1 artículo SEO | Diario 04:00 |
| `/api/cron/trends-collect` | POST (o GET) | Recolecta tendencias (allowlist anti-SSRF) | Diario 06:00 |
| `/api/cron/send-reminders` | GET | Recordatorios de usuarios | Diario 08:00 |
| `/api/cron/daily-report` | GET | Informe diario al Telegram | Diario 08:00 |
| `/api/cron/weather-alert` | GET | Alertas climáticas | Diario 09:00 |
| `/api/cron/onboarding` | GET | Recordatorios de onboarding en Telegram | Diario 10:00 |
| `/api/cron/uv-alerts` | GET | Alerta UV ≥ 8 | Diario 12:00 |
| `/api/cron/subscription-expiring` | POST (o GET) | Avisa de vencimientos (3 días antes) | Diario 13:00 |
| `/api/cron/retention` | POST | Re-engancha inactivos | Semanal (lun) |
| `/api/cron/emails` | POST | One-off ya ejecutado (no hace falta) | Manual |

> `keep-alive` valida el secreto **en línea** (`Authorization: Bearer`) y no acepta `x-cron-secret`;
> el resto usa `verifyCronSecret()`. El keep-alive también corre en
> `.github/workflows/keep-alive.yml` (cada 5 min), aunque el scheduler de GitHub puede atrasarse.

## Seguridad

- **CSRF**: 80 de las 139 rutas API de mutación validan `validateCsrf()`; el token viaja en la cookie `csrf-token`
  que emite `src/middleware.ts` (las rutas públicas sin cookie la obtienen bajo demanda vía `GET /api/csrf`).
- **Guardián de autorización**: `src/app/__tests__/api-auth-guard.test.ts` falla si una ruta que toca la BD
  no valida sesión, rol, secreto de cron o firma de webhook (las rutas públicas están en una lista explícita).
- **Logger estructurado**: todos los errores pasan por `logger.error()`; sin `console.*` en producción.
- **Tipado estricto**: `strict: true` en `tsconfig.json`, sin `as any` en código de producto.
- **Sin URLs hardcodeadas**: todo URL absoluto sale de `NEXT_PUBLIC_APP_URL`.
- **XSS sanitizado**: `dangerouslySetInnerHTML` filtra scripts, manejadores de eventos y `javascript:`.
- **Rate limits**: Upstash Redis con fallback a PostgreSQL; la IP real se extrae con `getClientIp()`.
- **Webhook de Telegram fail-closed**: responde `503` si falta `TELEGRAM_WEBHOOK_SECRET`.
- **Webhook de TropiPay fail-closed**: exige firma HMAC (`x-tropipay-signature` o `signatureV3` del payload)
  calculada con `TROPIPAY_WEBHOOK_SECRET`; sin firma responde `400` y con firma inválida `401`.
- **Turnstile en el registro** (`src/lib/turnstile.ts`): verificación server-side si `TURNSTILE_SECRET_KEY`
  está configurada (fail-closed); sin la variable, el registro funciona como hasta ahora (`skipped`).
- **Verificación de email por código** (`src/lib/email-verification.ts`): código de 6 dígitos en Redis
  (TTL 10 min). Mientras el email es un stub, el código se muestra en pantalla
  (`EMAIL_VERIFICATION_SHOW_CODE` ≠ `false`); sin Redis responde fail-closed.
- **Bots de seguridad 1-10** (Dic 2026): guardián de autorización con test de regresión
  (`api-auth-guard.test.ts`), deduplicación del canonical global, límites de paginación acotados,
  validación estricta de webhooks y más — detalle en `git log` y `ESTADO.md`.
- **Pagos**: el plan solo se activa tras verificación **directa** del proveedor (importe + moneda con
  tolerancia de `AMOUNT_EPSILON = 0.005`); el reclamo es atómico en BD (`pending → completed`).
- **Nada de efectos clínicos**: la app observa la piel y educa; no diagnostica.

## Documentación

| Documento | Contenido |
|-----------|-----------|
| [`AGENTS.md`](AGENTS.md) | Contrato del repo para agentes: decisiones, estado y hallazgos |
| [`DOC-payments.md`](DOC-payments.md) | Pasarelas, precios, idempotencia y troubleshooting |
| [`CRON-SETUP.md`](CRON-SETUP.md) | Configuración de los crons (cron-job.org y GitHub Actions) |
| [`ESTADO.md`](ESTADO.md) | **Verdad de producción**: qué está live y qué verificado (actualizada a mano) |
| [`docs/RUNBOOKS.md`](docs/RUNBOOKS.md) | Runbooks nivel 0/1/2 y matriz de escalación |
| [`docs/README.md`](docs/README.md) | **Índice de `docs/`** |
| [`docs/ADMIN-PANEL.md`](docs/ADMIN-PANEL.md) | Panel de administración: páginas, endpoints y seguridad |
| [`docs/VALIDATOR-ROLE.md`](docs/VALIDATOR-ROLE.md) | Rol VALIDADOR: validación de pagos por Transfermóvil |
| [`docs/QUEUE-WORKER.md`](docs/QUEUE-WORKER.md) | Worker en proceso de la cola durable |
| [`docs/API-ANALYZE.md`](docs/API-ANALYZE.md) | Contrato asíncrono de `POST /api/analyze` (202 + `jobId`) |
| [`docs/SERVICE-KEY.md`](docs/SERVICE-KEY.md) | ServiceKey: formato, scopes y matriz de permisos |
| [`docs/CRON-TRENDS.md`](docs/CRON-TRENDS.md) | Cron del recolector de tendencias |
| [`docs/EDITORIAL_*.md`](docs/) | Pipeline editorial: scoring, brief, generación |
| [`docs/EVIDENCE_FIRST.md`](docs/EVIDENCE_FIRST.md) | Pipeline de generación trazable (registro cerrado de evidencia) |
| [`docs/SCORING.md`](docs/SCORING.md) | Trend Intelligence: factores y pesos |
| [`docs/M3.5.21-CLOSURE.md`](docs/M3.5.21-CLOSURE.md) | Consolidación M3.5.21 (cola, caché, jobs, ServiceKey) |
| [`docs/M3.5.21-FINAL-REPORT.md`](docs/M3.5.21-FINAL-REPORT.md) | Informe final A–Q de M3.5.21-FINAL-CLOSE |
| [`docs/M3.5.23-G6-POSTGRES-INTEGRATION.md`](docs/M3.5.23-G6-POSTGRES-INTEGRATION.md) | Validación de integración PostgreSQL de ServiceKey |
| [`docs/SERVICEKEY-MIGRATION.md`](docs/SERVICEKEY-MIGRATION.md) | Estado verificado del esquema de producción y SQL de seguridad |
| [`docs/BACKUP-RESTORE.md`](docs/BACKUP-RESTORE.md) | Backup, verificación de integridad y restauración aislada |
| [`docs/PRODUCTION-MIGRATION.md`](docs/PRODUCTION-MIGRATION.md) | Runbook de migración de esquema (preparado, no ejecutado) |
| [`docs/MANUAL-QA.md`](docs/MANUAL-QA.md) | Checklist de QA manual para staging (preparada, no ejecutada) |
| [`docs/PERFORMANCE-TTFB-2026-12.md`](docs/PERFORMANCE-TTFB-2026-12.md) | Auditoría de TTFB y caché de las rutas públicas |
| [`docs/SEO-GEO-AUDIT-2026-12.md`](docs/SEO-GEO-AUDIT-2026-12.md) | Auditoría SEO/GEO de producción |
| [`docs/CAMPAIGN-PRIMEROS-CLIENTES-2026-12.md`](docs/CAMPAIGN-PRIMEROS-CLIENTES-2026-12.md) | Campaña de los primeros 10 clientes de pago |
| [`docs/AUDIT-ai-growth-engine.md`](docs/AUDIT-ai-growth-engine.md) | Auditoría original del Growth Engine (propuesta; ya implementada en parte) |
| `.operator-shared/operator.md` | Reglas compartidas de código, pagos y despliegue |
| `.opencode/anchor.md` | Contexto del proyecto para el agente |

> `DOC-admin.md` y `DOC-validator.md` están en `.gitignore` (documentación de rol **local**, no versionada).
> Su contenido vive ahora en `docs/ADMIN-PANEL.md` y `docs/VALIDATOR-ROLE.md`.

## Licencia

Uso privado — The Serene Lens

---

## Cambios en esta actualización (2026-12-22)

- **Visión IA**: se corrige a Gemini `gemini-3.5-flash-lite` como proveedor **único**. NVIDIA NIM se eliminó
  del código (`src/lib/vision.ts` delega solo en Gemini); ya no existe `src/lib/nvidia-vision.ts` ni
  `NVIDIA_API_KEY` en `env.ts`.
- **Chat**: Groq `openai/gpt-oss-120b` (no `llama-3.3-70b-versatile`), con fallback a Gemini texto.
- **Pagos**: se refleja el estado real — Transfermóvil operativo; **QvaPay con checkout ACTIVO en
  producción** pero sin smoke test con dinero real; PayPal en **sandbox** y apagado. **TropiPay (EUR,
  tarjeta) ya está mergeado en `main`** (PR #24) con webhook firmado y reconciliación admin, pero sigue
  **sin credenciales, sin desplegar y apagado** (`NEXT_PUBLIC_TROPIPAY_ENABLED`).
- **Registro**: Turnstile (CAPTCHA server-side, opcional) y verificación de email por código de 6
  dígitos en Redis (`src/lib/email-verification.ts`); el email real sigue siendo un stub, así que el
  código se muestra en pantalla.
- **Legales y copy honestos** (PR #29): `/privacy`, `/terms`, `/payment-policy` y la UI de suscripción
  alineadas con el código (sin promesas de renovación automática — el cobro es único; sin email).
- **SEO**: canonical global sin duplicados y `/login` con SSR (PR #25 y #27).
- **Runbooks**: se enlaza `docs/RUNBOOKS.md` (nivel 0/1/2 + escalación, PR #30) y `ESTADO.md`.
- **Planes**: se documentan los 5 planes + sus anuales (incluido `PRO_ANNUAL` $99.99, que faltaba) y los
  5 packs con su ID real.
- **CSRF**: 46 → **80** rutas API de mutación protegidas (de 139 rutas API en total).
- **Crons**: se listan los **16** endpoints reales (antes 10) y se documenta la alternativa
  `x-cron-secret` y los workflows de GitHub Actions.
- **Documentación**: se añade `docs/README.md` (índice), `docs/ADMIN-PANEL.md` y `docs/VALIDATOR-ROLE.md`;
  se corrigen las referencias rotas a `DOC-admin.md` / `DOC-validator.md` (no versionadas).
- **Entorno**: la tabla de variables se contrasta con `.env.example` y con el schema Zod de `src/lib/env.ts`
  (añadidas `TROPIPAY_*`, `TURNSTILE_SECRET_KEY`, `EMAIL_VERIFICATION_SHOW_CODE`).
