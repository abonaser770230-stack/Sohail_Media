-- Synthetic legacy records/tables only. This database is disposable and contains no production data.
CREATE TABLE public.permissions (id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE public.inventory (id BIGSERIAL PRIMARY KEY, product_id INTEGER, quantity INTEGER NOT NULL DEFAULT 0);
CREATE TABLE public.inventory_movements (id BIGSERIAL PRIMARY KEY, product_id INTEGER, quantity INTEGER NOT NULL DEFAULT 0);

-- Recreate legacy role/permission shapes so migration 004 must clean real rows and constraints.
ALTER TABLE public.merchant_accounts DROP CONSTRAINT IF EXISTS merchant_accounts_role_check;
ALTER TABLE public.merchant_accounts ADD COLUMN IF NOT EXISTS permissions_json JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.store_admins DROP CONSTRAINT IF EXISTS store_admins_role_check;
ALTER TABLE public.store_admins DROP CONSTRAINT IF EXISTS store_admins_role_owner_check;
ALTER TABLE public.products ADD COLUMN stock INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.products ADD COLUMN stock_qty INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.products ADD COLUMN low_stock_threshold INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.product_variants ADD COLUMN stock_qty INTEGER NOT NULL DEFAULT 0;

INSERT INTO public.users (uid, role) VALUES ('migration-test-staff', 'staff');
INSERT INTO public.stores (store_code, slug, name) VALUES ('TEST-001', 'migration-test-store', 'Migration Test Store');
INSERT INTO public.merchant_accounts (store_id, role, username, permissions_json)
SELECT id, 'staff', 'migration-test-staff-account', '{"legacy":true}'::jsonb
FROM public.stores WHERE slug = 'migration-test-store';
INSERT INTO public.store_admins (store_id, email, role)
SELECT id, 'migration-test-staff@example.invalid', 'staff'
FROM public.stores WHERE slug = 'migration-test-store';
INSERT INTO public.notifications (store_id, title, body)
SELECT id, 'تنبيه مخزون تجريبي', 'قرب يخلص مخزون الاختبار'
FROM public.stores WHERE slug = 'migration-test-store';
INSERT INTO public.permissions (name) VALUES ('migration-test-permission');
INSERT INTO public.inventory (product_id, quantity) VALUES (NULL, 7);
INSERT INTO public.inventory_movements (product_id, quantity) VALUES (NULL, -1);
