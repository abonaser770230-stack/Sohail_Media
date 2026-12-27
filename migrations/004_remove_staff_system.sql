-- DESTRUCTIVE, MANUAL MIGRATION: remove legacy store employee accounts and permission storage.
-- Take and verify a full database backup before running. Do not run automatically at application startup.
BEGIN;
DO $$
BEGIN
  IF to_regclass('public.system_settings') IS NOT NULL THEN
    DELETE FROM public.system_settings WHERE key LIKE 'staff_perms:%';
  END IF;
  IF to_regclass('public.users') IS NOT NULL THEN
    DELETE FROM public.users WHERE LOWER(COALESCE(role, '')) = 'staff';
  END IF;
  IF to_regclass('public.store_admins') IS NOT NULL THEN
    DELETE FROM public.store_admins WHERE LOWER(COALESCE(role, '')) = 'staff';
    ALTER TABLE public.store_admins DROP CONSTRAINT IF EXISTS store_admins_role_owner_check;
    ALTER TABLE public.store_admins ADD CONSTRAINT store_admins_role_owner_check CHECK (role = 'owner');
  END IF;
  IF to_regclass('public.merchant_accounts') IS NOT NULL THEN
    DELETE FROM public.merchant_accounts WHERE LOWER(COALESCE(role, '')) = 'staff';
    ALTER TABLE public.merchant_accounts DROP COLUMN IF EXISTS permissions_json;
    ALTER TABLE public.merchant_accounts DROP CONSTRAINT IF EXISTS merchant_accounts_role_check;
    ALTER TABLE public.merchant_accounts ADD CONSTRAINT merchant_accounts_role_check CHECK (role IN ('super_admin', 'owner'));
  END IF;
END $$;
DROP TABLE IF EXISTS public.permissions;
COMMIT;
