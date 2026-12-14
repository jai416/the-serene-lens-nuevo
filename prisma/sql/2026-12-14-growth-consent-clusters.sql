-- The Serene Lens · crecimiento 2026-12-14
-- Nuevos campos del PR "growth-3-pendientes" (GDPR + clusters SEO).
--
-- Contexto:
--   1) "User"."biometricConsentAt" ⇒ fecha del consentimiento explícito para el
--      tratamiento de fotos de rostro (datos biométricos, GDPR art. 9). NULL = el
--      usuario todavía no ha consentido (p. ej. cuenta creada por OAuth: se
--      sella al hacer su primer análisis).
--   2) "BlogPost"."cluster" / "BlogPost"."clusterRole" ⇒ cluster SEO (slug del
--      hub) y rol del artículo dentro del cluster (pillar | support |
--      comparison). Ambos NULL = artículo sin cluster (retrocompatible).
--
-- IMPORTANTE: son columnas ADITIVAS y NULLABLE ⇒ riesgo ~0 (no rompen filas
-- existentes). Prisma las escribe en los INSERT ⇒ el SQL DEBE aplicarse ANTES
-- de desplegar el código, o el registro de usuario y los artículos fallarán.
--
-- Aplicar en Supabase (SQL Editor) o:
--   psql "$DATABASE_URL" -f prisma/sql/2026-12-14-growth-consent-clusters.sql
--
-- Verificación posterior:
--   SELECT column_name, data_type FROM information_schema.columns
--    WHERE table_name IN ('User','BlogPost') AND column_name IN
--      ('biometricConsentAt','cluster','clusterRole');
--   SELECT indexname FROM pg_indexes WHERE tablename = 'BlogPost'
--    AND indexname = 'BlogPost_cluster_idx';

BEGIN;

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "biometricConsentAt" TIMESTAMP(3);
ALTER TABLE "BlogPost" ADD COLUMN IF NOT EXISTS "cluster" TEXT;
ALTER TABLE "BlogPost" ADD COLUMN IF NOT EXISTS "clusterRole" TEXT;

CREATE INDEX IF NOT EXISTS "BlogPost_cluster_idx" ON "BlogPost"("cluster");

COMMIT;
