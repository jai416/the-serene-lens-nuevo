-- =============================================================================
-- M3.5.23 · ServiceKey — migración ADITIVA e idempotente (NO-OP en producción)
-- =============================================================================
-- QUÉ ES ESTE ARCHIVO
-- Creación idempotente de la tabla `ServiceKey` (modelo en
-- `prisma/schema.prisma`), con su PK, sus 4 índices y su FK a `User`.
--
-- ESTADO REAL DE PRODUCCIÓN (verificado el 2026-12-13, NO hay drift)
--   · `ServiceKey` YA EXISTE en la BD de producción (12 columnas).
--   · `npx prisma migrate diff --from-config-datasource --to-schema
--      prisma/schema.prisma --script` ⇒ salida VACÍA ("already in sync").
--   · 63 tablas en `public` = 63 modelos en `prisma/schema.prisma`.
--
--   ⇒ EN PRODUCCIÓN ESTE ARCHIVO ES UN NO-OP. No hace falta aplicarlo.
--     Se conserva como red de seguridad idempotente para staging/local y
--     como documentación ejecutable del esquema de `ServiceKey`.
--
--   (Corrección: una versión anterior de esta cabecera afirmaba que la tabla
--    no existía en producción — se afirmó sobre 103 tablas, que era el
--    conteo de otra base de datos, no el de producción.)
--
-- Si algún día hubiera que aplicarlo (entorno nuevo):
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
