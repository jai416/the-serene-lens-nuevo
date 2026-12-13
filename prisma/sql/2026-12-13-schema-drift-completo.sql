-- =============================================================================
-- M3.5.23 · Drift de esquema completo (ADITIVO) — bloquea la cola de análisis
-- =============================================================================
-- Generado con:
--   npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
-- (compara la BD real de producción contra `prisma/schema.prisma`)
--
-- HALLAZGO: la BD de producción está 10 COLUMNAS por detrás del schema que el
-- código usa. No falta solo `ServiceKey`:
--
--   "AnalysisJob"  + aiStartedAt, analysisId, clientId, idempotencyKey,
--                     leaseUntil, photosHash, quotaRefundedAt
--   "SkinAnalysis" + jobId
--   "UsageTracking"+ jobId
--   "ServiceKey"   (tabla completa)
--
-- IMPACTO: `src/lib/queue.ts` escribe SIEMPRE `photosHash`, `idempotencyKey`
-- y `clientId` al crear un job, y `checkAndDeductUsage()` escribe `jobId` en
-- UsageTracking. Como esas columnas no existen, todo INSERT de la cola falla
-- con 42703 ("column does not exist"). En producción `AnalysisJob` tiene 0
-- filas y el último análisis guardado es del 2026-11-23.
--
-- Esta migración es ADITIVA: solo ADD COLUMN (nullable, sin default ⇒ no
-- reescribe tablas ni bloquea escrituras), CREATE INDEX y CREATE TABLE.
-- No modifica ni borra datos.
--
-- Aplicar (desde la raíz del repo, con DATABASE_URL apuntando a producción):
--   npx prisma db execute --file=prisma/sql/2026-12-13-schema-drift-completo.sql
--
-- Verificar:
--   npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script
--   # debe imprimir "The database is already in sync with the Prisma schema."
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
