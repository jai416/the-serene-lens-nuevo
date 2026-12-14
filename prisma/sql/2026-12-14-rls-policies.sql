-- =============================================================================
-- THE SERENE LENS · Row Level Security (RLS) para el esquema public
-- Fecha: 2026-12-14 · Auditoría de seguridad S3
--
-- OBJETIVO
--   1) Activar RLS en TODAS las tablas del esquema public (63 tablas).
--   2) Crear políticas básicas "sólo el dueño puede leer/escribir" para las
--      tablas con datos de usuario (35 tablas con columna "userId" + 6 tablas
--      con otro propietario: User, Clinic, CommunityGroup, Client, Referral,
--      GiftPack).
--   3) Catálogos públicos (blog, productos, retos, ingredientes, badges,
--      tendencias) con lectura abierta para los roles de cliente.
--   4) El resto de tablas (caché, rate-limit, logs, tokens, claves, colas)
--      quedan en "deny by default": con RLS activa y sin política, los roles
--      anon/authenticated no obtienen nada.
--
-- ⚠️ AVISO CLAVE — LEER ANTES DE APLICAR
--   · La app se conecta con el ROL PROPIETARIO de las tablas (pooler de
--     Supabase). En producción ese rol tiene rolbypassrls = true, por lo que
--     hoy IGNORA la RLS. Consecuencia: este script NO cambia el
--     comportamiento de la app (no la rompe) y las políticas sólo protegen a
--     los roles anon/authenticated.
--   · En producción, hoy anon y authenticated NO tienen ningún GRANT sobre
--     estas 63 tablas (sólo "postgres"), así que tampoco hay exposición
--     pública que cerrar: esto es defensa en profundidad y deja el schema
--     preparado para el día en que se use el cliente de Supabase.
--   · NO actives FORCE ROW LEVEL SECURITY sin antes implementar el ajuste
--     de aplicación que se describe en la SECCIÓN 6 (hoy NO existe: la app
--     no hace set_config('app.user_id')). Con FORCE y sin ese ajuste, la app
--     dejaría de ver sus propias filas.
--   · ESTE FICHERO NO SE HA APLICADO A PRODUCCIÓN. Requiere autorización
--     explícita y una copia de seguridad previa.
--
-- CÓMO APLICAR (idempotente: se puede volver a ejecutar sin efectos extra)
--   psql "$DATABASE_URL" -f prisma/sql/2026-12-14-rls-policies.sql
--
-- VERIFICACIÓN (al final del fichero)
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- SECCIÓN 1 · RLS en todas las tablas del esquema public
-- -----------------------------------------------------------------------------

ALTER TABLE "public"."Account" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."AffiliateClick" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."AnalysisJob" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."AppConfig" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."AuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."Badge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."BlogPost" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."BotFeedback" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."BotKnowledge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."BotLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."Cache" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."Challenge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."ChatMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."Client" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."Clinic" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."Comment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."CommunityGroup" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."CommunityMember" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."CommunityPost" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."ContactMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."ConversationState" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."DailyCheckIn" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."DigitalProduct" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."DigitalProductPurchase" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."DiscountCode" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."Feedback" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."GiftPack" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."GroupAnalytics" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."IngredientKB" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."LeadMagnet" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."Notification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."Payment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."PostReaction" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."Product" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."ProductReview" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."PurchasePack" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."RateLimit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."Referral" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."ServiceKey" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."Session" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."SkinAnalysis" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."SkinDiary" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."Subscription" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."SupportTicket" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."SupportTicketResponse" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."SurveyFeedback" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."TelegramAlert" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."TelegramAuth" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."TelegramLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."TelegramReminder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."TransferPayment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."Trend" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."TrendSource" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."UsageTracking" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."UserBadge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."UserChallenge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."UserEvolution" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."UserReminder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."UserSavedProduct" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."VerificationToken" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."WeatherLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."WebhookEvent" ENABLE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- SECCIÓN 2 · Utilidad de contexto
--
-- Las políticas comparan con el id del usuario en sesión. La app debe
-- fijarlo por transacción antes de operar:
--     SELECT set_config('app.user_id', $1, true);
-- Si no está fijado, current_setting(..., true) devuelve NULL => la
-- comparación es NULL => la fila NO es visible (deny by default).
-- -----------------------------------------------------------------------------
-- (No hay funciones persistentes: se usa current_setting directamente.)

-- -----------------------------------------------------------------------------
-- SECCIÓN 3 · Tablas con columna "userId" — sólo el dueño lee y escribe
-- -----------------------------------------------------------------------------

DROP POLICY IF EXISTS "Account_owner_all" ON "public"."Account";
CREATE POLICY "Account_owner_all" ON "public"."Account"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "AffiliateClick_owner_all" ON "public"."AffiliateClick";
CREATE POLICY "AffiliateClick_owner_all" ON "public"."AffiliateClick"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "AnalysisJob_owner_all" ON "public"."AnalysisJob";
CREATE POLICY "AnalysisJob_owner_all" ON "public"."AnalysisJob"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "AuditLog_owner_all" ON "public"."AuditLog";
CREATE POLICY "AuditLog_owner_all" ON "public"."AuditLog"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "BotFeedback_owner_all" ON "public"."BotFeedback";
CREATE POLICY "BotFeedback_owner_all" ON "public"."BotFeedback"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "BotLog_owner_all" ON "public"."BotLog";
CREATE POLICY "BotLog_owner_all" ON "public"."BotLog"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "ChatMessage_owner_all" ON "public"."ChatMessage";
CREATE POLICY "ChatMessage_owner_all" ON "public"."ChatMessage"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "Comment_owner_all" ON "public"."Comment";
CREATE POLICY "Comment_owner_all" ON "public"."Comment"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "CommunityMember_owner_all" ON "public"."CommunityMember";
CREATE POLICY "CommunityMember_owner_all" ON "public"."CommunityMember"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "CommunityPost_owner_all" ON "public"."CommunityPost";
CREATE POLICY "CommunityPost_owner_all" ON "public"."CommunityPost"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "ContactMessage_owner_all" ON "public"."ContactMessage";
CREATE POLICY "ContactMessage_owner_all" ON "public"."ContactMessage"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "DailyCheckIn_owner_all" ON "public"."DailyCheckIn";
CREATE POLICY "DailyCheckIn_owner_all" ON "public"."DailyCheckIn"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "DigitalProductPurchase_owner_all" ON "public"."DigitalProductPurchase";
CREATE POLICY "DigitalProductPurchase_owner_all" ON "public"."DigitalProductPurchase"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "Notification_owner_all" ON "public"."Notification";
CREATE POLICY "Notification_owner_all" ON "public"."Notification"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "Payment_owner_all" ON "public"."Payment";
CREATE POLICY "Payment_owner_all" ON "public"."Payment"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "PostReaction_owner_all" ON "public"."PostReaction";
CREATE POLICY "PostReaction_owner_all" ON "public"."PostReaction"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "ProductReview_owner_all" ON "public"."ProductReview";
CREATE POLICY "ProductReview_owner_all" ON "public"."ProductReview"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "PurchasePack_owner_all" ON "public"."PurchasePack";
CREATE POLICY "PurchasePack_owner_all" ON "public"."PurchasePack"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "ServiceKey_owner_all" ON "public"."ServiceKey";
CREATE POLICY "ServiceKey_owner_all" ON "public"."ServiceKey"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "Session_owner_all" ON "public"."Session";
CREATE POLICY "Session_owner_all" ON "public"."Session"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "SkinAnalysis_owner_all" ON "public"."SkinAnalysis";
CREATE POLICY "SkinAnalysis_owner_all" ON "public"."SkinAnalysis"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "SkinDiary_owner_all" ON "public"."SkinDiary";
CREATE POLICY "SkinDiary_owner_all" ON "public"."SkinDiary"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "Subscription_owner_all" ON "public"."Subscription";
CREATE POLICY "Subscription_owner_all" ON "public"."Subscription"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "SupportTicket_owner_all" ON "public"."SupportTicket";
CREATE POLICY "SupportTicket_owner_all" ON "public"."SupportTicket"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "SupportTicketResponse_owner_all" ON "public"."SupportTicketResponse";
CREATE POLICY "SupportTicketResponse_owner_all" ON "public"."SupportTicketResponse"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "SurveyFeedback_owner_all" ON "public"."SurveyFeedback";
CREATE POLICY "SurveyFeedback_owner_all" ON "public"."SurveyFeedback"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "TelegramReminder_owner_all" ON "public"."TelegramReminder";
CREATE POLICY "TelegramReminder_owner_all" ON "public"."TelegramReminder"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "TransferPayment_owner_all" ON "public"."TransferPayment";
CREATE POLICY "TransferPayment_owner_all" ON "public"."TransferPayment"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "UsageTracking_owner_all" ON "public"."UsageTracking";
CREATE POLICY "UsageTracking_owner_all" ON "public"."UsageTracking"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "UserBadge_owner_all" ON "public"."UserBadge";
CREATE POLICY "UserBadge_owner_all" ON "public"."UserBadge"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "UserChallenge_owner_all" ON "public"."UserChallenge";
CREATE POLICY "UserChallenge_owner_all" ON "public"."UserChallenge"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "UserEvolution_owner_all" ON "public"."UserEvolution";
CREATE POLICY "UserEvolution_owner_all" ON "public"."UserEvolution"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "UserReminder_owner_all" ON "public"."UserReminder";
CREATE POLICY "UserReminder_owner_all" ON "public"."UserReminder"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "UserSavedProduct_owner_all" ON "public"."UserSavedProduct";
CREATE POLICY "UserSavedProduct_owner_all" ON "public"."UserSavedProduct"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "WeatherLog_owner_all" ON "public"."WeatherLog";
CREATE POLICY "WeatherLog_owner_all" ON "public"."WeatherLog"
  FOR ALL TO authenticated
  USING ("userId" = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK ("userId" = nullif(current_setting('app.user_id', true), ''));

-- -----------------------------------------------------------------------------
-- SECCIÓN 4 · Tablas de usuario con otra columna de propietario
-- -----------------------------------------------------------------------------

DROP POLICY IF EXISTS "Client_owner_all" ON "public"."Client";
CREATE POLICY "Client_owner_all" ON "public"."Client"
  FOR ALL TO authenticated
  USING (estheticianId = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK (estheticianId = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "Clinic_owner_all" ON "public"."Clinic";
CREATE POLICY "Clinic_owner_all" ON "public"."Clinic"
  FOR ALL TO authenticated
  USING (ownerId = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK (ownerId = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "CommunityGroup_owner_all" ON "public"."CommunityGroup";
CREATE POLICY "CommunityGroup_owner_all" ON "public"."CommunityGroup"
  FOR ALL TO authenticated
  USING (createdById = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK (createdById = nullif(current_setting('app.user_id', true), ''));
DROP POLICY IF EXISTS "GiftPack_owner_all" ON "public"."GiftPack";
CREATE POLICY "GiftPack_owner_all" ON "public"."GiftPack"
  FOR ALL TO authenticated
  USING ((buyerId = nullif(current_setting('app.user_id', true), '') OR redeemedById = nullif(current_setting('app.user_id', true), '')))
  WITH CHECK ((buyerId = nullif(current_setting('app.user_id', true), '') OR redeemedById = nullif(current_setting('app.user_id', true), '')));
DROP POLICY IF EXISTS "Referral_owner_all" ON "public"."Referral";
CREATE POLICY "Referral_owner_all" ON "public"."Referral"
  FOR ALL TO authenticated
  USING ((referrerId = nullif(current_setting('app.user_id', true), '') OR referredId = nullif(current_setting('app.user_id', true), '')))
  WITH CHECK ((referrerId = nullif(current_setting('app.user_id', true), '') OR referredId = nullif(current_setting('app.user_id', true), '')));
DROP POLICY IF EXISTS "User_owner_all" ON "public"."User";
CREATE POLICY "User_owner_all" ON "public"."User"
  FOR ALL TO authenticated
  USING (id = nullif(current_setting('app.user_id', true), ''))
  WITH CHECK (id = nullif(current_setting('app.user_id', true), ''));

-- -----------------------------------------------------------------------------
-- SECCIÓN 5 · Catálogos de lectura pública
--
-- Contenido que la web muestra sin sesión (blog, catálogo de productos,
-- retos, ingredientes, badges y tendencias). Sólo SELECT: escribir sigue
-- siendo cosa del servidor (rol propietario).
-- -----------------------------------------------------------------------------

DROP POLICY IF EXISTS "Badge_public_read" ON "public"."Badge";
CREATE POLICY "Badge_public_read" ON "public"."Badge"
  FOR SELECT TO anon, authenticated
  USING (true);
DROP POLICY IF EXISTS "BlogPost_public_read" ON "public"."BlogPost";
CREATE POLICY "BlogPost_public_read" ON "public"."BlogPost"
  FOR SELECT TO anon, authenticated
  USING ("published" = true);
DROP POLICY IF EXISTS "Challenge_public_read" ON "public"."Challenge";
CREATE POLICY "Challenge_public_read" ON "public"."Challenge"
  FOR SELECT TO anon, authenticated
  USING (true);
DROP POLICY IF EXISTS "IngredientKB_public_read" ON "public"."IngredientKB";
CREATE POLICY "IngredientKB_public_read" ON "public"."IngredientKB"
  FOR SELECT TO anon, authenticated
  USING (true);
DROP POLICY IF EXISTS "Product_public_read" ON "public"."Product";
CREATE POLICY "Product_public_read" ON "public"."Product"
  FOR SELECT TO anon, authenticated
  USING ("isActive" = true);
DROP POLICY IF EXISTS "Trend_public_read" ON "public"."Trend";
CREATE POLICY "Trend_public_read" ON "public"."Trend"
  FOR SELECT TO anon, authenticated
  USING (true);

-- -----------------------------------------------------------------------------
-- SECCIÓN 6 · Modo estricto (OPCIONAL — requiere cambios en la app)
--
-- Con FORCE la RLS deja de aplicarse al rol propietario. Antes de activarlo
-- hay que hacer que la app fije el contexto del usuario en CADA transacción:
--
--     await db.$transaction(async (tx) => {
--       await tx.$queryRaw`SELECT set_config('app.user_id', ${userId}, true)`
--       ...  // todas las consultas de la transacción
--     })
--
-- Sin ese set_config, la app dejaría de ver sus propias filas (deny total).
-- Por eso el bloque está comentado: NO lo ejecutes sin el ajuste de app.
-- -----------------------------------------------------------------------------
-- DO $$
-- DECLARE t text;
-- BEGIN
--   FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
--     EXECUTE format('ALTER TABLE "public"."%I" FORCE ROW LEVEL SECURITY', t);
--   END LOOP;
-- END $$;

-- -----------------------------------------------------------------------------
-- SECCIÓN 7 · Comprobación (ejecutar DESPUÉS del COMMIT)
-- -----------------------------------------------------------------------------
-- 1) Las 63 tablas con RLS activa:
--    SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
--     WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity;
-- 2) Número de políticas creadas:
--    SELECT count(*) FROM pg_policies WHERE schemaname = 'public';
-- 3) Comprobar que la app sigue viendo sus datos (NO usar el rol anon):
--    SELECT count(*) FROM "User";
--    SELECT count(*) FROM "Payment";

COMMIT;
