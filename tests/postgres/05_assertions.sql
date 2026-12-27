DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.users WHERE uid = 'migration-test-staff') THEN
    RAISE EXCEPTION 'Migration assertion failed: staff test user still exists';
  END IF;
  IF EXISTS (SELECT 1 FROM public.merchant_accounts WHERE username = 'migration-test-staff-account') THEN
    RAISE EXCEPTION 'Migration assertion failed: staff merchant account still exists';
  END IF;
  IF EXISTS (SELECT 1 FROM public.store_admins WHERE email = 'migration-test-staff@example.invalid') THEN
    RAISE EXCEPTION 'Migration assertion failed: staff store-admin mapping still exists';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='merchant_accounts' AND column_name='permissions_json') THEN
    RAISE EXCEPTION 'Migration assertion failed: merchant permissions_json column still exists';
  END IF;
  IF to_regclass('public.permissions') IS NOT NULL THEN
    RAISE EXCEPTION 'Migration assertion failed: permissions table still exists';
  END IF;
  IF to_regclass('public.inventory') IS NOT NULL OR to_regclass('public.inventory_movements') IS NOT NULL THEN
    RAISE EXCEPTION 'Migration assertion failed: inventory tables still exist';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='products' AND column_name IN ('stock','stock_qty','low_stock_threshold')) THEN
    RAISE EXCEPTION 'Migration assertion failed: product stock columns still exist';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='product_variants' AND column_name='stock_qty') THEN
    RAISE EXCEPTION 'Migration assertion failed: variant stock column still exists';
  END IF;
  IF EXISTS (SELECT 1 FROM public.notifications WHERE title ILIKE '%مخزون%' OR body ILIKE '%مخزون%' OR title ILIKE '%قرب يخلص%' OR body ILIKE '%قرب يخلص%') THEN
    RAISE EXCEPTION 'Migration assertion failed: legacy inventory notification still exists';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.stores WHERE slug='migration-test-store') THEN
    RAISE EXCEPTION 'Migration assertion failed: unrelated store row was not retained';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='merchant_accounts_role_check') THEN
    RAISE EXCEPTION 'Migration assertion failed: merchant role constraint was not restored';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='store_admins_role_owner_check') THEN
    RAISE EXCEPTION 'Migration assertion failed: store-admin role constraint was not restored';
  END IF;
END $$;
SELECT 'PASS: PostgreSQL schema bootstrap + migrations 004/005 + post-migration assertions' AS result;
