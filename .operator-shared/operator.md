# Reglas compartidas — The Serene Lens

> Conocimiento de proyecto publicado con el repositorio (partición `.operator-shared/` de operator-memory).
> Complementa a `.opencode/anchor.md` (que manda) y a `.opencode/memory/session_1.md` (memoria de sesión).

## Estándares de código

- **TypeScript estricto**, sin `any` en código de producto (los `any` tolerados están solo en tests y mocks).
- **Las queries de Prisma se hacen con `select` explícito**; nada de `include`massive en rutas calientes.
- **Los errores de Prisma se traduzen con `handlePrismaError`** y las respuestas HTTP con `ok()` / `error()` / `serverError()` de `@/lib/api-response`.
- **Todo endpoint de cobro valida CSRF** (`validateCsrf`), salvo los que llama un tercero (webhooks).
- **Los secretos no se imprimen jamás**: en logs y health checks solo presencia, nombres y si el entorno es sandbox o live.
- **Nada de efectos clínicos**: la app *observa* la piel y educa; no diagnostica.

## Flujo de pagos (regla de oro)

1. El plan **solo** se activa con estado de PayPal `COMPLETED` **verificado por la API**, nunca con `APPROVED`.
2. `APPROVED` → `capturePayPalOrder()` → re-consultar → `COMPLETED`.
3. Antes de activar, **importe y moneda** se comparan con la orden local (tolerancia decimal de 0,01 USD; parciales y discrepantes se rechazan).
4. Idempotencia: verify y webhook comparten el mismo módulo de confirmación y un lock de intención por orden; el reclamo de la activación es atómico (una sola vez).
5. La captura de fondos **no es opcional**: sin ella no hay ingreso y no hay activación.

## Gates antes de cerrar cualquier fase

```bash
npx vitest run        # suite completa (referencia: 1223 tests)
npx tsc --noEmit      # 0 errores
npx eslint src        # 0 errores (los warnings preexistentes se documentan)
```

- Cuando se tocan workflows o rutas de API: `node scripts/verificar-workflows.mjs` (si aplica).
- Cambios de comportamiento → **test primero**; los mocks de `@/lib/paypal` y `@/lib/db` son el patrón (ver `src/app/api/payments/webhook/__tests__/webhook.test.ts`).

## Git y despliegue

- Trabajo en rama propia desde `origin/main`; PR con descripción, archivos y resultados de gates.
- **No** se hace merge, **no** se despliega y **no** se publica sin autorización explícita del usuario.
- No se modifican precios, planes, Transfermóvil, renovaciones ni términos legales sin orden expresa.

## Documentación

- Los informes de auditoría van en `docs/` con fecha: `docs/SEO-GEO-AUDIT-2026-12.md`, `docs/CAMPAIGN-PRIMEROS-CLIENTES-2026-12.md`.
- Runbook de pagos: `DOC-payments.md`. Contexto del proyecto y reglas del agente: `.opencode/anchor.md`.
- Si el código y la documentación discrepan, **manda el código**: la documentación se corrige en el mismo cambio.
