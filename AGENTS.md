# AGENTS.md — The Serene Lens

## Decisiones Técnicas

### Guías — Imágenes SVG en lugar de JPG duplicados
- seed.ts usaba JPGs de Pexels reutilizados en múltiples guías (misma imagen para 3 guías distintas)
- **Solución**: Reemplazadas con SVGs temáticos de `/guides/*.svg` (50 SVGs únicos ya existentes de seed-guides.ts). Cada guía tiene su propio SVG acorde al tema.

### Homepage — SkinTest y LeadMagnet eliminados
- **Mini Test**: Se quitó el componente SkinTest de la landing page porque es una versión reducida que compite con el análisis real por IA
- **Lead Magnet**: Se quitó el formulario de captura de email para la guía gratuita (está en `/guides` y no necesita estar en la landing)
- **Orden**: HowItWorks → Features → ActionCards → Pricing → FAQ

### Admin Panel — Quick Access rediseñado
- Layout cambió de `grid-cols-9 gap-2` a `grid-cols-6 gap-3` con cards individuales (icono + borde + hover)
- Se añadieron métricas: nuevos esta semana, análisis del mes, pagos completados, guías vendidas, suscripciones activas

### Traducciones (Locale)
- El sistema existía pero solo cubría ~40% de las páginas del dashboard
- **Añadidas** +90 nuevas claves de traducción para history, subscription, report, diary, support, guides, challenges, referrals, social, clinic-settings, b2b, footer, sidebar

### IA con memoria (Mejora 1)
- El prompt de Groq incluye ahora los últimos 5 análisis del usuario con fechas, tipo de piel y hallazgos
- La IA recibe instrucciones explícitas de comparar patrones y dar seguimiento ("En tu último análisis vimos X, ahora notamos Y")
- Implementado en `src/lib/services/analysis.service.ts` y `src/lib/groq.ts`

### Productos guardados + Conflictos (Mejora 2)
- Nuevo modelo `UserSavedProduct` en Prisma
- Botón "Guardar producto" en cada ficha de producto
- Dashboard `/dashboard/products` para ver productos guardados
- `IngredientService` con 10 reglas de conflictos conocidos (retinol+BHA, niacina+vitamina C, etc.)
- Los conflictos se detectan automáticamente al guardar productos y al escanear ingredientes nuevos

### Insignias con propósito (Mejora 3)
- Modelos `Badge` y `UserBadge` en Prisma
- 8 insignias: primer análisis, rachas de 3/7/30 días, 5/10/25 análisis, mejora de hidratación
- Evaluación automática tras cada análisis via `BadgeService`
- Visualización en la página de historial via `BadgeDisplay` component

### Comunidad segmentada (Mejora 4)
- API completa con posts, comentarios, grupos y membresía
- 6 grupos por tipo de piel (grasa, seca, mixta, sensible, normal, general)
- La página `/community` detecta el `skinType` del usuario y muestra primero el grupo recomendado
- Seed script `seed-community.ts` para crear grupos e insignias

### Dashboard evolución FREE (Mejora 5)
- Se eliminó la restricción que bloqueaba el gráfico de evolución para usuarios FREE
- Gráfico Recharts con 6 métricas y tendencias visible para todos

### Alertas climáticas (Mejora 6)
- Cron `/api/cron/weather-alert` implementado: compara humedad y temperatura diaria
- Notifica cuando humedad cambia >20% o temperatura >5°C respecto al día anterior
- Crea `Notification` en la app y envía mensaje Telegram si el usuario tiene vinculado
- Nuevo modelo `WeatherLog` para almacenar histórico climático

### Arquitectura Telegram
- Comandos: `/asistente` (Groq `openai/gpt-oss-120b`), `/start`, `/precios`, `/ayuda`, `/planes`, `/blog`, `/productos`, `/skin`, `/cancelar`
- `/asistente` requiere plan pago con límite diario según plan (10/25/50/100)
- Keyboard incluye botón "🤖 Asistente"

### Precios (fuente de verdad: `src/lib/pricing.ts` — verificado 2026-12-20)
| Plan | ID | Mensual | Anual | Análisis/mes |
|------|----|---------|-------|--------------|
| Essential | `FREE` | $0 | — | 3 |
| Premium | `PREMIUM` | $7.99 | $79.99 | Ilimitados |
| Pro | `PRO` | $9.99 | $99.99 | Ilimitados |
| Pro+ | `PRO_PLUS` | $14.99 | $199.99 | Ilimitados |
| Esteticista | `ESTHETICIAN` | $49.99 | $499.99 | Ilimitados |

Packs: `BASIC` $1.99/3 · `POPULAR` $4.99/5 · `PACK_10` $4.99/10 (el "más popular") ·
`ADVANCED` $6.99/15 · `PACK_25` $9.99/25. Caducan a los 30 días (`PACK_EXPIRY_DAYS`).

> Histórico de cambios de precio (conservado): PREMIUM $4.99 → $7.99/mes · PREMIUM_ANUAL $49.99 → $79.99/año ·
> ESTHETICIAN $29.99 → $49.99/mes · PRO_PLUS_ANNUAL $199.99/año.

> Nota: los IDs reales de los planes anuales llevan **doble N** (`PREMIUM_ANNUAL`, `PRO_ANNUAL`,
> `PRO_PLUS_ANNUAL`, `ESTHETICIAN_ANNUAL`); este documento usaba `*_ANUAL` (un solo N) por error.

### Fixes posteriores
- `User` no tiene campo `skinType` — se obtiene del último `SkinAnalysis` en lugar del perfil del usuario
- `SKIN_TYPE_GROUPS` (array estático) no tiene `_count` — se usa el objeto de DB para acceder a members/posts
- `GEMINI_API_KEY` se configura en `.env` local y en variables de entorno de Render

### Decisiones de AI (estado real verificado 2026-12-20)
- **Gemini `gemini-3.5-flash-lite`** es el **único** proveedor de visión (análisis de piel + escáner de ingredientes).
  - `src/lib/vision.ts` delega **solo** en `gemini-vision.ts`. Ya **no existe** `src/lib/nvidia-vision.ts`
    ni `NVIDIA_API_KEY` (tampoco en `src/lib/env.ts`).
  - Motivo de la eliminación de NVIDIA NIM (documentado en `src/lib/vision.ts`): sus Trial Terms (v.2025-09-19)
    restringen el endpoint gratuito a "testing and evaluation" (§1.2/1.4), prohíben subir datos personales como
    fotos faciales (§4.3) y usan el contenido para mejorar productos sin opt-out (§3.3).
  - `gemini-2.0-flash` fue **retirado por Google** (404) y `gemini-2.5-flash` está **deprecado** (2026-12-01);
    el sucesor oficial es `gemini-3.5-flash-lite`. `temperature`/`top_p`/`top_k` están deprecados: **no se envían**.
- **Groq** para TODO el chat: RAG + `/asistente` — modelo **`openai/gpt-oss-120b`** (`src/lib/groq-chat.ts`)
  - `llama-3.3-70b-versatile`, `llama-3.1-8b-instant` y `meta-llama/llama-4-scout` **ya no existen** en esta key
  - Modelos de visión de Groq: **todos descontinuados** (`model_decommissioned`) ⇒ la visión nunca vuelve a Groq
  - `/api/user/comparison` con imágenes usa `vision.ts` (Gemini), porque Groq no da visión
  - **Fallback de texto**: si Groq falla, `groq-chat.ts` cae a `generateGeminiText()` (`src/lib/gemini-text.ts`,
    mismo modelo `gemini-3.5-flash-lite`)
- `gemini-chat.ts` eliminado — `/asistente` migrado a Groq
- Rate limit de `/asistente` persiste en Redis (`checkRateLimit()` con key `asistente:daily:{userId}`),
  límites por plan: Premium 10 · Pro 25 · Pro+ 50 · Esteticista 100 (`ASISTENTE_LIMITS`)

### Embudo de conversión (Nov 2026)
- **Plan Essential unificado a 3 análisis/mes** (antes: pricing.ts aplicaba 6 pero toda la UI decía 1 — corregido en pricing, translations EN/ES, telegram-responses, notifications, landing)
- **Análisis guest SIN registro**: `POST /api/analyze` acepta anónimos → 1/día por IP (`analyze:guest:{ip}`), NO guarda en DB, devuelve `{ guest: true, result }`. Si la IA falla se devuelve el intento (`clearRateLimit`). Componente `src/components/guest-result.tsx` muestra resultado + CTA de registro
- **Paywall post-análisis**: en `/analysis/results/[id]`, usuarios FREE ven card de upgrade → /pricing
- **Prueba social en landing**: sección con datos REALES (<30s, 50 guías, 6 comunidades, 8 insignias) — sin métricas inventadas (coherente con "Sin Engaños")
- **Oferta de lanzamiento**: banner en /pricing comunicando el trial automático de 7 días Premium que ya existe en `auth.ts` (`trialEndsAt = now + 7d` en registro y OAuth)
- **PayPal NO sirve en Cuba** (decisión del usuario): QvaPay y Transfermóvil se mantienen como métodos reales. PayPal queda configurado pero es sandbox

### Documentación (estado verificado 2026-12-20)
- **README.md**: documentación oficial: stack, planes, variables, comandos, crons, estructura
- **DOC-payments.md**: pasarelas (Transfermóvil, QvaPay, PayPal, TropiPay), precios, idempotencia, troubleshooting
- **CRON-SETUP.md**: configuración de los crons (cron-job.org y GitHub Actions)
- **ESTADO.md** (raíz): verdad única de producción — manda sobre cualquier otro doc si discrepan
- **docs/RUNBOOKS.md**: runbooks nivel 0/1/2 y matriz de escalación (PR #30)
- **docs/README.md**: índice de `docs/`
- **docs/ADMIN-PANEL.md** y **docs/VALIDATOR-ROLE.md**: sustituyen a `DOC-admin.md` y `DOC-validator.md`,
  que están en `.gitignore` (documentación de rol **local**, no versionada) → las referencias
  del README a esos dos ficheros estaban rotas para cualquiera que clonase el repo
- **AGENTS.md** (este fichero): contrato del repo para agentes — decisiones, hallazgos y estado real
- `.operator-shared/operator.md`: reglas compartidas de código, pagos y despliegue
- `.opencode/anchor.md`: contexto del proyecto para el agente

### Auditoría profunda del panel admin y la web (Nov 2026)
**1. Schema de BD desfasado** — la migración QvaPay→PayPal se aplicó al código pero NUNCA a la base: faltaban `Payment.paypalOrderId` y `Subscription.paypalSubscriptionId` → `/api/admin/payments` y `/api/admin/analytics` devolvían **500**. Corregido con un push **aditivo** (los campos legacy de QvaPay se re-agregaron al schema para no perder datos, porque es el método real en Cuba).

**2. Gating de planes roto con las variantes `_ANNUAL`** — todos los features comparaban el plan por string exacto, así que quien compraba el plan anual quedaba **fuera**: las 4 APIs de esteticista devolvían **403** para `ESTHETICIAN_ANNUAL`. Creados `basePlan()`, `isEstheticianPlan()`, `hasProAccess()`, `hasProPlusAccess()` en `pricing.ts` y migrados **17 gates** (10 APIs + 7 UI).

**3. Base de conocimiento del bot envenenada** — el sync scrapeaba las propias páginas y quitaba los tags de TODO el HTML, así que 13 entradas guardaban el chrome de navegación ("The Serene Lens | ... Inicio Productos ...") truncado a 3000 chars. El bot respondía con eso. Ahora el sync extrae solo `<main>`, descarta script/nav/header/footer, rechaza contenidos <200 chars y no crea placeholders. Borradas 15 entradas basura (13 scrapeadas + 1 placeholder + "Predictor de Envejecimiento" de una feature ya borrada).

**4. APIs admin sin interfaz** (datos que salían de la DB pero no se mostraban) — 9 huérfanas. Construidas:
- `/admin/challenges` — CRUD de desafíos (31 en DB, visibles para el usuario en `/dashboard/challenges` sin forma de gestionarlos)
- `/admin/chat` — bandeja de soporte: lista de conversaciones, hilo y respuesta (la API existía desde siempre)
- `/dashboard/chat` — UI del usuario del chat de soporte (no existía: las APIs `/api/chat/*` no las usaba nadie)

**5. Bug de shape de respuesta** — `analysis/page.tsx` leía `data.analysis.id` pero `ok()` envuelve en `{success, data:{...}}` → "Cannot read properties of undefined (reading 'id')" al terminar un análisis. El resumen "Resumen General" era además **texto hardcodeado** en la página, no el `resumenGeneral` real de la IA.

### Auditoría de APIs (Nov 2026) — bugs críticos corregidos
- **`/api/products` devolvía SIEMPRE el catálogo vacío**: `getCache()` es async y no se esperaba → la
  Promise era truthy → `JSON.stringify(promise)` = `{}` y la página `/products` salía vacía. También
  el `setCache` sin await auto-invalidaba la caché en cada request
- **El webhook de PayPal revertía la transacción**: `payload: body` (objeto) en una columna `String`
  → `PrismaClientValidationError` → el `payment.update({status:"completed"})` y el `subscription.create`
  nunca se guardaban. Ahora `payload: JSON.stringify(body)`
- **Los packs PACK_10 y PACK_25 devolvían 400**: el enum del endpoint solo aceptaba
  BASIC/POPULAR/ADVANCED, y el "más popular" de la web era PACK_10. El `isPack` hardcodeado además
  caía en la rama de suscripción y creaba un plan inexistente → 1 análisis/mes y 0 packs entregados.
  Ahora se usa `getPack()` como fuente única
- **Password reset = account takeover**: el endpoint público devolvía el `resetUrl` con token válido a
  cualquiera que conozca el email. Mitigaciones: límite por email (3/h), se invalidan los tokens
  anteriores del mismo identificador y queda traza en el log. ⚠️ El enlace se sigue mostrando en
  pantalla porque el email está desactivado — si se reactiva el email, hay que devolverlo por email
- **8 crons aceptaban `Bearer undefined`** si faltaba `CRON_SECRET` (comparación por string).
  Ahora todos usan `verifyCronSecret(req)`, que falla cerrado
- **Webhook de Telegram fail-open**: sin `TELEGRAM_WEBHOOK_SECRET` no validaba nada. Ahora se bloquea
  (503) si no está configurado
- **IDOR**: `analysis.userId = null` (análisis de cliente de esteticista) lo podía reclamar o leer
  cualquier usuario autenticado. Ahora solo la esteticista propietaria
- **Path traversal** en la descarga de guías (`fileUrl` de la DB sin sanear) → ahora se resuelve
  dentro de `public/guides` y se verifica el prefijo
- **`POST /api/chat/messages` sin sesión** → cualquiera escribía en cualquier chat. Ahora exige sesión,
  limita a 20 msg/min y 2000 caracteres
- **Exploit de regalos**: crear un regalo y canjearlo daba packs gratis ilimitados. Ahora hay límite
  de 2 regalos/día por usuario y 5 canjes/hora
- **Recompensa de racha de 7 días** se cobraba dos veces el mismo día y además se Otorgaba sobre
  `analysisLimit`, un campo legacy que el límite real ignora. Ahora se otorga como `PurchasePack`
  (que sí cuenta) y solo al pasar de 6 a 7 días
- **Shape de respuesta**: `/guides` leía `purchases` (la API devuelve `guides`), `/dashboard/b2b` y
  `/forgot-password` leían la respuesta sin desenvolver `data` → panel B2B vacío y enlace de
  recuperación nunca mostrado
- **Límites de paginación negativos** (`?limit=-5`) provocaban 500 de Prisma → ahora se acotan
- **`analysisBodySchema` es `.strict()`** pero el endpoint inyecta `clientId` → cualquier análisis de
  cliente era rechazado por validación

### Canales de soporte unificados (máx 2) — Nov 2026
Había 3 formas de escribir (contacto público, tickets en /dashboard/support y chat en
/dashboard/chat), y dos de ellas escribían en la MISMA tabla `ContactMessage`:
- **`/contact`** → formulario público para anónimos (ContactMessage sin userId)
- **`/dashboard/chat`** → chat en vivo para usuarios logueados (ChatMessage → /admin/chat
  + aviso Telegram + respuesta desde el panel)
- `/dashboard/support` ahora **redirige** al chat (el endpoint `/api/support/messages`
  sigue existiendo por si acaso, pero sin UI)

### Regalos con pago (Opción A del plan de monetización) — Nov 2026
Antes cualquier usuario creaba un regalo y lo canjeaba = análisis gratis ilimitados:
- `GiftPack.paypalOrderId` (columna aditiva aplicada a producción con consentimiento)
- `POST /payments/gift` → orden PayPal → `GiftPack.status = "awaiting_payment"`
- webhook y `/payments/verify` detectan la orden del regalo → activan SOLO el regalo
  (el comprador no recibe pack ni suscripción; el destinatario canjea con el código)
- `/pricing/success` muestra el código con botón de copiar
- `/payments/redeem-gift` rechaza con mensaje claro si aún no está pagado

### Crons: fix TELEGRAM_TOKEN — Nov 2026
- `uv-alerts` y `weather-alert` leían `TELEGRAM_BOT_TOKEN` (no existe en Render) → 400
  en cada ejecución → notificación de fallo. Unificados a `TELEGRAM_TOKEN`
- Jobs nuevos en cron-job.org: `Daily Report` (8892750, 08:00) y `Telegram Onboarding`
  (8893015, 10:00) — ver CRON-SETUP.md

### Auditoría de APIs (Nov 2026) — cierre
- 29 endpoints sin ningún llamador en la UI. Decisión: **NO borrarlos** — varios son el soporte del
  bot de Telegram y de los pagos (gift/link-telegram), y otros están "reservados" para el embudo
  (chat, community comments/likes, check-in). Revisar cuando haya métricas de uso reales
- CSRF de admin: **cerrado** — las 18 mutaciones admin validan `validateCsrf` y toda la UI admin
  usa `apiFetch` (que inyecta el header)
- `admin/analytics`: pasa de cargar la tabla Payment entera a `aggregate` (evita OOM)
- Paginación ausente en `admin/payments`, `admin/users`, `admin/messages`, `admin/audit-logs`
  → añadir `take`+`skip` cuando crezca el volumen (hoy es pequeño)

### Funnel de adquisición por Telegram (Nov 2026)
`src/lib/telegram-analyze.ts` — el bot ignoraba las fotos (`if (!msg?.text) return`), así que el
canal más importante en Cuba estaba muerto:
- **Entradas**: botón "Analizar" en el teclado público, CTA en el saludo, lenguaje natural
  ("analiza mi piel") y comando `/analizar`
- **Flujo**: foto(s) → descarga vía `getFile` → guarda hasta 3 (TTL 30 min) → `/listo` o la 3ª
  foto dispara `analyzeSkinWithGroq` (visión unificada → Gemini `gemini-3.5-flash-lite`)
- **Límites**: 3 análisis/día por chat (con devolución del intento si la IA falla) + cooldown
  de 1 foto/min por chat
- **CTA**: el resultado termina con el enlace a `/register?callbackUrl=/analysis&from=telegram`
- **Verificación**: el webhook acepta updates con el `TELEGRAM_WEBHOOK_SECRET` (403 sin él);
  los comandos quedan en la tabla `TelegramLog`

### Instrumentación del embudo (PostHog, Nov 2026)
Tres eventos para medir guest → registro → pago:
- `guest_analysis_done` — un invitado completó su análisis (deja la marca
  `tsl_guest_analysis_done` en localStorage). Se emite desde `analysis/page.tsx`
- `signup_from_guest` — registro con la marca anterior presente. Se emite desde `login/page.tsx`
- `trial_to_paid` — pago completado con prueba activa. Se emite desde `pricing/success/page.tsx`
- Ya existían: `analysis_started`, `analysis_photo_uploaded`, `analysis_abandoned`,
  `payment_success`, `payment_failed`

Para ver el embudo: PostHog → Insights → **Funnel** con esos 3 nombres, ventana de 14 días.

### Verificación end-to-end en producción (17 Nov 2026)
Recorrido completo con usuario nuevo (registro → trial Premium → análisis → resultados):
- Registro con CSRF de la cookie `csrf-token` (64 hex, la del middleware). Ojo: la cookie de next-auth
  (`__Host-next-auth.csrf-token`) es otra y solo sirve para el callback de credenciales
- El trial de 7 días Premium se activa solo al registrarse ✓
- Análisis logueado → 200 en ~26s con Gemini (en la fecha, NVIDIA), devuelve `analysis.id` + `result`
- Registro en DB con forma canónica v2: 6 métricas, `confidence`, `confidenceReason`, `resumenGeneral`,
  `observations[]`, `routine.morning/evening` ✓
- La página de resultados ahora calcula **6 categorías** (antes 0) y muestra el resumen real de la IA

### Forma canónica de los datos de análisis (`src/lib/analysis-shape.ts`)
La columna `SkinAnalysis.observations` guardaba un array plano de strings mientras la mayoría de consumidores la leían como objeto con métricas → la página de resultados salía con "No determinada / 0 categorías" y el gráfico de evolución nunca tenía datos.
- Canónico v2: `{ v, skinType, observations[], texture, shine, pores, uniformity, apparentSensitivity, apparentOil, confidence, resumenGeneral, routine, ... }`
- `parseObservations()` tolera array legacy (array plano) y objeto legacy
- `toAnalysisView()` = único mapeo a la vista de UI (resultados y comparativas comparten mapper)
- El prompt de IA ahora pide las **6 métricas por categoría** (etiquetas Bajo/Leve/Moderado/Visible/Alto) + `confidence`
- Migrados los 11 consumidores (resultados, evolución, insignias, comparativas, social, informes, telegram, historial, dashboard)

## Archivos clave recientes

| Archivo | Propósito |
|---------|-----------|
| `src/lib/services/badge.service.ts` | Evaluación y asignación de insignias |
| `src/lib/services/ingredient.service.ts` | Detección de conflictos entre ingredientes |
| `src/lib/services/analysis.service.ts` | Análisis de piel con historial completo |
| `src/lib/gemini-vision.ts` | Visión IA con Gemini `gemini-3.5-flash-lite` (análisis piel + escáner ingredientes) — **proveedor único** |
| `src/lib/gemini-text.ts` | Generación de texto con Gemini (fallback del chat Groq) |
| `src/lib/analysis-shape.ts` | Forma canónica de los datos de análisis + parsers tolerantes a legacy |
| `src/lib/client-ip.ts` | IP real del cliente para rate limits (x-forwarded-for con IPs variables) |
| `src/app/admin/challenges/page.tsx` | Gestión de desafíos gamificados (API existía sin UI) |
| `src/app/admin/chat/page.tsx` | Bandeja de soporte (responde a los chats de los usuarios) |
| `src/app/dashboard/chat/page.tsx` | Chat de soporte del usuario (las APIs no las usaba nadie) |
| `src/lib/vision.ts` | Adapter de visión: delega solo en Gemini (NVIDIA se eliminó) |
| `src/lib/groq.ts` | Análisis de piel (usa vision.ts internamente) |
| `src/lib/groq-chat.ts` | Chat Groq con `openai/gpt-oss-120b` para RAG + `/asistente` (fallback a Gemini texto) |
| `src/app/api/cron/weather-alert/route.ts` | Alertas por cambios climáticos |
| `src/app/api/community/` | API completa de comunidad (grupos, posts, comentarios) |
| `src/app/community/page.tsx` | Comunidad segmentada por tipo de piel |
| `src/app/dashboard/products/page.tsx` | Productos guardados con detección de conflictos |
| `src/components/badge-display.tsx` | Visualización de insignias |
| `src/components/save-product-button.tsx` | Botón guardar producto |
| `src/components/webcam-capture.tsx` | Captura de foto con cámara para escanear ingredientes |
| `src/components/qr-code-image.tsx` | Generador de QR para enlace de referido (fallback a API externa) |
| `src/app/api/telegram/webhook/route.ts` | Webhook Telegram con after(), Redis, access check |
| `prisma/seed-community.ts` | Seed de grupos e insignias |

### Webhook Telegram refactorizado con `after()`
- `after()` de Next.js 16 para responder 200 OK instantáneamente y procesar en background
- Cooldown spam migrado de Map en memoria a `checkRateLimit()` con Redis (Upstash)
- Siempre retorna 200 OK incluso en catch (evita reintentos infinitos de Telegram)
- `secret_token` validado con header `X-Telegram-Bot-Api-Secret-Token`
- Lógica de routing extraída a `processUpdate()` para claridad
- `checkTelegramAccess()` extraída como función reutilizable para comandos restringidos

### Rate limits persistentes en Redis
- Asistente rate limit migrado a `checkRateLimit()` con key `asistente:daily:{userId}` en Upstash
- Cooldown spam de comandos también usa `checkRateLimit()` con key `cooldown:telegram:{chatId}`
- Eliminados todos los Map en memoria que se perdían al reiniciar Render

### FREE limit
- `analysesPerMonth: 3` en `pricing.ts` (plan `FREE`, nombre "Essential"). Histórico: 1 → 6 → **3**;
  la UI y el código están alineados en 3

### Escáner de ingredientes por webcam
- Nuevo componente `WebcamCapture` (`src/components/webcam-capture.tsx`)
- Botón "Escanear con cámara" en `/ingredients-analyzer` que activa la cámara trasera
- Captura foto → la envía al mismo endpoint `/api/product-scan` para OCR con Groq Vision
- Compatible con permisos de cámara en mobile y desktop

### Código QR para esteticistas
- Nuevo componente `QRCodeImage` (`src/components/qr-code-image.tsx`) que genera QR del enlace de referido
- Añadido al kit de marketing del esteticista (`/dashboard/esthetician/marketing`)
- El QR codifica `{origin}/register?ref={referralCode}`
- Botón para descargar QR como PNG
- Usa `api.qrserver.com` como backend (qrcode npm no instalable por timeout de red en esta máquina)

### Comunidad con caché
- `getUserSkinType()` envuelta en `cache()` de React para evitar DB roundtrips innecesarios
- `Promise.all()` para paralelizar consultas

### "Ver más" en comunidad
- Posts largos (>150 chars) muestran botón "Ver más" / "Show more"
- Nuevas claves de traducción: `community.showMore`, `community.showLess`

### Modelo Groq actualizado (histórico)
- `llama-3.2-11b-vision-preview` fue deprecado por Groq
- Se intentó reemplazar por `meta-llama/llama-4-scout-17b-16e-instruct` pero ese modelo tampoco existe en Groq
- Todos los modelos vision de Groq fueron descontinuados (`model_decommissioned`)
- **Solución**: migrar la visión (análisis de piel y escáner de ingredientes) a **Gemini**
- Archivo `src/lib/gemini-vision.ts` con `analyzeImageWithGemini()` y `analyzeMultipleImagesWithGemini()`
  (hoy `gemini-3.5-flash-lite`; `gemini-2.0-flash` fue retirado y `gemini-2.5-flash` quedó deprecado)
- `src/lib/groq.ts` ahora usa Gemini internamente (el API pública `analyzeSkinWithGroq` no cambia)
- `src/lib/product-scanner.ts` usa `analyzeImageWithGemini()` directamente
- Groq se usa para TODO el chat (`openai/gpt-oss-120b` en `groq-chat.ts`) — tanto RAG como `/asistente`
- `gemini-chat.ts` eliminado: `/asistente` migrado a Groq (ya no depende de `GEMINI_API_KEY`)
- Aging demo eliminado: componente y API route removidos (código muerto, no se usaba)

### Guías — SVGs únicos generados
- Script `scripts/generate-guide-svgs.ts` genera 50 SVGs únicos con colores por categoría
- Cada SVG tiene título, categoría, ícono representativo y diseño gradient
- PDFs individuales generados para cada guía en `public/guides/*.pdf`
- `seed-guides.ts` actualizado: cada guía tiene su propio `fileUrl` (`/guides/{slug}.pdf`)
- Fallback de imagen agregado a `guides/page.tsx` (como en products page)

### Email reemplazado por notificaciones web
- `src/lib/email.ts` es un **stub**: todas las funciones devuelven "Próximamente", nunca envía emails reales
- Nuevo `src/lib/notifications.ts`: crea notificaciones web en DB (modelo `Notification`)
- Notificaciones expiran a las 48h via cron `/api/cron/cleanup-notifications`
- Campana de notificaciones (`NotificationBell`) en sidebar con contador no leídos
- Dashboard `/dashboard/notifications` con lista completa de notificaciones
- APIs existentes: `GET /api/notifications`, `PUT /api/notifications`, `PATCH /api/notifications/[id]`
- Todos los callers de email reemplazados:
  - Registro: crea `createWelcomeNotification`
  - Auth: crea `createWelcomeNotification`
  - Payment success: crea `createPaymentSuccessNotification`
  - Gift: crea `createGiftNotification`
  - Password reset: devuelve resetUrl directamente en API response
  - Retention cron: crea `createRetentionNotification`
  - Reminder cron: crea `createReminderNotification`
  - Trial cleanup cron: crea `createTrialEndedNotification`
  - Lead magnet: ya no envía email, solo guarda en DB
  - Admin email blast: crea notificaciones web
  - Cron emails: marca todas como web-only

### Admin — Back buttons traducidos
- 10 páginas admin cambiadas de "Volver al panel" hardcoded a `t("common.back", locale)`

### Login — Telegram section en perfil
- Nueva sección en `/dashboard/profile` que muestra estado de Telegram vinculado
- Si no está vinculado, muestra instrucciones para vincular con `@TheSereneLensBot`
- Muestra `telegramId` del usuario si ya está vinculado

### Homepage — Precios actualizados + Footer
- PREMIUM: $7.99/mes ($79.99/año)
- PRO: $9.99/mes ($99.99/año)
- PRO+: $14.99/mes ($199.99/año)
- ESTHETICIAN: $49.99/mes ($499.99/año)
- Nuevo footer con links: /privacy, /terms, /payment-policy, /contact, /about
- Nuevas páginas: /payment-policy, /contact

### Notification Bell (sidebar)
- Componente `NotificationBell` con badge de contador no leídos
- Sidebar item "Notificaciones" en sección Cuenta (con traducción `sidebar.notifications`)
- Claves de traducción agregadas para EN/ES

### Orphaned `notification-bell.tsx` eliminado
- Existían dos archivos: `src/components/notification-bell.tsx` (dead code, 45 líneas) y `src/components/notifications/notification-bell.tsx` (activo, 200+ líneas)
- Se eliminó `src/components/notification-bell.tsx` del repo

### Admin emails → Notificaciones
- La página `/admin/emails` se renombró de "Correo Electrónico" a "Notificaciones"
- Se eliminó el modo email (stub) y el toggle Email/Push
- Ahora solo envía notificaciones web push por segmento

### Password reset con copia
- Al solicitar restablecimiento de contraseña, el enlace se muestra en pantalla con botón "Copiar enlace"
- Ya no depende de email (que es stub)

### Fixes de build
- `src/lib/telegram-handlers.ts`: se agregó `id: true` al `select` de Prisma (faltaba el campo, causaba TS error)
- `src/components/qr-code-image.tsx`: se eliminó el `import("qrcode")` dinámico para evitar error de módulo no encontrado

## Estado crítico — API Keys (actualizado 2026-12-20)
- **Render configurado vía API**: `PAYPAL_*`, `GROQ_API_KEY`, `GEMINI_API_KEY` y `QVAPAY_*` presentes;
  `QVAPAY_*` se mantienen (PayPal no sirve en Cuba — decisión del usuario)
- **`NVIDIA_API_KEY` ya no existe**: se eliminó del código y del schema de `env.ts` (NVIDIA NIM salió
  del flujo de fotografías reales — ver `src/lib/vision.ts`)
- **GEMINI_API_KEY** es la única clave de IA **obligatoria** (`env.ts`): visión + fallback de texto
- **GROQ_API_KEY** es obligatoria: chat RAG y `/asistente` (modelo `openai/gpt-oss-120b`)
- El bot de Telegram `/asistente` usa Groq
- ⚠️ El estado real de las credenciales **en Render** no se puede verificar desde el repo; lo que sí se
  puede verificar es el **código** y el checklist `.opencode/reports/qvapay-golive.md` (2026-12-16)

### Test de APIs en producción (2026-11-16)
- **185 endpoints probados: 184 OK, 0 rotas** (200×21, 401×98, 403×53, 404×6, 405×6, 400×1)
- Los 401/403 son respuestas correctas de auth/CSRF; los 404 son recursos fake esperados; 405 = método equivocado
- `/api/health`: DB ok (60ms), Groq "1 clave configurada" (pero la key es inválida al usarla)
- Script: `/tmp/opencode/api_test.py`, resultados: `/tmp/opencode/api_results.json`

### Fixes de código (Julio 2026)
- **CSRF añadido a +46 endpoints**: +39 anteriores + product-scan, analyze, analyze/stream, register, chat/messages, chat/session, lead-magnet
- **Empty catch blocks loggean errores**: ~25 catch blocks en API routes y lib ahora usan `logger.error()` en vez de silenciar (register, reset-password, gift, analyze/stream, community, product-scan, weather-alert, analysis-cache, analysis.service, payment.service, auth.ts, bot-knowledge)
- **`as any` eliminados**: ~25 casts removidos de session.user (plan/role ya tipados en next-auth.d.ts), navigator.connection, globalThis, Prisma dynamic keys, Record<string, any>, clarity window
- **Hardcoded URLs eliminados**: 44 referencias a `the-serene-lens-nuevo.onrender.com` reemplazadas por `process.env.NEXT_PUBLIC_APP_URL || ""`
- **N+1 queries**: badge.service, cleanup-trials, send-reminders, telegram-handlers, bot-knowledge
- **Paginación cursor-based**: community posts/comments
- **CSP actualizado**: Gemini, Groq, PayPal, QRServer
- **Tests**: 229 pasando en 25 archivos (referencia histórica de esa fecha)

## Estado del build en Render
- `fa45213` (NVIDIA vision + CSRF +46 + TS fixes) **desplegado y verificado en producción** (el endpoint register ya responde con el CSRF nuevo)
- Desde entonces el `main` avanzó hasta `1da0237` (PR #23) con merges verificados y deploy con health `ok`
  (resumen en `.opencode/reports/ronda-final-2026-12-16.md`)
- Siguiente push: embudo de conversión + emojis + modelos de IA corregidos → hacer deploy con clear cache vía API:
  `POST /v1/services/srv-d8arlkuq1p3s73drdc0g/deploys` con `{"clear_cache": "true"}`

## Monitoreo de Visión IA
- `gemini-vision.ts` envía errores a Sentry mediante `captureError` y `captureMessage`
- Auth errors (401/403) = `captureMessage("GEMINI_API_KEY inválida/expirada")` → visible en Sentry Dashboard
- Network errors y fallos inesperados = `captureError()` con contexto
- `GEMINI_API_KEY` es **obligatoria** en `env.ts` (Zod). Ya no hay ninguna variable de NVIDIA

## Growth Engine — M3.5.21 (reglas permanentes)
- **Cola durable**: fuente de verdad `src/lib/queue.ts` + `docs/QUEUE-WORKER.md`; contrato de API en `docs/API-ANALYZE.md`. Un único `queue.add()` para todas las ramas (sesión/ServiceKey); dedupe por fingerprint bajo advisory lock; lease+heartbeat con recuperación acotada (ver §arquitectura de `docs/M3.5.21-CLOSURE.md`).
- **ServiceKey**: documentación completa en `docs/SERVICE-KEY.md`. Formato `gsk_v1_…`; scope `analyze:write` crea trabajos, `analyze:read` consulta `queue-status`/`active`, sin escaladas entre scopes; ambigüedades (sesión+SK, SK+`x-api-key`) → `400` **antes de validar**; revocación/expiración **inmediatas (sin caché de auth)**; identidad **solo del registro persistido**. Rutas integradas: `POST /api/analyze`, `GET queue-status`, `GET active`. Sin panel administrativo y **sin claves emitidas**.
- **Migraciones**: NO existe `prisma/migrations/` — los cambios de schema se aplican como **parche aditivo** en `prisma/patches/` + `prisma validate`; antes de `db push` revisar el diff (patrón en README). El esquema de producción **SÍ está verificado** (ver la nota siguiente); runbook: `docs/PRODUCTION-MIGRATION.md`.
- **Schema de producción VERIFICADO (2026-12-13, solo lectura vía dbhub contra el pooler de Supabase, puerto 6543 transaction mode)**: **63 tablas reales = 63 modelos de Prisma ⇒ esquema EN SINCÍANCIA**, y `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` contra PROD devuelve **diff vacío**. La tabla **`ServiceKey` SÍ existe** (igual que `AnalysisJob.aiStartedAt/analysisId/clientId/idempotencyKey/leaseUntil/photosHash/quotaRefundedAt`, `SkinAnalysis.jobId` y `UsageTracking.jobId`) ⇒ el parche `prisma/patches/20261124_servicekey_additive.sql` es un **NO-OP en producción** (todo `IF NOT EXISTS`). ⚠️ La verificación del **2026-12-12** que afirmaba lo contrario (62 vs 63 tablas, `ServiceKey` inexistente) **era un falso positivo**: se comparó contra otra base, no contra PROD. Lo que sí es real: `AnalysisJob` tiene **0 filas** y el último `SkinAnalysis` es del **2026-11-22** ⇒ **no entra trabajo desde entonces**, no es un fallo de esquema. También existen `Payment.paypalOrderId/qvapayId`, `Subscription.paypalSubscriptionId/qvapayInvoiceId` y `User.qvapayId` ⇒ el código de pagos es compatible con producción.
- **Pruebas**: `npm test` = unitarios (`*.test.ts`, sin PostgreSQL); integración real = `npx vitest run --config vitest.integration.config.ts --fileParallelism=false` con `DATABASE_URL` a base **aislada** (el harness aborta si no coincide; **nunca**5432); `npm run type-check` (tsc); `npm run lint` (ESLint). Resultados por fase: `docs/M3.5.21-CLOSURE.md`.
- **`x-api-key` heredada**: el defecto multipart→`500` quedó **CORREGIDO (autorizado por el dueño, 2026-12-18)**: las 3 lecturas del cuerpo de `POST /api/analyze` son seguras por content-type y devuelven **400** (nunca 500) ante cuerpo no parseable; el multipart **funciona end-to-end** (telegramId + fotos) y el JSON también se parsea (aunque el análisis exige multipart ⇒ 400 explícito). Inventario de consumidores: **ninguno en el repo** (el bot de Telegram NO usa esta ruta). Cobertura: `analyze-routes.test.ts` 59/59. Telegram sin cambios. `GET /api/analysis/[id]` queda **fuera** de ServiceKey (decisión G4).

## Pagos — hardening y verificación (Dic 2026)
- **PayPal ya cobra de verdad**: antes `capturePayPalOrder()` era código muerto (0 invocaciones) → el plan se activaba con `APPROVED` **sin cobrar**. Ahora el flujo es `APPROVED` → `capturePayPalOrder()` → re-consulta a PayPal → **solo `COMPLETED` activa** (falla cerrada).
- **Idempotencia**: verify y webhook comparten un lock en proceso (`src/lib/payment-intent-lock.ts`, `runExclusive`) y el reclamo final es atómico en BD (`updateMany` con status pendiente → `completed` como puerta) → dos llamadas simultáneas **no capturan ni activan dos veces**. Cobertura: `src/lib/__tests__/payment-intent-lock.test.ts` (incluye el escape de lock) + suites de verify/webhook.
- **Importe y moneda**: el importe verificado en PayPal/QvaPay se compara contra la orden local con tolerancia
  `AMOUNT_EPSILON = 0.005` (medio céntimo, `src/lib/paypal-confirmation.ts`) antes de activar; parciales,
  discrepantes o datos ausentes **no activan** y se rechazan con motivo explícito.
- **Webhook PayPal**: se interpreta el payload real (`event_type`, `resource.id`) y se deduplica por el ID de evento `WH-…` (antes leía `body.eventType`/`body.id`, que nunca casaba con un payload real); el estado se **re-consulta a PayPal**, no se confía en el payload.
- **Confirmación en la UI**: `returnUrl` sin `token=` vacío; `/pricing/success` solo muestra "pago confirmado" con verificación satisfactoria del servidor (estados: verificando / confirmado / pendiente-error).
- **QvaPay (Cuba)**: cliente nuevo con firma HMAC, ventana anti-replay, límite de 64 KB del cuerpo, verificación directa del pago y reclamo atómico (una sola activación aunque lleguen dos entregas).
- **TropiPay (EUR, tarjeta)**: integración (Dic 2026) — creación del enlace de pago con el SDK `sertropipay` (**sin tipos** ⇒ `src/types/sertropipay.d.ts`; el SDK lee `TROPIPAY_*` al importarse ⇒ se carga con `import()` dinámico) + webhook con **dos formas de firma** (preferida la **cabecera** `x-tropipay-signature` = HMAC-SHA256 del cuerpo con `TROPIPAY_WEBHOOK_SECRET`; **fallback** `signatureV3`/`signature` del payload = `sha256(bankOrderCode + apiKey + sha1(apiSecret) + originalCurrencyAmount)`), ambas con `timingSafeEqual` y **fail-closed** 503/400/401, cuerpo ≤64 KB + **vocabulario real de eventos** (`transaction_completed` activa, `transaction_failed` no, `approved` NO) + **reclamo atómico** (`claimPaymentCompletion`) ⇒ dos entregas simultáneas activan **una sola vez**; importes en **EUR a céntimos** derivados de la tasa (`precio EUR = round2(precio USD × TROPIPAY_EUR_RATE)`, def. 0,92 ⇒ "7,35 €") comparados **exactamente** contra el pago local; dedup por `reference` (= id del `Payment`). `verify-tropipay` existe pero es **sólo lectura**; para el caso de webhook perdido está la **reconciliación manual** `POST /api/admin/payments/reconcile-tropipay` (sólo ADMIN, exige `confirmed:true`, idempotente, con `AuditLog`). **APAGADA**: faltan las credenciales (no están en disco) ⇒ sin variables `TROPIPAY_*` en Render y `NEXT_PUBLIC_TROPIPAY_ENABLED=false`. Health: `checks.tropipay` (ok/disabled + entorno desarrollo/producción + checkout activo) **sin exponer valores**.
- **Health**: `/api/health` informa el estado de configuración de PayPal y QvaPay (sandbox/live y variables ausentes) **sin exponer ningún valor de credencial**.

## Estado real de los canales de pago (verificado 2026-12-22, base `8d839ff`)
| Canal | Moneda | Estado en `main` | Nota |
|-------|--------|------------------|------|
| Transfermóvil | CUP | **Operativo** | único canal con dinero real verificado: `/pricing/transfermovil` (registro manual del ID) → `/admin/transfers` (Validar → Activar / Rechazar) |
| QvaPay | USD | **Checkout ACTIVO en producción** (según `ESTADO.md` 2026-12-21) | ⚠️ **Sin smoke test con dinero real** — pasar de "activo" a "verificado" exige una compra pequeña autorizada por el dueño |
| PayPal | USD | Apagado y en **sandbox** | `PAYPAL_API_URL=https://api-m.sandbox.paypal.com` en `render.yaml`. PayPal no admite cuentas de residentes en Cuba |
| TropiPay | EUR | **Mergeado en `main`** (PR #24) | Aún **sin credenciales, sin desplegar y apagado** (`NEXT_PUBLIC_TROPIPAY_ENABLED` es flag de build; webhook firmado + `reconcile-tropipay`; ver `DOC-payments.md` §TropiPay) |

- **Basta una de las dos flags de PayPal** (`PAYPAL_CHECKOUT_ENABLED` o `NEXT_PUBLIC_PAYPAL_CHECKOUT_ENABLED`)
  para habilitar la API y el botón: `isPaypalCheckoutEnabled()` las evalúa con `||`.
  La documentación anterior decía que había que poner **las dos** — incorrecto.
- Estados de `TransferPayment`: `pending` → `validated` → `activated`, más `cancelled`
  (botón **Rechazar** → `POST /api/payments/cancel-transfer`).
- La activación de un plan exige **verificación directa** del proveedor (importe con
  `AMOUNT_EPSILON = 0.005` + moneda) y **reclamo atómico** en BD: dos entregas simultáneas
  no activan dos veces.

## Motor de producción visual (M3.5.31) — Growth Engine
- Fuente de verdad: `src/lib/visual/` (`production.ts`, `templates.ts`, `renderer.ts`, `brand.ts`,
  `roles.ts`, `integrity.ts`, `preview.ts`, `pdf.ts`, `theme.ts`, `types.ts`).
- Interfaz pública: `produceCarouselVisuals(draft, options)` → slides PNG 1080×1350 (4:5),
  `preview.png`, `carousel.pdf` y `production-report.json`, en `data/visual-artifacts/<productionId>/`
  (nunca sobrescribe: es un *artifact-store*).
- CLI: `npm run produce:visuals -- --draft=data/editorial-inputs/mi-carrusel.json`.
  Sin proveedores externos: Chromium local (Playwright) + `pdf-lib`.
- **Límites de integridad editorial**: no reescribe slides ni *claims* (inserta `slide.text` y
  `slide.title` verbatim, solo escape HTML), no ejecuta ni debilita validadores, y el estado editorial
  (`NEEDS_REVIEW`, etc.) entra **como dato** y se muestra en cada pieza.
  La calidad visual **nunca** implica validación científica.
- Tests: `src/lib/__tests__/visual-*.test.ts` (brand, env, integrity, production, quality).

## Growth Engine — qué está implementado (2026-12-20)
`docs/AUDIT-ai-growth-engine.md` es la **auditoría original** (propuesta, "NO implementado aún").
A día de hoy, buena parte de lo que proponía ya existe en el código:

| Módulo | Estado | Dónde |
|-----------|--------|---------|
| Cola durable + worker en proceso | **Hecho** | `src/lib/queue.ts`, `src/lib/analysis-jobs.ts`, `docs/QUEUE-WORKER.md` |
| Contrato asíncrono de análisis | **Hecho** | `docs/API-ANALYZE.md` |
| ServiceKey (autenticación de máquina) | **Hecho** (sin panel ni claves emitidas) | `src/lib/service-key.ts`, `docs/SERVICE-KEY.md` |
| Trend Intelligence (scoring, evidencia) | **Hecho** | `src/lib/trends/`, `docs/SCORING.md` |
| Recolector de tendencias (cron) | **Hecho** | `src/lib/trends/collector.ts`, `docs/CRON-TRENDS.md` |
| Pipeline editorial (brief, generación, evidencia) | **Hecho** | `src/lib/editorial/`, `docs/EDITORIAL_*.md`, `docs/EVIDENCE_FIRST.md` |
| Motor de producción visual | **Hecho** | `src/lib/visual/` |
| Guardián de IA / gestión de claves desde el panel | **No hecho** | — |

## Pruebas (medición 2026-12-20 en `origin/main` = `1da0237`; ver `ESTADO.md` para la medición más reciente)
- Medición en `1da0237`: `npm test` (unitarios): **1462 pasan, 1 falla, 18 saltados** (1481 en 106 ficheros).
  El único fallo es `src/lib/__tests__/guide-content.test.ts` por **timeout (5000 ms)**: en aislamiento
  pasa (7 tests, ~1,8 s) → es throttling de la máquina con la suite completa (la coleta tardó 826 s),
  no un fallo de lógica.
- Medición en `feat/tropipay-tarjeta` (= PR #24, luego mergeado): **1593 tests ✓ / 1 skipped**
  (116 ficheros, 2026-12-21 — ver `ESTADO.md`).
- Integración real: `npx vitest run --config vitest.integration.config.ts --fileParallelism=false`
  con `DATABASE_URL` a una base **aislada** (el harness aborta si no coincide; **nunca** 5432).
- `npm run type-check` (tsc) y `npm run lint` (ESLint) siguen siendo los gates obligatorios.

## Próximas tareas pendientes (estado 2026-12-22)
- **Smoke test QvaPay con dinero real** (compra pequeña) — requiere autorización explícita del dueño
- **Credenciales TropiPay** (`TROPIPAY_CLIENT_ID/SECRET/WEBHOOK_SECRET` en Render) + `TROPIPAY_SERVER` de
  producción + `NEXT_PUBLIC_TROPIPAY_ENABLED=true` + redeploy — hasta entonces TropiPay queda **apagado**
  (el código YA está en `main`, PR #24)
- PayPal **live** en Render (hoy `sandbox`) — decidir si se abandona el canal
- Verificar análisis real end-to-end en producción tras el próximo deploy (la producción corre `1da0237`,
  sin TropiPay ni los fixes SEO/legales posteriores)
- Revisar los PDFs de guías regenerados antes de venderlos (`.opencode/reports/textos-guias-revision-editorial.md`)
- Configurar `TELEGRAM_TOKEN` / `TELEGRAM_WEBHOOK_SECRET` en Render si se desean alertas climáticas, UV y onboarding
- El email sigue siendo un stub: si se reactiva, poner `EMAIL_VERIFICATION_SHOW_CODE=false` y el reset de
  contraseña debe devolver el enlace **por email** (hoy se muestra en pantalla)

## Actualización de documentación (2026-12-22, rama `docs/actualizar-documentacion`)
- **Rebase sobre `origin/main` = `8d839ff`** (incluye TropiPay #24, SEO #25/#27, legales #29 y
  `docs/RUNBOOKS.md` #30). Conflictos resueltos en `README.md` y `DOC-payments.md` manteniendo la
  versión más completa y corrigiendo las afirmaciones desfasadas (TropiPay "no mergeado", flags
  de PayPal "AMBAS", QvaPay apagado).
- **Jerarquía de verdad de la producción**: `ESTADO.md` (raíz, actualizado a mano) **manda** sobre este
  fichero y sobre el resto de la documentación; `docs/RUNBOOKS.md` describe la escalación 0/1/2. No
  duplicar su contenido: enlazarlo.
- **Novedades de main documentadas**: webhook de TropiPay con dos formas de firma y reconciliación admin
  (`POST /api/admin/payments/reconcile-tropipay`), Turnstile en registro (`src/lib/turnstile.ts`,
  opcional y fail-closed), verificación de email por código de 6 dígitos en Redis
  (`src/lib/email-verification.ts`), cap de gasto IA (`src/lib/ai-usage.ts`), legales sin promesas de
  email ni de renovación automática (PR #29), canonical/SEO (#25/#27).
- **docs/ADMIN-PANEL.md**: 29 → **31 rutas** (añadida `payments/reconcile-tropipay`); 15 páginas
  verificadas contra `src/app/admin/`.
- **docs/VALIDATOR-ROLE.md**: los 9 comandos del rol verificados contra el router del webhook
  (`/validator`, `/validatorhelp`, `/validar`, `/pendientes`, `/buscar`, `/historial`, `/consultar`, …).
  **No existe comando `/rechazar` en el bot** (el rechazo es web, `/admin/transfers` → `cancel-transfer`).
- **CRON-SETUP.md**: los 16 endpoints verificados contra `src/app/api/cron/` (coincidencia exacta).
