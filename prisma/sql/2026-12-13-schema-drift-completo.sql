-- =============================================================================
-- M3.5.23 · Esquema completo (ADITIVO e idempotente) — NO-OP en producción
-- =============================================================================
-- QUÉ ES ESTE ARCHIVO
-- Aplicación idempotente del esquema completo que usa el código: las 7
-- columnas que `src/lib/queue.ts` escribe en `AnalysisJob`, los `jobId` de
-- `SkinAnalysis` y `UsageTracking`, y la tabla `ServiceKey`. Todo con
-- `IF NOT EXISTS` ⇒ ejecutarlo dos veces no cambia nada.
--
-- ESTADO REAL DE PRODUCCIÓN (verificado el 2026-12-13, NO hay drift)
--   · `npx prisma migrate diff --from-config-datasource --to-schema
--      prisma/schema.prisma --script` ⇒ salida VACÍA ("already in sync").
--   · 63 tablas en `public` = 63 modelos en `prisma/schema.prisma`.
--   · `AnalysisJob` YA tiene las 7 columnas (aiStartedAt, analysisId,
--     clientId, idempotencyKey, leaseUntil, photosHash, quotaRefundedAt).
--   · `ServiceKey` YA existe (12 columnas) y `SkinAnalysis.jobId` /
--     `UsageTracking.jobId` también.
--
--   ⇒ EN PRODUCCIÓN ESTE ARCHIVO ES UN NO-OP. No hace falta aplicarlo.
--     Se conserva como red de seguridad idempotente para staging/local y
--     como documentación ejecutable de las columnas que el código exige.
--
--   (Corrección: una versión anterior de este cabecera afirmaba que PROD
--    estaba 10 columnas por detrás y que la cola de análisis estaba rota.
--    Eso salió de un `migrate diff` ejecutado contra una base que NO era
--    la de producción. Verificado contra PROD el 2026-12-13: no hay drift.)
--
-- POR QUÉ `AnalysisJob` tiene 0 filas en producción (no es drift)
--   La cola durable entró en `main` el 2026-11-25 y desde el 2026-11-22 no
--   se ha pedido ningún análisis (9 usuarios, 0 sesiones activas). No hay
--   error de esquema: simplemente no ha entrado trabajo.
--
-- SI ALGÚN DÍA HUBIERA QUE APLICARLO (entorno nuevo o drift real):
--   npx prisma db execute --file=prisma/sql/2026-12-13-schema-drift-completo.sql
--
-- Verificar después:
--   npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
--   # debe imprimir "The database is already in sync with the Prisma schema."
--
-- Es ADITIVO: solo ADD COLUMN (nullable, sin default ⇒ no reescribe tablas ni
-- bloquea escrituras), CREATE INDEX y CREATE TABLE. No modifica ni borra datos.
--
-- Este archivo INCLUYE la tabla "ServiceKey" ⇒ es equivalente a aplicar
-- además `2026-12-13-servicekey.sql` (no lo apliques dos veces: es idempotente).
-- =============================================================================

-- ── AnalysisJob ─────────────────────────────────────────────────────────────
ALTER TABLE "AnalysisJob" ADD COLUMN IF NOT EXISTS "aiStartedAt" TIMESTAMP(3);
ALTER TABLE "AnalysisJob" ADD COLUMN IF NOT EXISTS "analysisId" TEXT;
ALTER TABLE "AnalysisJob" ADD COLUMN IF NOT EXISTS "clientId" TEXT;
ALTER TABLE "AnalysisJob" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;
ALTER TABLE "AnalysisJob" ADD COLUMN IF NOT EXISTS "leaseUntil" TIMESTAMP(3);
ALTER TABLE "AnalysisJob" ADD COLUMN IF NOT EXISTS "photosHash" TEXT;
ALTER TABLE "AnalysisJob" ADD COLUMN IF NOT EXISTS "quotaRefundedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "AnalysisJob_status_leaseUntil_idx" ON "AnalysisJob"("status", "leaseUntil");
CREATE INDEX IF NOT EXISTS "AnalysisJob_userId_photosHash_idx" ON "AnalysisJob"("userId", "photosHash");
CREATE UNIQUE INDEX IF NOT EXISTS "AnalysisJob_userId_idempotencyKey_key" ON "AnalysisJob"("userId", "idempotencyKey");

-- ── SkinAnalysis ────────────────────────────────────────────────────────────
ALTER TABLE "SkinAnalysis" ADD COLUMN IF NOT EXISTS "jobId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "SkinAnalysis_jobId_key" ON "SkinAnalysis"("jobId");

-- ── UsageTracking ───────────────────────────────────────────────────────────
ALTER TABLE "UsageTracking" ADD COLUMN IF NOT EXISTS "jobId" TEXT;
CREATE INDEX IF NOT EXISTS "UsageTracking_jobId_idx" ON "UsageTracking"("jobId");

-- ── ServiceKey (tabla nueva) ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "ServiceKey" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keyPrefix" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "scopes" TEXT NOT NULL DEFAULT 'analyze:read,analyze:write',
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),

    CONSTRAINT "ServiceKey_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ServiceKey_keyPrefix_key" ON "ServiceKey"("keyPrefix");
CREATE INDEX IF NOT EXISTS "ServiceKey_userId_idx" ON "ServiceKey"("userId");
CREATE INDEX IF NOT EXISTS "ServiceKey_revokedAt_idx" ON "ServiceKey"("revokedAt");
CREATE INDEX IF NOT EXISTS "ServiceKey_createdAt_idx" ON "ServiceKey"("createdAt");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'ServiceKey_userId_fkey'
    ) THEN
        ALTER TABLE "ServiceKey"
            ADD CONSTRAINT "ServiceKey_userId_fkey"
            FOREIGN KEY ("userId") REFERENCES "User"(id)
            ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END
$$;
