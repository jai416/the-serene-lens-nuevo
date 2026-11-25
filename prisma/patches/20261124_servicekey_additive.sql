-- M3.5.21-G1 — parche ADITIVO ServiceKey (NO aplicado en producción; solo staging autorizado).
-- Generado con: prisma migrate diff --from-schema <schema previo> --to-schema prisma/schema.prisma (Prisma7).
-- Clasificación:1 CREATE TABLE (nueva) +4 CREATE INDEX (1 UNIQUE) +1 ADD CONSTRAINT FK.
-- SIN operaciones destructivas:0 DROP,0 ALTER COLUMN,0 TRUNCATE,0 DELETE,0 UPDATE,0 backfill.
-- La FK apunta a "User"(id) con ON DELETE CASCADE; no se altera ninguna tabla preexistente.

-- CreateTable
CREATE TABLE "ServiceKey" (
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

-- CreateIndex
CREATE UNIQUE INDEX "ServiceKey_keyPrefix_key" ON "ServiceKey"("keyPrefix");

-- CreateIndex
CREATE INDEX "ServiceKey_userId_idx" ON "ServiceKey"("userId");

-- CreateIndex
CREATE INDEX "ServiceKey_revokedAt_idx" ON "ServiceKey"("revokedAt");

-- CreateIndex
CREATE INDEX "ServiceKey_createdAt_idx" ON "ServiceKey"("createdAt");

-- AddForeignKey
ALTER TABLE "ServiceKey" ADD CONSTRAINT "ServiceKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
