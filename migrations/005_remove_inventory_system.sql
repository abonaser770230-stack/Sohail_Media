-- DESTRUCTIVE, MANUAL MIGRATION: remove the inventory subsystem.
-- Back up the database before applying. Historical orders and order-item snapshots are retained.
BEGIN;
DROP TABLE IF EXISTS public.inventory_movements;
DROP TABLE IF EXISTS public.inventory;
ALTER TABLE IF EXISTS public.products DROP COLUMN IF EXISTS stock;
ALTER TABLE IF EXISTS public.products DROP COLUMN IF EXISTS stock_qty;
ALTER TABLE IF EXISTS public.products DROP COLUMN IF EXISTS low_stock_threshold;
ALTER TABLE IF EXISTS public.product_variants DROP COLUMN IF EXISTS stock_qty;
DO $$
BEGIN
  IF to_regclass('public.notifications') IS NOT NULL THEN
    DELETE FROM public.notifications
    WHERE COALESCE(title, '') ILIKE '%مخزون%'
       OR COALESCE(body, '') ILIKE '%مخزون%'
       OR COALESCE(title, '') ILIKE '%قرب يخلص%'
       OR COALESCE(body, '') ILIKE '%قرب يخلص%';
  END IF;
END $$;
COMMIT;
