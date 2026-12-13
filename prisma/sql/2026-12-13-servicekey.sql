-- =============================================================================
-- M3.5.23 · ServiceKey — migración ADITIVA
-- =============================================================================
-- Contexto: el modelo `ServiceKey` existe en `prisma/schema.prisma` (línea ~160)
-- pero la tabla NO existe en la base de datos de producción (Supabase).
-- Verificado contra producción: 103 tablas, ninguna "ServiceKey".
--
-- Esta migración es ADITIVA: crea una tabla nueva con su PK, sus índices y su
-- FK. NO modifica ninguna tabla existente y NO toca datos.
--
-- Es idempotente (IF NOT EXISTS + guarda de FK) ⇒ se puede ejecutar dos veces.
--
-- Aplicar (desde la raíz del repo, con DATABASE_URL apuntando a producción):
--   npx prisma db execute --file=prisma/sql/2026-12-13-servicekey.sql
--
-- Verificar:
--   SELECT table_name FROM information_schema.tables
--    WHERE table_schema='public' AND table_name='ServiceKey';
--
-- Revertir:
--   DROP TABLE IF EXISTS "ServiceKey";   -- (CASCADE si hubiera FKs dependents)
-- =============================================================================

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
