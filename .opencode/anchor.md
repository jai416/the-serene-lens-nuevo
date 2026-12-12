## ⚠️ RULES FOR TOOL USAGE (MANDATORY)
- **Context7**: You MUST use the `context7` MCP to verify Next.js 16, Prisma, or PayPal SDK APIs BEFORE writing or modifying code. Do not assume APIs based on older Next.js versions or hallucinate endpoints.
- **GrowthKit**: If the user asks about marketing, user acquisition, pricing strategy, or finding customers for "The Serene Lens", you MUST query the `growthkit` MCP first.
- **Proactive Execution**: Do not wait for the user to explicitly ask you to use a tool. If a task requires external data (docs, CRM, etc.), use the tool immediately and then show the result.

## Goal
Estabilizar y lanzar plataforma con IA funcional (Gemini visión + Groq chat), notificaciones web, guías únicas, migración completa de email a notificaciones internas, y soporte PayPal.

## Constraints & Preferences
- Gemini 2.0 Flash solo para visión (análisis piel + escáner ingredientes). Groq `llama-3.3-70b-versatile` para TODO el chat (RAG + `/asistente`)
- PayPal sandbox (USD, clientes internacionales) + Transfermóvil (CUP/Cuba). QvaPay reintroducido como cliente alterno para Cuba (checkout apagado por flag `NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED`); health reporta "no configurado · checkout inactivo"
- Paleta light mode only: primary `#88B078`, bg `#F8F9FA`, text `#1A1A1A`
- Locale EN/ES auto-detect + toggle manual
- Email desactivado: todas las funciones reemplazadas por stubs. Notificaciones web son el reemplazo. Password reset devuelve link directo en pantalla
- `.npmrc legacy-peer-deps=true` requerido permanentemente por `@sentry/nextjs` vs Next.js 16

## Progress
### Done
- **✅ FASE B (PayPal sandbox verificado desde Render)**: `GET /api/health?deep=1` → `paypalDeep: reachable=true · credentials_valid=true · api_reachable=true · api_authorized=true · entorno: sandbox` (2026-12-12). **Las credenciales sandbox SÍ están en Render** y `PAYPAL_API_URL` apunta a sandbox (NO al default LIVE). Captura real + activación en sandbox siguen pendientes (ver Next Steps)
- **Chequeo profundo de PayPal**: `src/lib/paypal-health.ts` + `?deep=1` en `/api/health` — clasifica `edge_block_http_*` (WAF/CDN), `network_error`, `http_*`, `not_configured`; nunca expone token/client id/secret
- **Simulador offline de PayPal**: `scripts/paypal-sandbox-sim.ts` — ejercita el código real con `fetch` fake: **32/32 comprobaciones OK** (0 red, 0 BD)
- **Hook pre-commit arreglado**: `prettier` como devDependency + `.prettierrc`/`.prettierignore`; `lint-staged` sale exit 0 y **no hace falta `--no-verify`**
- **Auditoría SEO/GEO + fixes** (PR #2 → `8f84583`) y **hardening de pagos QvaPay + health** (PR #1 → `6b6fa07`) mergeados a `main`; auto-deploy de Render verificado (`/llms.txt` 200, CSP de Clarity desbloqueada)
- **QvaPay → PayPal migración completa**: Prisma schema (todos los modelos actualizados a `paypalOrderId`/`paypalSubscriptionId`). Nuevo `src/lib/paypal.ts` con `createPayPalOrder()`, `capturePayPalOrder()`, `verifyPayPalOrder()`. API routes de create, create-pack, create-guide, webhook, verify, verify-guide migradas. Frontend pages (pricing, subscription, admin, guides) actualizadas. `src/lib/payments.ts` eliminado. CSP, layout, render.yaml, seed-knowledge, .opencode/anchor.md actualizados. `prisma generate` ejecutado
- **PayPal sandbox configurado**: `.env.local` con `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_API_URL=https://api-m.sandbox.paypal.com`. Credenciales verificadas — access token obtenido exitosamente
- **CSRF añadido a 25 endpoints**: feedback (4), notifications (3), analysis (4), skin-diary (2), user (4), contact (1), community (7)
- **Logger reemplazó console.log/error**: 13 instancias migradas (api-response, sentry, auth, health, admin challenges, emails, guides, user, check-in)
- **Blog XSS sanitizado**: `dangerouslySetInnerHTML` en `blog/[slug]/page.tsx` ahora sanitiza scripts, event handlers y `javascript:`
- **N+1 queries eliminados**: `badge.service.ts` (Promise.all + createMany), `cleanup-trials/route.ts` (updateMany), `send-reminders/route.ts` (createMany), `telegram-handlers.ts` (validate/activate/broadcast usan batch updateMany + createMany)
- **Paginación cursor-based**: community posts y comments ahora soportan `?cursor=` con `hasMore`
- **CSP actualizado**: connect-src incluye `generativelanguage.googleapis.com`, `api.groq.com`, `api-m.paypal.com`, `api-m.sandbox.paypal.com`, `api.qrserver.com`
- **Preconnect añadido**: Gemini API, Groq, PayPal en `layout.tsx`
- **removeConsole: true**: console.log no llega al cliente en producción
- **Service worker lazyOnload**: inline script convertido a `<Script strategy="lazyOnload">`
- **Performance hero image**: `priority` en hero de homepage, `loading="lazy"` en productos
- **revalidateTag corregido**: 9 calls ahora pasan segundo argumento `"max"` (Next.js 16.2.11 requiere 2 args)
- **Imports no usados removidos**: `Clock`, `MessageSquare` de dashboard/page.tsx
- **`as any` → tipos reales**: dashboard, esthetician, history pages
- **Manifest duplicado removido**: `layout.tsx`
- **`typeof window === "undefined"` removido**: analysis/page.tsx (archivo `"use client"`)
- **`public/robots.txt` eliminado**: competía con dynamic `robots.ts`
- **`localhost:3000` fallback eliminado**: forgot-password/route.ts
- **Tests**: 239/239 pasando en 27 archivos (webhook.test.ts reescrito para PayPal)
- **Commits**: `dc6b87b`, `99c1ec3`, `5064cff`, `96419e3`, `d5259b3`, `91d96cd` — todos pusheados a main
- **CSRF delete-account fix**: `DELETE()` ahora acepta `NextRequest` y pasa `req` a `validateCsrf` (antes creaba fake Request vacío = bypass total)
- **JSON.parse safety**: comparison route envuelve `JSON.parse(clean)` en try/catch con error explícito
- **Bot-knowledge N+1 fix**: `forEach` con fire-and-forget reemplazado por `Promise.allSettled` + `map`
- **Auth empty catch blocks**: 4 `.catch(() => {})` ahora loggean error vía `logger.error()` (welcome notification, rate limit clear, trial setup, username gen)
- **Zod validation community groups POST**: `createGroupSchema` con name/slug/description/image validados via `safeParse`

### In Progress
- Esperar que el usuario instale dependencias localmente y haga deploy en Render

### Blocked
- **`GEMINI_API_KEY` expirada/inválida**: da 403 Forbidden. Necesita renovarse en Google AI Studio
- **`GROQ_API_KEY` expirada**: da 403 Forbidden. Necesita renovarse en consola de Groq
- **Build Bus error en local**: segfault módulo nativo (Prisma/SWC). Solo en esta máquina, en Render funciona
- **PayPal bloquea la IP de Cuba en el edge**: sandbox, live y `www.paypal.com` devuelven **403 HTML** (Varnish/Cloudflare) ANTES de evaluar credenciales — control `api.github.com` responde 200. Desde esta máquina **no** se puede aprobar/capturar en sandbox; el servidor en Render sí llega (`reachable=true`)
- **Tabla `ServiceKey` ausente en producción**: el modelo existe en `prisma/schema.prisma` pero no hay tabla en Supabase → la función de claves de servicio queda inutilizable (degrada fail-closed, sin crash). Requiere migración aditiva

## Key Decisions
- **QvaPay reemplazado por PayPal**: QvaPay eliminado completamente del código (env vars, lib, API routes, frontend, docs). PayPal implementado vía REST API. Transfermóvil se mantiene para Cuba
- **CSRF priorizado en endpoints críticos**: 25 endpoints cubiertos (feedback, notifications, analysis, user, contact, community). Restantes ~45 endpoints admin tienen prioridad media
- **Gemini y Groq APIs actualmente no funcionales**: ambas keys expiradas. Sin renovación no funcionan análisis piel, escáner ni chat RAG
- **`revalidateTag("x", "max")`**: Next.js 16.2.11 cambió la firma — segundo argumento requerido

## Next Steps
1. ⚠️ **Renovar `GEMINI_API_KEY`** en Google AI Studio (la actual da 403)
2. ⚠️ **Renovar `GROQ_API_KEY`** en consola de Groq (también da 403)
3. **Fase B bis — compra end-to-end en sandbox**: crear orden → aprobar en navegador → capturar → `COMPLETED` → plan/Subscription activos. Requiere una IP que PayPal no bloquee (la de Cuba da 403) o una cuenta compradora sandbox; la captura ya está conectada en código (`capturePayPalOrder()` + verificación `COMPLETED`) y validada con el simulador offline
4. **Implementar la cancelación de suscripción** prometida en `/terms` (hoy no existe): bloqueante legal para vender en la UE
5. **Renovaciones automáticas** (hoy el plan expira y el usuario baja a FREE sin aviso) y recordatorios de vencimiento de pago
6. **Migración aditiva de `ServiceKey`** en producción + parche Prisma versionado
7. **Configurar `TELEGRAM_BOT_TOKEN` en Render** si se desea UV alerts funcionales

## Critical Context
- **Render URL**: `https://the-serene-lens-nuevo.onrender.com`
- **Último commit**: `cdec410` en `main` (chequeo profundo de PayPal + scripts de sandbox); `6b6fa07` (pagos QvaPay), `8f84583` (SEO/GEO) — los 3 PRs mergeados, **auto-deploy de Render activo**
- **PayPal en Render**: sandbox verificado (`?deep=1` → credentials_valid=true, api_authorized=true, entorno=sandbox). `PAYPAL_API_URL=https://api-m.sandbox.paypal.com` está definido en Render (NO cae al default LIVE)
- **Modelos**: Gemini 2.0 Flash para visión (análisis piel, escáner ingredientes). Groq `llama-3.3-70b-versatile` para chat RAG + `/asistente`. **No hay modelos vision disponibles en Groq**
- **Gemini API**: `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent`
- **PayPal API**: sandbox `https://api-m.sandbox.paypal.com` (en `.env.local`). Producción `https://api-m.paypal.com` (default en `env.ts` si no se configura)
- **Groq API**: `https://api.groq.com/openai/v1/chat/completions`
- **`.npmrc legacy-peer-deps=true`**: crítico para build con Sentry + Next.js 16
- **Redis Upstash**: configurado para rate limits y contadores
- **Email desactivado**: `src/lib/email.ts` es stub. Notificaciones web son canal activo. Password reset muestra link en pantalla
- **CRON_SECRET local**: `6fa3cf59eb56ed8979b033cb109a3939f3f626b4efad80e2e7e8d0c0feaba29b`
- **API keys locales**: `GEMINI_API_KEY` y `GROQ_API_KEY` ambas expiradas (403). Las de Render son independientes
- **PayPal sandbox credentials en `.env.local`**: `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_API_URL=https://api-m.sandbox.paypal.com` — NO commiteados (`.env.local` en `.gitignore`)
- **Tests**: 1234 pasando + 1 skipped (78 archivos) — incluye `paypal-health.test.ts` (8) y health `?deep=1` (3)
- **Simulador offline de PayPal**: `npx tsx scripts/paypal-sandbox-sim.ts` → 32/32, sin red y sin BD. Útil para re-validar la lógica de captura tras cualquier cambio
- **CSRF**: 25 endpoints cubiertos, ~45 admin endpoints restantes (prioridad media)

## Relevant Files
- `src/lib/paypal-health.ts`: NUEVO — `checkPayPalDeep()` para `?deep=1`
- `src/app/api/health/route.ts`: MODIFICADO — chequeo profundo `paypalDeep` (degrada el health si PayPal no está accesible)
- `src/lib/paypal.ts`: NUEVO — `createPayPalOrder()`, `capturePayPalOrder()`, `verifyPayPalOrder()`, `isPaypalConfigured()`, `getPayPalApiUrl()`
- `scripts/paypal-sandbox-sim.ts`: NUEVO — simulador offline (32 comprobaciones)
- `scripts/paypal-sandbox-check.mjs`: NUEVO — prueba contra la API sandbox de PayPal (`create` / `verify`)
- `scripts/cleanup-test-user.ts`: NUEVO — limpieza de usuarios de prueba (dry-run por defecto)
- `.prettierrc` / `.prettierignore`: NUEVOS — formato del repo + hook pre-commit operativo
- `src/lib/payments.ts`: ELIMINADO — reemplazado por paypal.ts
- `src/lib/env.ts`: MODIFICADO — QVAPAY_* → PAYPAL_*. `GEMINI_API_KEY` añadido al schema. `EXCHANGERATE_API_KEY`, `RESEND_API_KEY` eliminados
- `src/app/api/payments/*.ts`: TODOS REFACTORED — QvaPay → PayPal (create, create-pack, create-guide, webhook, verify, verify-guide)
- `src/app/api/payments/webhook/__tests__/webhook.test.ts`: REESCRITO — 23 tests para PayPal flow
- `src/app/api/contact/route.ts`: MODIFICADO — CSRF añadido
- `src/app/api/feedback/*.ts`: MODIFICADO — CSRF añadido (4 endpoints)
- `src/app/api/notifications/*.ts`: MODIFICADO — CSRF añadido (3 endpoints)
- `src/app/api/analysis/[id]/*.ts`: MODIFICADO — CSRF añadido (4 endpoints)
- `src/app/api/skin-diary/route.ts`: MODIFICADO — CSRF añadido
- `src/app/api/user/*.ts`: MODIFICADO — CSRF añadido (4 endpoints); delete-account CSRF bugfix
- `src/app/api/user/comparison/route.ts`: MODIFICADO — JSON.parse try/catch + CSRF
- `src/app/api/community/*.ts`: MODIFICADO — CSRF añadido (7 endpoints), paginación cursor-based, Zod validation POST
- `src/app/api/community/groups/route.ts`: MODIFICADO — Zod `createGroupSchema` con `safeParse`
- `src/lib/telegram-handlers.ts`: MODIFICADO — N+1 eliminado (validate/activate/broadcast batch ops)
- `src/lib/services/badge.service.ts`: MODIFICADO — N+1 eliminado (Promise.all + createMany)
- `src/app/api/cron/cleanup-trials/route.ts`: MODIFICADO — N+1 eliminado (updateMany)
- `src/app/api/cron/send-reminders/route.ts`: MODIFICADO — N+1 eliminado (createMany)
- `src/app/blog/[slug]/page.tsx`: MODIFICADO — sanitización XSS en contenido HTML
- `src/app/layout.tsx`: MODIFICADO — preconnect Gemini/Groq/PayPal, service worker lazyOnload, manifest duplicado removido
- `src/app/page.tsx`: MODIFICADO — hero image `priority`
- `src/app/products/page.tsx`: MODIFICADO — product images `loading="lazy"`
- `src/app/analysis/page.tsx`: MODIFICADO — `typeof window` guard removido, lazy loading en imágenes
- `src/app/dashboard/page.tsx`: MODIFICADO — imports no usados removidos, `as any` → tipo real
- `src/app/dashboard/esthetician/page.tsx`: MODIFICADO — `as any` → tipo real
- `src/app/dashboard/history/page.tsx`: MODIFICADO — `any[]` → `EvolutionPoint[]`
- `src/app/dashboard/error.tsx`: MODIFICADO — `console.error` → `logger.error`
- `src/app/analysis/error.tsx`: MODIFICADO — `console.error` → `logger.error`
- `src/lib/api-response.ts`: MODIFICADO — `console.error` → `logger.error`
- `src/lib/sentry.ts`: MODIFICADO — `console.error` → `logger.error`
- `src/lib/auth.ts`: MODIFICADO — `console.error` → `logger.error`, 4 `.catch(() => {})` → `logger.error`
- `src/lib/bot-knowledge.ts`: MODIFICADO — `forEach` fire-and-forget → `Promise.allSettled`
- `next.config.mjs`: MODIFICADO — `removeConsole: true`, CSP domains añadidos
- `prisma/schema.prisma`: MODIFICADO — `User.qvapayId` eliminado
- `prisma/seed-knowledge.ts`: MODIFICADO — QvaPay → PayPal (3 referencias)
- `render.yaml`: MODIFICADO — QVAPAY_* → PAYPAL_*
- `public/robots.txt`: ELIMINADO — competía con dynamic `robots.ts`
