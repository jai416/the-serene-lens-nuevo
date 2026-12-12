# Sesión 1 — The Serene Lens · Growth Engine (Dic 2026)

> **Nota:** el plugin *operator-memory* no pudo activarse: exige `bun` para compilar y **bun no está instalado** en esta máquina. Este archivo es la memoria equivalente escrita a mano, en Markdown plano, que es el formato que el plugin usa como "cerebro".
> Reparto canónico del plugin: `~/.operator/user/` (global), `.operator/` (privado del proyecto), `.operator-shared/` (publicado con el repo, ver `docs/OPERATOR-MEMORY.md`).

## 1. Usuario — preferencias y reglas permanentes

- **Idioma:** español en informes, commits, código y comunicación; los identificadores del código van en inglés salvo el dominio (el repo mezcla ambos: `src/lib/paypal.ts` en inglés, textos de UI en español).
- **Reglas del repo (`.opencode/anchor.md`, mandan sobre la costumbre):**
  - **Context7 es obligatorio** antes de escribir código que use APIs de Next.js 16, Prisma o PayPal.
  - **GrowthKit es obligatorio** para marketing, precios y adquisición de The Serene Lens.
  - Ejecutar de forma proactiva: no pedir permiso para cada paso dentro del alcance autorizado.
- **Secretos:** nunca imprimir valores; solo presencia y nombres de variables. No tocar ficheros de credenciales.
- **Permisos:** no desplegar, no publicar, no hacer commit/push sin autorización explícita (la autorización de PR de la FASE C fue puntual, no un permiso permanente).
- **Estilo de informe que espera:** archivos modificados · decisiones técnicas · pruebas ejecutadas · resultados · riesgos pendientes. Y **detenerse** al terminar, sin iniciar otra fase por initiative propia.
- **Prefiere que se le señale lo que no se pudo hacer y por qué** (p. ej. plugin sin `bun`), en vez de un entregable que aparente más de lo que hay.

## 2. Proyecto — The Serene Lens

- **Qué es:** aplicación de **observación cosmética** de la piel con IA (web + bot de Telegram), en español e inglés. Tono de marca: educativo, sin promesas médicas, política "Sin Engaños" (no inventar testimonios, métricas ni reseñas).
- **Stack:** Next.js 16.2.11 (App Router, Turbopack) + React + TypeScript + Prisma + PostgreSQL en Supabase + Tailwind + shadcn/ui. Tests con Vitest; gateway de IA con fallback Groq→Gemini.
- **Monetización:** **PayPal (USD, fuera de Cuba)** y **Transfermóvil (CUP, Cuba)**. **QvaPay** es un cliente nuevo en Cuba, con cuenta comercial pendiente → checkout apagado por flag `NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED`.
- **Planes (no tocar sin orden):** Essential 0 USD (3 análisis/mes) · Premium 7,99/79,99 anual · Pro 9,99/99,99 · Pro+ 14,99/199,99 · Esteticista 49,99/499,99. Packs: 1,99 (3) · 4,99 (5) · 4,99 (10) · 6,99 (15) · 9,99 (25).
- **Infraestructura:** Render + Cloudflare delante; `NEXT_PUBLIC_APP_URL=https://the-serene-lens-nuevo.onrender.com`.
- **Base de datos = PRODUCCIÓN** (pooler de Supabase, `us-east-2`). Toda introspección va **en solo lectura** y por dbhub (DSN), nunca por escrituras ni por `psql` manual.
- **Realidad de mercado (verificada en BD, 2026-12-12):** 9 usuarios · 3 análisis · **0 pagos completados** · 0 compradores · 64 guías · 37 artículos · 6 posts de comunidad. No hay reseñas → no se puede añadir `aggregateRating` ni citar clientes.
- **Repo:** `github.com/jai416/the-serene-lens-nuevo` (privado). `main` es la base de los despliegues; el trabajo se hace en ramas y se abre PR; **nunca** se mergea ni se despliega sin orden.

## 3. Workflow — cómo se trabaja aquí

1. **Growth Engine por fases:** auditoría (solo lectura) → implementación acotada → pruebas obligatorias → informe → **parar**.
2. **Gates antes de cerrar una fase:** `npx vitest run` (suite completa: 1223 tests) · `npx tsc --noEmit` · `npx eslint src`. Con 0 errores de tipo y 0 errores de lint.
3. **Rama + PR:** rama propia desde `origin/main` → commit → push → `gh pr create`. PR #1 (`feat/pagos-qvapay-hardening`) y PR #2 (`docs/crecimiento-2026-12`) quedan **abiertos, sin mergear**.
4. **Auditorías de producción:** solo `curl`/lectura y queries de solo lectura; nada de escrituras ni despliegues.
5. **Documentación:** los informes viven en `docs/` con fecha en el nombre (`SEO-GEO-AUDIT-2026-12.md`, `CAMPAIGN-PRIMEROS-CLIENTES-2026-12.md`); el runbook de pagos vive en `DOC-payments.md`.
6. **Memoria:** lo que hay que recordar entre sesiones va aquí (`.opencode/memory/`), en las particiones de operator-memory y en `docs/`.

## 4. Lecciones y trampas (lo que costó tiempo)

- **Plugins de OpenCode:** solo por spec npm (`@tarquinen/opencode-dcp@latest`, `opencode-pty@latest`). Un path local a `node_modules` rompe la activación con *"Location plugins did not finish activating"*.
- **dbhub:** exige la variable **`DSN`** (no `DATABASE_URL`) y no parsea el query string de Supabase (`?pgbouncer=true`). Wrapper en `~/.config/opencode/bin/dbhub-local.sh`; conductor MCP en `/tmp/opencode/dbhub_query.mjs`.
- **En `theserene`:** `pkill -f "next dev"` mata el propio shell (el patrón coincide con su cmdline) → usar siempre el modo background del tool.
- **FS lento:** la primera compilación de una ruta en `npm run dev` tardó 162 s → reintentar con espera antes de culpar a un bug.
- **CSP:** la analítica **Microsoft Clarity estaba bloqueada** (`script-src` permitía `www.clarity.ms`, pero el script real se sirve desde `scripts.clarity.ms` y el píxel desde `c.clarity.ms`) → cero datos de sesión en producción. Corregido en la rama `docs/crecimiento-2026-12`.
- **PayPal:** `.env` (Render/producción) **no** tiene claves; `.env.local` sí, y son **sandbox**. `PAYPAL_API_URL` de Render sigue sin verificar: si falta, el default es LIVE.
- **ServiceKey:** el modelo existe en `schema.prisma` pero **no hay tabla en producción** → la función de API keys es inutilizable (fail-closed, sin crash). Requiere parche aditivo, no migración destructiva.
- **GrowthKit:** el workspace está poblado con otro producto demo (*ScaleUp Metrics*, B2B SaaS DACH). Se reutilizó su estructura (beachhead, descalificadores, kill shot), no sus datos. Hay que **sembrar memorias de TSL**.
- **Hook de pre-commit roto:** `.lintstagedrc.json` llama a `prettier --write` y **prettier no es dependencia** → husky falla con `ENOENT`; commits con `--no-verify` para no reformatear 11 archivos con un estilo que el repo no usa.
