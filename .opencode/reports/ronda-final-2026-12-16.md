# Ronda final — 2026-12-16

Consolidado de la ronda: auditoría de pagos, guías, merges con deploy verificado, cobros, crecimiento, diseño, UX y barrido amplio.

## 1. Estado de producción

`main` = **`b42e1c1`** (merge del PR #20) · **0 PRs abiertos** tras el merge de #20.

| Merge | Qué lleva | Commit | Deploy | Health |
|---|---|---|---|---|
| #14 | Seguridad (S1–S4) | `7d29fc3` | `dep-dcfnuqflk1mc73b0ast0` | ok |
| #15 | Guías: 50 PDFs rotos → reales | `53db896` | `dep-dcfnusb8onfs73c9npog` | ok |
| #16 | GDPR + PostHog + clusters SEO | `38b96bb` | `dep-dcg4en3ncjis73eso7dg` | ok |
| #17 | Diseño (hero, CSS, dashboard, contraste) | `a28c2af` | `dep-dcg5a53tqb8s73bokq70` | ok |
| #18 | Onboarding (cuotas, cámara, invitado) | `4f5a099` | `dep-dcg5re49v7es73fp88kg` | ok |
| #19 | Guías con contenido propio | `d32f027` | `dep-dcg607ijnfac73a8j7jg` | ok |
| #20 | UX + barrido amplio | `b42e1c1` | `dep-dch2eabl550s73a0o520` | ok |

Health tras el último: `status ok`, `uptime 497`, `build b42e1c1`, los 10 checks en ok (database, users, groq, paypal, qvapay, cache, rateLimit, featureFlags, queue, memory).

## 2. Lo que quedó implementado

### Cobro en CUP (Transfermóvil) — lo que desbloquea vender HOY
El flujo **ya existía** completo (modelo `TransferPayment`, `create-transfer` → `validate-transfer` → `activate-transfer`, panel `/admin/transfers`). Lo que faltaba era que el cliente **enviara su ID de transferencia**:
- `GET /pricing/transfermovil` — página pública con titular/cuenta, pasos y formulario (email, plan, ID, importe CUP opcional).
- `POST /api/payments/transfermovil/manual` — exige sesión + CSRF + rate limit; enlaza el pago `pending` existente o lo crea; rechaza pagos ajenos y pagos ya procesados; devuelve la referencia.
- 11 tests nuevos del endpoint + el guardián de auth sigue verde.
- Paso a paso para el primer cliente: `.opencode/reports/cobro-manual-cup.md`.

### Go-live de QvaPay (cuando mamá pase el KYC)
- `scripts/verificar-qvapay-golive.ts` — verificación **solo lectura**: health, credenciales (sólo longitudes) y **sondeo del KYC** (uuid inexistente: `403 KYC_REQUIRED` = pendiente · `401` = credenciales malas · `404` = KYC aprobado). Con `--crear-factura` crea **una** factura de 1 USD, sólo si el KYC está aprobado.
- `.opencode/reports/qvapay-golive.md` — webhook correcto, comandos exactos (env-var + deploy con `clearCache`), comprobaciones y orden de go-live en 7 pasos.

### Conversión y calidad (verificadas en PROD)
- `analysis_completed` presente en el bundle de producción (invitado y registrado).
- Checkbox GDPR biométrico presente en el chunk de producción (se renderiza tras la hidratación: `isRegister` viene de `useSearchParams`).
- Hero nuevo con `rel="preload"`, srcset 384w→3840w e `imageSizes` correctos.
- Rutas públicas `/`, `/pricing`, `/blog`, `/products`, `/guides`, `/analysis` = 200; `/admin/transfers` = 307 para invitados (correcto); sitemap con 6 hubs.
- Badge "AHORRA" honesto (Pro+ Anual anunciaba un 16 % falso), `noindex` en los resultados, modal de cámara con `role="dialog"`/foco/Escape, `asChild` en Button (41 enlaces anidados corregidos), `ui/dialog.tsx` con Radix, `EvolutionChart` real en el dashboard, búsqueda del blog en servidor, JSON-LD escapado (XSS), Zod en español, serif real, error de OAuth visible, invitados con acceso a `/pricing`, `/blog` y `/guides`.
- 6 guardianes de regresión en CI (auth de API, independencia del build respecto a la BD, integridad de PDFs, JSON-LD/validaciones, sitemap, accesibilidad).

### Seguridad (PR #14)
S1 rutas API con sesión/permisos (guardián en CI) · S2 cero `*RawUnsafe` (`set_config` con bind) · S3 script RLS de 63 tablas **no aplicado** (el rol de la app tiene `rolbypassrls=TRUE` ⇒ no la rompe) · S4 índice único de eventos de webhook + `duplicate:true` ante reenvío (**aplicado en PROD**).

## 3. Lo que depende de ti

1. **KYC de QvaPay (cuenta de mamá)** ⇒ hasta entonces no se cobra por esa vía. El plan B (cobro manual en CUP) ya está listo para usar hoy.
2. **Revisar los PDFs regenerados** antes de venderlos: `.opencode/reports/textos-guias-revision-editorial.md` (3 regenerados + 3 originales como referencia de calidad). El contenido editorial original se perdió.
3. **Permiso para tocar el panel `/admin/transfers`**: propuse 3 mejoras concretas (botón **Rechazar** — la API `cancel-transfer` ya existe pero sin UI · importe mostrado en **CUP** en vez de USD · **filtro por estado**). No lo he tocado hasta que lo autorices.
4. **PayPal LIVE** en Render (hoy `sandbox` ⇒ no se cobra de verdad).
5. **Salir a buscar los primeros clientes** (9 usuarios, 0 sesiones activas): el embudo técnico ya está.

## 4. Los 3 siguientes pasos recomendados

1. **Cobra en CUP con el primer cliente, hoy**: cliente se registra → `/pricing` elige plan y copia la referencia → transfiere con ese concepto → registra su ID en `/pricing/transfermovil` → en `/admin/transfers` pulsas **Validar** y **Activar** (5 minutos, sin depender de QvaPay ni PayPal).
2. **Cierra el KYC de mamá y enciende QvaPay con el checklist**: `npx tsx scripts/verificar-qvapay-golive.ts` (dice si el KYC está) → registrar el webhook `https://the-serene-lens-nuevo.onrender.com/api/payments/webhook-qvapay` → poner `NEXT_PUBLIC_QVAPAY_CHECKOUT_ENABLED=true` → **forzar deploy** (`clearCache`, porque Render no reinicia con env vars) → comprobar el botón y el health → factura de prueba de 1 USD.
3. **Revisa y publica las 5 guías del informe editorial** y, en paralelo, dime si autorizas las 3 mejoras del panel de transferencias (rechazar / CUP / filtro).

## 5. Nota operativa

- Los deploys se esperan con `/home/jai/espera-deploy.sh <deployId>` (durable; `/tmp` se borra en cada reinicio).
- `.opencode/reports/` ahora **se versiona** (antes todo `.opencode/` estaba ignorado); el resto del estado local de `.opencode/` sigue ignorado.
- PR bodies: `gh pr edit` falla ("no git remotes found") ⇒ usar `gh api -X PATCH repos/jai416/the-serene-lens-nuevo/pulls/N -F body=@fichero`.
- `npx tsc` puede salir 0 con el shim ⇒ usar `./node_modules/.bin/tsc`.
