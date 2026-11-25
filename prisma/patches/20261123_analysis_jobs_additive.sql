-- M3.5.21 + M3.5.21-FIX — parche ADITIVO propuesto (NO aplicado en ninguna BD).
-- Generado localmente con: prisma migrate diff --from-schema <git HEAD> --to-schema prisma/schema.prisma
-- Verificado: solo ADD COLUMN + CREATE INDEX. Sin DROP / ALTER COLUMN / RENAME.
-- Debe aplicarse en la MISMA ventana de deploy que el código (mecanismo del
-- proyecto: `prisma db push`, pendiente de autorización explícita).
-- Nota: los índices únicos aceptan múltiples NULL (jobs sin clave / flujos
-- sin job conviven sin conflicto).

-- AlterTable
ALTER TABLE "AnalysisJob" ADD COLUMN     "aiStartedAt" TIMESTAMP(3),
ADD COLUMN     "analysisId" TEXT,
ADD COLUMN     "clientId" TEXT,
ADD COLUMN     "idempotencyKey" TEXT,
ADD COLUMN     "leaseUntil" TIMESTAMP(3),
ADD COLUMN     "photosHash" TEXT,
ADD COLUMN     "quotaRefundedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "SkinAnalysis" ADD COLUMN     "jobId" TEXT;

-- AlterTable
ALTER TABLE "UsageTracking" ADD COLUMN     "jobId" TEXT;

-- CreateIndex
CREATE INDEX "AnalysisJob_status_leaseUntil_idx" ON "AnalysisJob"("status", "leaseUntil");

-- CreateIndex
CREATE INDEX "AnalysisJob_userId_photosHash_idx" ON "AnalysisJob"("userId", "photosHash");

-- CreateIndex
CREATE UNIQUE INDEX "AnalysisJob_userId_idempotencyKey_key" ON "AnalysisJob"("userId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "SkinAnalysis_jobId_key" ON "SkinAnalysis"("jobId");

-- CreateIndex
CREATE INDEX "UsageTracking_jobId_idx" ON "UsageTracking"("jobId");
