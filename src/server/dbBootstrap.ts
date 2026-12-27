import { Pool } from 'pg';
import { pool } from '../db/index.ts';

let bootstrapPromise: Promise<void> | null = null;

async function runWithMigrationPool(fn: (clientPool: Pool) => Promise<void>): Promise<void> {
  try {
    await fn(pool);
  } catch (err) {
    const adminUser = process.env['SQL_ADMIN_USER'];
    const adminPassword = process.env['SQL_ADMIN_PASSWORD'];
    if (adminUser && adminPassword && adminUser !== process.env['SQL_USER']) {
      const adminPool = new Pool({
        host: process.env['SQL_HOST'],
        user: adminUser,
        password: adminPassword,
        database: process.env['SQL_DB_NAME'],
        max: 2,
        connectionTimeoutMillis: 10000,
      });
      try {
        await fn(adminPool);
      } finally {
        await adminPool.end().catch(() => {});
      }
    } else {
      throw err;
    }
  }
}

const REQUIRED_MERCHANT_ACCOUNT_COLUMNS: Array<[string, string]> = [
  ['store_id', 'INTEGER REFERENCES stores(id) ON DELETE CASCADE'],
  ['role', "TEXT NOT NULL DEFAULT 'owner'"],
  ['name', "TEXT NOT NULL DEFAULT ''"],
  ['phone', "TEXT NOT NULL DEFAULT ''"],
  ['email', "TEXT NOT NULL DEFAULT ''"],
  ['username', "TEXT NOT NULL DEFAULT ''"],
  ['password_hash', "TEXT NOT NULL DEFAULT ''"],
  ['approval_status', "TEXT NOT NULL DEFAULT 'pending'"],
  ['must_change_password', 'BOOLEAN NOT NULL DEFAULT false'],
  ['two_factor_enabled', 'BOOLEAN NOT NULL DEFAULT true'],
  ['failed_attempts', 'INTEGER NOT NULL DEFAULT 0'],
  ['locked_until', 'TIMESTAMP'],
  ['is_active', 'BOOLEAN NOT NULL DEFAULT true'],
  ['created_at', 'TIMESTAMP NOT NULL DEFAULT NOW()'],
];

async function seedFixedSuperAdminRow(p: Pool): Promise<void> {
  await p.query(`
    INSERT INTO merchant_accounts (
      store_id, role, name, phone, email, username, password_hash,
      approval_status, must_change_password, two_factor_enabled,
      failed_attempts, locked_until, is_active
    )
    SELECT
      NULL, 'super_admin', 'Snookita Media', '967771303316',
      'abonaser770230@gmail.com', 'superadmin', '',
      'approved', false, true, 0, NULL, true
    WHERE NOT EXISTS (
      SELECT 1 FROM merchant_accounts
      WHERE role = 'super_admin' OR username = 'superadmin' OR phone IN ('967771303316', '771303316')
    );
  `);
}

let clientReqIdColReady: boolean | null = null;

export async function ensureOrdersClientRequestIdColumnSafe(): Promise<boolean> {
  if (clientReqIdColReady === true) return true;
  try {
    const check = await pool.query<{ exists: boolean }>(
      `SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'client_request_id'
      ) AS exists`,
    );
    if (!check.rows[0]?.exists) {
      await runWithMigrationPool(async (p) => {
        await p.query(`ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS client_request_id TEXT`);
      });
    }

    // Drizzle declares a unique (store_id, client_request_id) index. Create it
    // concurrently and only when existing data is already compatible; never
    // delete or rewrite duplicate historical rows to force the index through.
    await runWithMigrationPool(async (p) => {
      const client = await p.connect();
      try {
        await client.query('SELECT pg_advisory_lock(741852965)');
        const indexCheck = await client.query<{ valid: boolean }>(
          `SELECT i.indisvalid AS valid
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
           JOIN pg_index i ON i.indexrelid = c.oid
           WHERE n.nspname = 'public' AND c.relname = 'orders_store_client_req_idx'
           LIMIT 1`,
        );
        if (indexCheck.rows[0]?.valid) return;
        if (indexCheck.rows.length > 0) {
          console.warn('orders_store_client_req_idx exists but is invalid; manual review is required.');
          return;
        }
        const duplicates = await client.query(
          `SELECT store_id, client_request_id
           FROM public.orders
           WHERE client_request_id IS NOT NULL
           GROUP BY store_id, client_request_id
           HAVING COUNT(*) > 1
           LIMIT 1`,
        );
        if (duplicates.rows.length > 0) {
          console.warn('Skipping orders_store_client_req_idx: duplicate historical client_request_id values require review.');
          return;
        }
        await client.query(
          'CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS orders_store_client_req_idx ON public.orders(store_id, client_request_id)',
        );
      } finally {
        await client.query('SELECT pg_advisory_unlock(741852965)').catch(() => {});
        client.release();
      }
    });
    clientReqIdColReady = true;
    return true;
  } catch (err) {
    console.warn('client_request_id sync warning:', (err as Error)?.message || err);
    return false;
  }
}

let allColsChecked = false;

/**
 * Ensures every optional column expected across all core tables exists in public schema
 * using isolated ALTER TABLE ... ADD COLUMN IF NOT EXISTS statements.
 * Zero deletion, zero table drops, preserves every existing row and value.
 */
let allColsCheckPromise: Promise<void> | null = null;

export async function ensureAllSafeSchemaColumns(): Promise<void> {
  if (allColsChecked) return;
  if (allColsCheckPromise) return allColsCheckPromise;

  allColsCheckPromise = (async () => {
  const alterStatements: string[] = [
    // merchant_accounts (platform developer and store owner accounts)
    `ALTER TABLE public.merchant_accounts ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE public.merchant_accounts ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'pending'`,
    `ALTER TABLE public.merchant_accounts ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE public.merchant_accounts ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE public.merchant_accounts ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'owner'`,
    `ALTER TABLE public.merchant_accounts ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true`,
    `ALTER TABLE public.merchant_accounts ADD COLUMN IF NOT EXISTS failed_attempts INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE public.merchant_accounts ADD COLUMN IF NOT EXISTS locked_until TIMESTAMP`,
    `ALTER TABLE public.merchant_accounts ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false`,
    `ALTER TABLE public.merchant_accounts ADD COLUMN IF NOT EXISTS two_factor_enabled BOOLEAN NOT NULL DEFAULT true`,
    `ALTER TABLE public.merchant_accounts ADD COLUMN IF NOT EXISTS store_id INTEGER`,
    // stores
    `ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS store_code TEXT`,
    `ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS store_type TEXT NOT NULL DEFAULT 'grocery'`,
    `ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS owner_phone TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS location_url TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS emergency_locked BOOLEAN NOT NULL DEFAULT false`,
    `ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS wallet_numbers_json JSONB NOT NULL DEFAULT '{}'::jsonb`,
    `ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS bot_enabled BOOLEAN NOT NULL DEFAULT true`,
    `ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS app_enabled BOOLEAN NOT NULL DEFAULT true`,
    `ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'`,
    `ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS test_mode BOOLEAN NOT NULL DEFAULT true`,
    // categories
    `ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS emoji TEXT NOT NULL DEFAULT '📦'`,
    `ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS color_hex TEXT NOT NULL DEFAULT '#075E54'`,
    `ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS bg_hex TEXT NOT NULL DEFAULT '#E7F8EE'`,
    `ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true`,
    `ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS parent_id INTEGER`,
    `ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS level INTEGER NOT NULL DEFAULT 1`,
    // units and catalog attributes
    `ALTER TABLE public.units ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE public.units ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT NOW()`,
    `ALTER TABLE public.attributes ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE public.attributes ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE public.attributes ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT NOW()`,
    `ALTER TABLE public.attribute_values ADD COLUMN IF NOT EXISTS attribute_id INTEGER`,
    `ALTER TABLE public.attribute_values ADD COLUMN IF NOT EXISTS value TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE public.attribute_values ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE public.category_attributes ADD COLUMN IF NOT EXISTS category_id INTEGER`,
    `ALTER TABLE public.category_attributes ADD COLUMN IF NOT EXISTS attribute_id INTEGER`,
    // products
    `ALTER TABLE public.products ADD COLUMN IF NOT EXISTS template_id INTEGER`,
    `ALTER TABLE public.products ADD COLUMN IF NOT EXISTS emoji TEXT NOT NULL DEFAULT '📦'`,
    `ALTER TABLE public.products ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE public.products ADD COLUMN IF NOT EXISTS old_price NUMERIC(12, 2)`,
    `ALTER TABLE public.products ADD COLUMN IF NOT EXISTS cost_price NUMERIC(12, 2) NOT NULL DEFAULT 0`,
    `ALTER TABLE public.products ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE public.products ADD COLUMN IF NOT EXISTS thumb_url TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE public.products ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT false`,
    `ALTER TABLE public.products ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true`,
    `ALTER TABLE public.products ADD COLUMN IF NOT EXISTS unit_id INTEGER`,
    `ALTER TABLE public.products ADD COLUMN IF NOT EXISTS unit_name TEXT NOT NULL DEFAULT 'حبة'`,
    // product variants (attributes and prices only)
    `ALTER TABLE public.product_variants ADD COLUMN IF NOT EXISTS product_id INTEGER`,
    `ALTER TABLE public.product_variants ADD COLUMN IF NOT EXISTS store_id INTEGER`,
    `ALTER TABLE public.product_variants ADD COLUMN IF NOT EXISTS attributes_json JSONB NOT NULL DEFAULT '{}'::jsonb`,
    `ALTER TABLE public.product_variants ADD COLUMN IF NOT EXISTS label TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE public.product_variants ADD COLUMN IF NOT EXISTS price NUMERIC(12, 2) NOT NULL DEFAULT 0`,
    `ALTER TABLE public.product_variants ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true`,
    `ALTER TABLE public.product_variants ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW()`,
    // customers
    `ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS current_step TEXT NOT NULL DEFAULT 'main_menu'`,
    `ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS step_data_json JSONB NOT NULL DEFAULT '{}'::jsonb`,
    `ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS cart_json JSONB NOT NULL DEFAULT '[]'::jsonb`,
    `ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS total_orders INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS total_spent NUMERIC(12, 2) NOT NULL DEFAULT 0`,
    // orders (including client_request_id TEXT NULL!)
    `ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS client_request_id TEXT`,
    `ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0`,
    `ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_fee NUMERIC(12, 2) NOT NULL DEFAULT 0`,
    `ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS discount NUMERIC(12, 2) NOT NULL DEFAULT 0`,
    `ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS coupon_code TEXT`,
    `ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS profit NUMERIC(12, 2) NOT NULL DEFAULT 0`,
    `ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS wallet_type TEXT`,
    `ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_reference TEXT`,
    `ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_receipt_url TEXT`,
    `ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS cancel_request_note TEXT`,
    `ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS escalation_sent BOOLEAN NOT NULL DEFAULT false`,
    `ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'pending'`,
    // order_items
    `ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS variant_id INTEGER`,
    `ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS variant_label TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS cost_price NUMERIC(12, 2) NOT NULL DEFAULT 0`,
    `ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS profit_per_item NUMERIC(12, 2) NOT NULL DEFAULT 0`,
    // two_factor_codes
    `ALTER TABLE public.two_factor_codes ADD COLUMN IF NOT EXISTS whatsapp_status TEXT NOT NULL DEFAULT 'preview_only'`,
    `ALTER TABLE public.two_factor_codes ADD COLUMN IF NOT EXISTS sms_status TEXT NOT NULL DEFAULT 'preview_only'`,
    `ALTER TABLE public.two_factor_codes ADD COLUMN IF NOT EXISTS failure_reason TEXT NOT NULL DEFAULT ''`,
    // Restore key foreign-key relationships when standalone bootstrap created a table before its parent.
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_accounts_store_id_stores_id_fk' AND conrelid = 'public.merchant_accounts'::regclass) THEN ALTER TABLE public.merchant_accounts ADD CONSTRAINT merchant_accounts_store_id_stores_id_fk FOREIGN KEY (store_id) REFERENCES public.stores(id) ON DELETE CASCADE; END IF; END $$`,
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_unit_id_units_id_fk' AND conrelid = 'public.products'::regclass) THEN ALTER TABLE public.products ADD CONSTRAINT products_unit_id_units_id_fk FOREIGN KEY (unit_id) REFERENCES public.units(id) ON DELETE SET NULL; END IF; END $$`,
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attribute_values_attribute_id_attributes_id_fk' AND conrelid = 'public.attribute_values'::regclass) THEN ALTER TABLE public.attribute_values ADD CONSTRAINT attribute_values_attribute_id_attributes_id_fk FOREIGN KEY (attribute_id) REFERENCES public.attributes(id) ON DELETE CASCADE; END IF; END $$`,
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'category_attributes_category_id_categories_id_fk' AND conrelid = 'public.category_attributes'::regclass) THEN ALTER TABLE public.category_attributes ADD CONSTRAINT category_attributes_category_id_categories_id_fk FOREIGN KEY (category_id) REFERENCES public.categories(id) ON DELETE CASCADE; END IF; END $$`,
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'category_attributes_attribute_id_attributes_id_fk' AND conrelid = 'public.category_attributes'::regclass) THEN ALTER TABLE public.category_attributes ADD CONSTRAINT category_attributes_attribute_id_attributes_id_fk FOREIGN KEY (attribute_id) REFERENCES public.attributes(id) ON DELETE CASCADE; END IF; END $$`,
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'product_variants_product_id_products_id_fk' AND conrelid = 'public.product_variants'::regclass) THEN ALTER TABLE public.product_variants ADD CONSTRAINT product_variants_product_id_products_id_fk FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE; END IF; END $$`,
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'product_variants_store_id_stores_id_fk' AND conrelid = 'public.product_variants'::regclass) THEN ALTER TABLE public.product_variants ADD CONSTRAINT product_variants_store_id_stores_id_fk FOREIGN KEY (store_id) REFERENCES public.stores(id) ON DELETE CASCADE; END IF; END $$`,
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_items_variant_id_product_variants_id_fk' AND conrelid = 'public.order_items'::regclass) THEN ALTER TABLE public.order_items ADD CONSTRAINT order_items_variant_id_product_variants_id_fk FOREIGN KEY (variant_id) REFERENCES public.product_variants(id) ON DELETE SET NULL NOT VALID; END IF; END $$`,
  ];

  try {
    await runWithMigrationPool(async (p) => {
      const failures: string[] = [];
      for (const stmt of alterStatements) {
        try {
          await p.query(stmt);
        } catch (err) {
          failures.push(`${stmt.slice(0, 110)}: ${(err as Error)?.message || String(err)}`);
        }
      }
      if (failures.length > 0) {
        throw new Error(`تعذر تطبيق ${failures.length} من ترقيات الأعمدة: ${failures.slice(0, 5).join(' | ')}`);
      }
    });
    allColsChecked = true;
  } catch (err) {
    // Keep the check retryable: a later bootstrap may have created a missing
    // table, or the migration credentials may become available.
    allColsChecked = false;
    console.warn('Safe schema columns check warning:', (err as Error)?.message || err);
  }
  })();
  try {
    await allColsCheckPromise;
  } finally {
    allColsCheckPromise = null;
  }
}

/**
 * Guarantees public.merchant_accounts exists in the active Cloud SQL database
 * using isolated single-statement DDL (so no unrelated table can roll it back).
 * Uses the same SERIAL/INTEGER identifiers as the Drizzle schema, and never alters or deletes existing rows.
 */
export async function ensureMerchantAccountsTableStandalone(): Promise<{ ok: boolean; error?: string }> {
  try {
    const check = await pool.query<{ reg: string | null }>(
      `SELECT to_regclass('public.merchant_accounts')::text AS reg`,
    );
    if (check.rows[0]?.reg) {
      return { ok: true };
    }
  } catch {
    // proceed to create
  }
  try {
    await runWithMigrationPool(async (p) => {
      await p.query(`
        CREATE TABLE IF NOT EXISTS public.merchant_accounts (
          id SERIAL PRIMARY KEY,
          store_id INTEGER,
          role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('super_admin', 'owner')),
          name TEXT NOT NULL DEFAULT '',
          phone TEXT NOT NULL DEFAULT '',
          email TEXT NOT NULL DEFAULT '',
          username TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL DEFAULT '',
          approval_status TEXT NOT NULL DEFAULT 'pending',
          must_change_password BOOLEAN NOT NULL DEFAULT false,
          two_factor_enabled BOOLEAN NOT NULL DEFAULT true,
          failed_attempts INTEGER NOT NULL DEFAULT 0,
          locked_until TIMESTAMP,
          is_active BOOLEAN NOT NULL DEFAULT true,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        )
      `);
      await p.query(`
        CREATE TABLE IF NOT EXISTS public.two_factor_codes (
          id SERIAL PRIMARY KEY,
          account_id INTEGER NOT NULL REFERENCES public.merchant_accounts(id) ON DELETE CASCADE,
          code_hash TEXT NOT NULL,
          expires_at TIMESTAMP NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          consumed BOOLEAN NOT NULL DEFAULT false,
          whatsapp_status TEXT NOT NULL DEFAULT 'preview_only',
          sms_status TEXT NOT NULL DEFAULT 'preview_only',
          failure_reason TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        )
      `);
      await seedFixedSuperAdminRow(p).catch(() => {});
    });
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('ensureMerchantAccountsTableStandalone error:', msg);
    return { ok: false, error: msg };
  }
}

export async function ensureCoreTablesExist(force = false): Promise<void> {
  if (bootstrapPromise && !force) return bootstrapPromise;

  const task = (async () => {
    // 1. First check with normal SELECT privileges whether public.merchant_accounts already exists
    try {
      const regRes = await pool.query<{ reg: string | null }>(
        `SELECT to_regclass('public.merchant_accounts')::text AS reg`,
      );
      if (regRes.rows[0]?.reg) {
        const colsRes = await pool.query<{ column_name: string }>(
          `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'merchant_accounts'`,
        );
        const existingCols = new Set(colsRes.rows.map((r) => r.column_name));
        const missingCols = REQUIRED_MERCHANT_ACCOUNT_COLUMNS.filter(([c]) => !existingCols.has(c));

        if (missingCols.length > 0) {
          await runWithMigrationPool(async (p) => {
            for (const [colName, colDef] of missingCols) {
              await p.query(`ALTER TABLE merchant_accounts ADD COLUMN IF NOT EXISTS ${colName} ${colDef}`);
            }
          }).catch((err) => {
            console.warn('Column sync warning on merchant_accounts:', (err as Error)?.message || err);
          });
        }

        const extraRes = await pool.query<{ gs: string | null; pr: string | null }>(
          `SELECT to_regclass('public.global_sectors')::text AS gs, to_regclass('public.product_ratings')::text AS pr`,
        );
        if (!extraRes.rows[0]?.gs || !extraRes.rows[0]?.pr) {
          await runWithMigrationPool(async (p) => {
            await p.query(`
              CREATE TABLE IF NOT EXISTS global_sectors (
                id SERIAL PRIMARY KEY,
                key TEXT NOT NULL UNIQUE,
                label TEXT NOT NULL,
                emoji TEXT NOT NULL DEFAULT '🏪',
                image_url TEXT NOT NULL DEFAULT '',
                is_builtin BOOLEAN NOT NULL DEFAULT false,
                categories_json JSONB NOT NULL DEFAULT '[]'::jsonb,
                created_at TIMESTAMP NOT NULL DEFAULT NOW()
              );

              CREATE TABLE IF NOT EXISTS product_ratings (
                id SERIAL PRIMARY KEY,
                store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
                order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
                product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
                customer_name TEXT NOT NULL DEFAULT 'زبون',
                rating INTEGER NOT NULL,
                comment TEXT NOT NULL DEFAULT '',
                created_at TIMESTAMP NOT NULL DEFAULT NOW()
              );
              CREATE UNIQUE INDEX IF NOT EXISTS product_ratings_order_product_idx ON product_ratings(order_id, product_id);


            `);
          }).catch((err) => {
            console.warn('Extra table sync warning:', (err as Error)?.message || err);
          });
        }

        await seedFixedSuperAdminRow(pool).catch((err) => {
          console.warn('Super admin seed warning:', (err as Error)?.message || err);
        });
        // Do not return here: continue into the idempotent full bootstrap so
        // missing catalog tables are created even when merchant_accounts exists.
      }
    } catch {
      // Fall through to full table bootstrap
    }

    // 2. If tables do not exist yet, create them (using admin credentials if needed)
    await runWithMigrationPool(async (p) => {
      await p.query(`
        CREATE TABLE IF NOT EXISTS public.users (
          id SERIAL PRIMARY KEY,
          uid TEXT NOT NULL UNIQUE,
          email TEXT NOT NULL,
          name TEXT DEFAULT '',
          role TEXT NOT NULL DEFAULT 'customer',
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS public.stores (
          id SERIAL PRIMARY KEY,
          store_code TEXT NOT NULL UNIQUE,
          slug TEXT NOT NULL UNIQUE,
          store_type TEXT NOT NULL DEFAULT 'grocery',
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          logo_url TEXT NOT NULL DEFAULT '',
          cover_url TEXT NOT NULL DEFAULT '',
          owner_phone TEXT NOT NULL DEFAULT '',
          phone TEXT NOT NULL DEFAULT '',
          whatsapp TEXT NOT NULL DEFAULT '',
          address TEXT NOT NULL DEFAULT '',
          location_url TEXT NOT NULL DEFAULT '',
          delivery_fee NUMERIC(12, 2) NOT NULL DEFAULT '0',
          min_order NUMERIC(12, 2) NOT NULL DEFAULT '0',
          delivery_time_text TEXT NOT NULL DEFAULT '30 دقيقة',
          is_open BOOLEAN NOT NULL DEFAULT true,
          emergency_locked BOOLEAN NOT NULL DEFAULT false,
          opening_time TEXT NOT NULL DEFAULT '08:00 صباحاً',
          closing_time TEXT NOT NULL DEFAULT '11:30 مساءً',
          wallet_enabled BOOLEAN NOT NULL DEFAULT true,
          wallet_type TEXT NOT NULL DEFAULT '',
          wallet_number TEXT NOT NULL DEFAULT '',
          wallet_numbers_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          notify_telegram_chat_id TEXT NOT NULL DEFAULT '',
          notify_whatsapp_phone TEXT NOT NULL DEFAULT '',
          notify_sms_phone TEXT NOT NULL DEFAULT '',
          notify_call_enabled BOOLEAN NOT NULL DEFAULT false,
          rating_avg NUMERIC(3, 2) NOT NULL DEFAULT '5.00',
          rating_count INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'active',
          owner_uid TEXT NOT NULL DEFAULT '',
          owner_email TEXT NOT NULL DEFAULT '',
          test_mode BOOLEAN NOT NULL DEFAULT true,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE SEQUENCE IF NOT EXISTS public.store_code_seq START WITH 1 INCREMENT BY 1;

        CREATE TABLE IF NOT EXISTS store_admins (
          id SERIAL PRIMARY KEY,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          email TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'owner' CHECK (role = 'owner'),
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS store_admins_store_email_idx ON store_admins(store_id, email);

        CREATE TABLE IF NOT EXISTS public.merchant_accounts (
          id SERIAL PRIMARY KEY,
          store_id INTEGER REFERENCES public.stores(id) ON DELETE CASCADE,
          role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('super_admin', 'owner')),
          name TEXT NOT NULL DEFAULT '',
          phone TEXT NOT NULL DEFAULT '',
          email TEXT NOT NULL DEFAULT '',
          username TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL DEFAULT '',
          approval_status TEXT NOT NULL DEFAULT 'pending',
          must_change_password BOOLEAN NOT NULL DEFAULT false,
          two_factor_enabled BOOLEAN NOT NULL DEFAULT true,
          failed_attempts INTEGER NOT NULL DEFAULT 0,
          locked_until TIMESTAMP,
          is_active BOOLEAN NOT NULL DEFAULT true,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS two_factor_codes (
          id SERIAL PRIMARY KEY,
          account_id INTEGER NOT NULL REFERENCES merchant_accounts(id) ON DELETE CASCADE,
          code_hash TEXT NOT NULL,
          expires_at TIMESTAMP NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          consumed BOOLEAN NOT NULL DEFAULT false,
          whatsapp_status TEXT NOT NULL DEFAULT 'pending',
          sms_status TEXT NOT NULL DEFAULT 'not_needed',
          failure_reason TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS system_settings (
          id SERIAL PRIMARY KEY,
          key TEXT NOT NULL UNIQUE,
          value_encrypted TEXT NOT NULL DEFAULT '',
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS admin_alerts (
          id SERIAL PRIMARY KEY,
          account_id INTEGER REFERENCES merchant_accounts(id) ON DELETE CASCADE,
          alert_type TEXT NOT NULL DEFAULT 'merchant_registration',
          title TEXT NOT NULL,
          body TEXT NOT NULL,
          sms_sender TEXT NOT NULL DEFAULT '771303316',
          sms_recipient TEXT NOT NULL DEFAULT '771303316',
          sms_status TEXT NOT NULL DEFAULT 'sent',
          resolved_action TEXT NOT NULL DEFAULT 'pending',
          is_resolved BOOLEAN NOT NULL DEFAULT false,
          resolved_at TIMESTAMP,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS public.store_applications (
          id SERIAL PRIMARY KEY,
          owner_account_id INTEGER NOT NULL REFERENCES public.merchant_accounts(id) ON DELETE CASCADE,
          store_name TEXT NOT NULL,
          store_type TEXT NOT NULL,
          phone TEXT NOT NULL,
          address TEXT NOT NULL DEFAULT '',
          description TEXT NOT NULL DEFAULT '',
          social_links_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          wallet_numbers_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          status TEXT NOT NULL DEFAULT 'pending',
          reviewed_by TEXT NOT NULL DEFAULT '',
          reviewed_at TIMESTAMP,
          decision_note TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS store_applications_status_created_idx ON public.store_applications(status, created_at);

        CREATE TABLE IF NOT EXISTS audit_logs (
          id SERIAL PRIMARY KEY,
          store_id INTEGER REFERENCES stores(id) ON DELETE SET NULL,
          actor_identifier TEXT NOT NULL DEFAULT 'system',
          actor_role TEXT NOT NULL DEFAULT 'system',
          action TEXT NOT NULL,
          target_type TEXT NOT NULL DEFAULT '',
          target_id TEXT NOT NULL DEFAULT '',
          details TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS backup_logs (
          id SERIAL PRIMARY KEY,
          file_name TEXT NOT NULL,
          trigger TEXT NOT NULL DEFAULT 'manual',
          status TEXT NOT NULL DEFAULT 'completed',
          tables_count INTEGER NOT NULL DEFAULT 0,
          records_count INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS store_social_links (
          id SERIAL PRIMARY KEY,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          platform TEXT NOT NULL,
          url TEXT NOT NULL,
          is_active BOOLEAN NOT NULL DEFAULT true
        );

        CREATE TABLE IF NOT EXISTS categories (
          id SERIAL PRIMARY KEY,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          parent_id INTEGER,
          level INTEGER NOT NULL DEFAULT 1,
          name TEXT NOT NULL,
          emoji TEXT NOT NULL DEFAULT '🛒',
          color_hex TEXT NOT NULL DEFAULT '#075E54',
          bg_hex TEXT NOT NULL DEFAULT '#F0F2F5',
          image_url TEXT NOT NULL DEFAULT '',
          sort_order INTEGER NOT NULL DEFAULT 0,
          is_active BOOLEAN NOT NULL DEFAULT true
        );

        CREATE TABLE IF NOT EXISTS units (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL UNIQUE,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS attributes (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL UNIQUE,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS attribute_values (
          id SERIAL PRIMARY KEY,
          attribute_id INTEGER NOT NULL REFERENCES attributes(id) ON DELETE CASCADE,
          value TEXT NOT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0
        );
        CREATE UNIQUE INDEX IF NOT EXISTS attr_values_attr_val_idx ON attribute_values(attribute_id, value);

        CREATE TABLE IF NOT EXISTS category_attributes (
          id SERIAL PRIMARY KEY,
          category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
          attribute_id INTEGER NOT NULL REFERENCES attributes(id) ON DELETE CASCADE
        );
        CREATE UNIQUE INDEX IF NOT EXISTS cat_attr_unique_idx ON category_attributes(category_id, attribute_id);

        CREATE TABLE IF NOT EXISTS product_templates (
          id SERIAL PRIMARY KEY,
          store_type TEXT NOT NULL DEFAULT 'grocery',
          parent_category_key TEXT NOT NULL DEFAULT '',
          parent_category_name TEXT NOT NULL DEFAULT '',
          parent_category_emoji TEXT NOT NULL DEFAULT '',
          category_key TEXT NOT NULL,
          category_name TEXT NOT NULL,
          category_emoji TEXT NOT NULL,
          color_hex TEXT NOT NULL,
          bg_hex TEXT NOT NULL,
          name TEXT NOT NULL,
          emoji TEXT NOT NULL,
          unit TEXT NOT NULL DEFAULT 'حبة',
          default_price NUMERIC(12, 2) NOT NULL DEFAULT '0',
          default_cost NUMERIC(12, 2) NOT NULL DEFAULT '0',
          description TEXT NOT NULL DEFAULT '',
          image_url TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS products (
          id SERIAL PRIMARY KEY,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
          template_id INTEGER REFERENCES product_templates(id) ON DELETE SET NULL,
          unit_id INTEGER REFERENCES units(id) ON DELETE SET NULL,
          name TEXT NOT NULL,
          emoji TEXT NOT NULL DEFAULT '📦',
          description TEXT NOT NULL DEFAULT '',
          price NUMERIC(12, 2),
          old_price NUMERIC(12, 2),
          cost_price NUMERIC(12, 2) NOT NULL DEFAULT '0',
          image_url TEXT NOT NULL DEFAULT '',
          thumb_url TEXT NOT NULL DEFAULT '',
          is_featured BOOLEAN NOT NULL DEFAULT false,
          is_active BOOLEAN NOT NULL DEFAULT true,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS product_variants (
          id SERIAL PRIMARY KEY,
          product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          attributes_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          label TEXT NOT NULL DEFAULT '',
          price NUMERIC(12, 2) NOT NULL DEFAULT 0,
          is_active BOOLEAN NOT NULL DEFAULT true,
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS customers (
          id SERIAL PRIMARY KEY,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          channel TEXT NOT NULL DEFAULT 'web',
          external_id TEXT NOT NULL,
          name TEXT NOT NULL DEFAULT '',
          phone TEXT NOT NULL DEFAULT '',
          address TEXT NOT NULL DEFAULT '',
          current_step TEXT NOT NULL DEFAULT 'welcome',
          step_data_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          cart_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          total_orders INTEGER NOT NULL DEFAULT 0,
          total_spent NUMERIC(12, 2) NOT NULL DEFAULT '0',
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS customers_store_channel_ext_idx ON customers(store_id, channel, external_id);

        CREATE TABLE IF NOT EXISTS orders (
          id SERIAL PRIMARY KEY,
          order_number TEXT NOT NULL UNIQUE,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
          channel TEXT NOT NULL DEFAULT 'web',
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL,
          customer_address TEXT NOT NULL,
          items JSONB NOT NULL DEFAULT '[]'::jsonb,
          subtotal NUMERIC(12, 2) NOT NULL,
          delivery_fee NUMERIC(12, 2) NOT NULL DEFAULT '0',
          discount NUMERIC(12, 2) NOT NULL DEFAULT '0',
          coupon_code TEXT DEFAULT '',
          total NUMERIC(12, 2) NOT NULL,
          profit NUMERIC(12, 2) NOT NULL DEFAULT '0',
          status TEXT NOT NULL DEFAULT 'received',
          payment_method TEXT NOT NULL DEFAULT 'cash',
          wallet_type TEXT DEFAULT '',
          payment_reference TEXT DEFAULT '',
          payment_receipt_url TEXT DEFAULT '',
          payment_status TEXT NOT NULL DEFAULT 'pending',
          cancel_request_note TEXT DEFAULT '',
          escalation_sent BOOLEAN NOT NULL DEFAULT false,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS order_items (
          id SERIAL PRIMARY KEY,
          order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
          product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
          product_name TEXT NOT NULL,
          price_at_purchase NUMERIC(12, 2) NOT NULL,
          cost_price NUMERIC(12, 2) NOT NULL DEFAULT '0',
          quantity INTEGER NOT NULL,
          profit_per_item NUMERIC(12, 2) NOT NULL DEFAULT '0'
        );

        CREATE TABLE IF NOT EXISTS order_status_history (
          id SERIAL PRIMARY KEY,
          order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
          status TEXT NOT NULL,
          note TEXT NOT NULL DEFAULT '',
          changed_by TEXT NOT NULL DEFAULT 'system',
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS expenses (
          id SERIAL PRIMARY KEY,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'تشغيل',
          amount NUMERIC(12, 2) NOT NULL,
          note TEXT NOT NULL DEFAULT '',
          expense_date TEXT NOT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS revenues (
          id SERIAL PRIMARY KEY,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
          amount NUMERIC(12, 2) NOT NULL,
          profit NUMERIC(12, 2) NOT NULL DEFAULT '0',
          source TEXT NOT NULL DEFAULT 'طلب متجر',
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS coupons (
          id SERIAL PRIMARY KEY,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          code TEXT NOT NULL,
          discount_type TEXT NOT NULL DEFAULT 'fixed',
          discount_value NUMERIC(12, 2) NOT NULL,
          min_order NUMERIC(12, 2) NOT NULL DEFAULT '0',
          usage_count INTEGER NOT NULL DEFAULT 0,
          max_usage INTEGER NOT NULL DEFAULT 100,
          is_active BOOLEAN NOT NULL DEFAULT true,
          expires_at TEXT NOT NULL DEFAULT '2027-12-31'
        );
        CREATE UNIQUE INDEX IF NOT EXISTS coupons_store_code_idx ON coupons(store_id, code);

        CREATE TABLE IF NOT EXISTS reviews (
          id SERIAL PRIMARY KEY,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
          customer_name TEXT NOT NULL,
          rating INTEGER NOT NULL,
          comment TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS notifications (
          id SERIAL PRIMARY KEY,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
          recipient_type TEXT NOT NULL DEFAULT 'merchant',
          channel TEXT NOT NULL DEFAULT 'web',
          title TEXT NOT NULL,
          body TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'sent',
          is_read BOOLEAN NOT NULL DEFAULT false,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS bot_channels (
          id SERIAL PRIMARY KEY,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          channel TEXT NOT NULL,
          phone_number_or_page_id TEXT NOT NULL DEFAULT '',
          access_token_encrypted TEXT NOT NULL DEFAULT '',
          webhook_verify_token TEXT NOT NULL DEFAULT 'wasel-verify-token',
          display_name TEXT NOT NULL DEFAULT '',
          is_active BOOLEAN NOT NULL DEFAULT true,
          is_bot_on BOOLEAN NOT NULL DEFAULT true,
          test_mode BOOLEAN NOT NULL DEFAULT true,
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS bot_channels_store_channel_idx ON bot_channels(store_id, channel);

        CREATE TABLE IF NOT EXISTS bot_flows (
          id SERIAL PRIMARY KEY,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          step TEXT NOT NULL,
          message_template_ar TEXT NOT NULL,
          buttons_json JSONB NOT NULL DEFAULT '[]'::jsonb
        );
        CREATE UNIQUE INDEX IF NOT EXISTS bot_flows_store_step_idx ON bot_flows(store_id, step);

        CREATE TABLE IF NOT EXISTS favorites (
          id SERIAL PRIMARY KEY,
          customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS favorites_customer_product_idx ON favorites(customer_id, product_id);

        CREATE TABLE IF NOT EXISTS global_sectors (
          id SERIAL PRIMARY KEY,
          key TEXT NOT NULL UNIQUE,
          label TEXT NOT NULL,
          emoji TEXT NOT NULL DEFAULT '🏪',
          image_url TEXT NOT NULL DEFAULT '',
          is_builtin BOOLEAN NOT NULL DEFAULT false,
          categories_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS product_ratings (
          id SERIAL PRIMARY KEY,
          store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
          order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
          product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
          customer_name TEXT NOT NULL DEFAULT 'زبون',
          rating INTEGER NOT NULL,
          comment TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS product_ratings_order_product_idx ON product_ratings(order_id, product_id);

        CREATE TABLE IF NOT EXISTS public.api_rate_limits (
          bucket TEXT NOT NULL,
          key_hash TEXT NOT NULL,
          window_started_at TIMESTAMP NOT NULL DEFAULT NOW(),
          request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
          expires_at TIMESTAMP NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS api_rate_limits_bucket_key_idx ON public.api_rate_limits(bucket, key_hash);
      `);
      const appSqlUser = String(process.env['SQL_USER'] || '').trim();
      if (appSqlUser) {
        const quotedSqlUser = `"${appSqlUser.replace(/"/g, '""')}"`;
        await p.query(`GRANT USAGE, SELECT, UPDATE ON SEQUENCE public.store_code_seq TO ${quotedSqlUser}`);
      }
      if (appSqlUser) {
        const quotedSqlUser = `"${appSqlUser.replace(/"/g, '""')}"`;
        await p.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.api_rate_limits TO ${quotedSqlUser}`);
      }
      await seedFixedSuperAdminRow(p);
    });
  })().catch((err) => {
    bootstrapPromise = null;
    console.warn('Database bootstrap warning:', (err as Error)?.message || err);
  });

  bootstrapPromise = task.catch((err) => {
    bootstrapPromise = null;
    throw err;
  });
  return bootstrapPromise;
}
