-- =============================================================================
-- THE SERENE LENS · Índice ÚNICO de WebhookEvent (anti-replay)
-- Fecha: 2026-12-14 · Auditoría de seguridad S4
--
-- POR QUÉ
--   La tabla "WebhookEvent" es el log de eventos de webhook (PayPal y QvaPay).
--   Hasta ahora sólo tenía un índice NO único por (provider, eventType), así
--   que dos entregas simultáneas del MISMO evento podían insertar dos filas.
--   Con este índice único, el segundo INSERT falla con P2002 y las rutas de
--   webhook responden 200 { duplicate: true } en vez de reprocesar (la
--   activación del plan ya estaba blindada por el reclamo atómico
--   claimPaymentCompletion / claimGuideCompletion).
--
-- CÓMO SE APLICA (idempotente)
--   psql "$DATABASE_URL" -f prisma/sql/2026-12-14-webhookevent-unique.sql
--
-- QUÉ HACE
--   1) Borra duplicados previos (conserva el más antiguo de cada par
--      provider+eventType) para que el índice se pueda crear.
--   2) Crea el índice único con el MISMO nombre que genera Prisma
--      ("WebhookEvent_provider_eventType_key"), para que `prisma migrate
--      dev` / `db push` no lo vuelva a crear.
--   3) NO toca filas de pagos, planes ni usuarios.
-- =============================================================================

BEGIN;

-- 1) Deduplicar (idempotente): nos quedamos con el evento más antiguo.
DELETE FROM "WebhookEvent" a
USING "WebhookEvent" b
WHERE a."provider" = b."provider"
  AND a."eventType" = b."eventType"
  AND (a."createdAt", a."id") > (b."createdAt", b."id");

-- 2) Índice único (idempotente con IF NOT EXISTS).
CREATE UNIQUE INDEX IF NOT EXISTS "WebhookEvent_provider_eventType_key"
  ON "WebhookEvent"("provider", "eventType");

COMMIT;

-- 3) Verificación: debe devolver 0 filas.
-- SELECT "provider", "eventType", count(*) FROM "WebhookEvent"
--  GROUP BY 1, 2 HAVING count(*) > 1;
