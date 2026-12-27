-- ============================================================================
-- إصلاح صلاحيات RLS وقيود otp_challenges في Supabase بدون إنشاء أو حذف أي جدول أو بيانات
-- شغّل هذا السكربت في SQL Editor داخل مشروع Supabase
-- ============================================================================

BEGIN;

REVOKE ALL ON SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
GRANT USAGE ON SCHEMA public TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- منع anon و authenticated من الوصول المباشر؛ عمليات الخادم تستخدم service_role فقط.
DO $$
DECLARE
  rec RECORD;
  pol_name TEXT;
BEGIN
  FOR rec IN
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'
  LOOP
    pol_name := 'sandbox_deny_' || rec.tablename;
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', rec.tablename);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', rec.tablename);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', rec.tablename);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'sandbox_open_' || rec.tablename, rec.tablename);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol_name, rec.tablename);
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false)', pol_name, rec.tablename);
  END LOOP;
END $$;

-- تحديث قيد otp_challenges_code_check ليقبل كود 6 أرقام (مع الإبقاء على الأكواد القديمة من 4 أرقام بدون مسح)
DO $$
BEGIN
  IF to_regclass('public.otp_challenges') IS NOT NULL THEN
    ALTER TABLE public.otp_challenges DROP CONSTRAINT IF EXISTS otp_challenges_code_check;
    ALTER TABLE public.otp_challenges
      ADD CONSTRAINT otp_challenges_code_check CHECK (code ~ '^([0-9]{4}|[0-9]{6})$');
  END IF;
END $$;

COMMIT;
