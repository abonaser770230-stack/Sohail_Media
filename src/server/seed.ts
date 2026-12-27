import crypto from 'node:crypto';
import { and, asc, count, desc, eq, or, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  botChannels,
  botFlows,
  categories,
  globalSectors,
  merchantAccounts,
  productTemplates,
  products,
  stores,
} from '../db/schema.ts';
import {
  getCategoriesForStoreType,
  getTemplatesForStoreType,
  YEMEN_PRODUCT_TEMPLATES,
} from '../shared/catalogData.ts';
import { getSectorTemplate } from '../shared/catalogTemplates3Level.ts';
import { DEFAULT_BOT_SETTINGS } from '../shared/botConfig.ts';

let seedPromise: Promise<void> | null = null;

export async function ensureSeeded(): Promise<void> {
  if (seedPromise) return seedPromise;
  seedPromise = runSeed().catch((err) => {
    seedPromise = null;
    console.error('Seed failed:', err);
  });
  return seedPromise;
}

async function runSeed(): Promise<void> {
  // ONLY sync productTemplates catalog — NEVER insert hardcoded demo stores!
  const existing = await db.select().from(productTemplates);
  const canonicalByKey = new Map(
    YEMEN_PRODUCT_TEMPLATES.map((t) => [`${t.storeType}:${t.categoryKey}:${t.name}`, t]),
  );
  const existingKeys = new Set(
    existing.map((t) => `${t.storeType}:${t.categoryKey}:${t.name}`),
  );

  // Remove obsolete template rows (e.g. clothing_acc removed from clothing)
  for (const row of existing) {
    const key = `${row.storeType}:${row.categoryKey}:${row.name}`;
    const canonical = canonicalByKey.get(key);
    if (!canonical) {
      await db.delete(productTemplates).where(eq(productTemplates.id, row.id));
      continue;
    }
    if (
      row.imageUrl !== canonical.imageUrl ||
      row.categoryName !== canonical.categoryName ||
      String(row.defaultPrice) !== '0'
    ) {
      await db
        .update(productTemplates)
        .set({
          categoryName: canonical.categoryName,
          categoryEmoji: canonical.categoryEmoji,
          colorHex: canonical.colorHex,
          bgHex: canonical.bgHex,
          unit: canonical.unit,
          defaultPrice: '0',
          defaultCost: '0',
          description: canonical.description,
          imageUrl: canonical.imageUrl || '',
        })
        .where(eq(productTemplates.id, row.id));
    }
  }

  const missing = YEMEN_PRODUCT_TEMPLATES.filter(
    (t) => !existingKeys.has(`${t.storeType}:${t.categoryKey}:${t.name}`),
  );

  if (missing.length > 0) {
    await db.insert(productTemplates).values(
      missing.map((t) => ({
        storeType: t.storeType,
        categoryKey: t.categoryKey,
        categoryName: t.categoryName,
        categoryEmoji: t.categoryEmoji,
        colorHex: t.colorHex,
        bgHex: t.bgHex,
        name: t.name,
        emoji: t.emoji,
        unit: t.unit,
        defaultPrice: '0',
        defaultCost: '0',
        description: t.description,
        imageUrl: t.imageUrl || '',
      })),
    );
  }
}

async function generateNextStoreCodeWithTx(tx: any): Promise<string> {
  // Serialize sequence initialization and keep generated codes unique across app instances.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(741852968)`);
  const sequenceState = await tx.execute(sql`SELECT last_value, is_called FROM public.store_code_seq`);
  const state = sequenceState.rows[0] as { last_value?: number | string; is_called?: boolean } | undefined;
  const maxResult = await tx.execute(sql`
    SELECT COALESCE(MAX(SUBSTRING(store_code FROM 5)::BIGINT), 0) AS max_num
    FROM public.stores
    WHERE store_code ~ '^STR-[0-9]+$'
  `);
  const maxNum = Number((maxResult.rows[0] as { max_num?: number | string } | undefined)?.max_num || 0);
  const lastValue = Number(state?.last_value || 0);
  if (!state?.is_called || lastValue < maxNum) {
    await tx.execute(sql`SELECT setval('public.store_code_seq', ${maxNum + 1}, false)`);
  }
  const nextResult = await tx.execute(sql`SELECT nextval('public.store_code_seq') AS next`);
  const next = Number((nextResult.rows[0] as { next?: number | string } | undefined)?.next);
  if (!Number.isSafeInteger(next) || next <= 0) throw new Error('تعذر توليد رمز متجر آمن');
  return `STR-${String(next).padStart(3, '0')}`;
}

export async function generateNextStoreCode(tx?: any): Promise<string> {
  if (tx) return generateNextStoreCodeWithTx(tx);
  return db.transaction((transaction) => generateNextStoreCodeWithTx(transaction));
}

// Template application is append-only; replacing catalog rows can orphan history.
export async function applySectorTemplate3Level(
  storeId: number,
  sectorKey: string,
  executor: Pick<typeof db, 'select' | 'insert'> = db,
): Promise<{ sectionsAdded: number; groupsAdded: number; itemsAdded: number }> {
  const tpl = getSectorTemplate(sectorKey);
  if (!tpl) {
    throw new Error('القطاع المختار غير متوفر');
  }


  const existingCats = await executor
    .select()
    .from(categories)
    .where(eq(categories.storeId, storeId));
  const existingProds = await executor
    .select({ categoryId: products.categoryId, name: products.name })
    .from(products)
    .where(eq(products.storeId, storeId));

  const l1ByName = new Map<string, number>();
  const l2ByKey = new Map<string, number>();
  let maxSort = 0;
  for (const c of existingCats) {
    if (c.sortOrder > maxSort) maxSort = c.sortOrder;
    const normName = c.name.trim().toLowerCase();
    if (!c.parentId && Number(c.level || 1) === 1) {
      l1ByName.set(normName, c.id);
    } else if (c.parentId) {
      l2ByKey.set(`${c.parentId}:${normName}`, c.id);
    }
  }

  const existingProdKeys = new Set(
    existingProds.map((p) => `${p.categoryId}:${p.name.trim().toLowerCase()}`),
  );

  let sectionsAdded = 0;
  let groupsAdded = 0;
  let itemsAdded = 0;

  for (const section of tpl.sections) {
    const secKey = section.name.trim().toLowerCase();
    let l1Id = l1ByName.get(secKey);
    if (!l1Id) {
      maxSort += 1;
      const [insertedL1] = await executor
        .insert(categories)
        .values({
          storeId,
          parentId: null,
          level: 1,
          name: section.name,
          emoji: section.emoji,
          colorHex: '#075E54',
          bgHex: '#F0F2F5',
          imageUrl: section.imageUrl || '',
          sortOrder: maxSort,
          isActive: true,
        })
        .returning();
      l1Id = insertedL1.id;
      l1ByName.set(secKey, l1Id);
      sectionsAdded += 1;
    }

    for (const group of section.groups) {
      const grpKey = `${l1Id}:${group.name.trim().toLowerCase()}`;
      let l2Id = l2ByKey.get(grpKey);
      if (!l2Id) {
        maxSort += 1;
        const [insertedL2] = await db
          .insert(categories)
          .values({
            storeId,
            parentId: l1Id,
            level: 2,
            name: group.name,
            emoji: group.emoji,
            colorHex: '#075E54',
            bgHex: '#F0F2F5',
            imageUrl: group.imageUrl || section.imageUrl || '',
            sortOrder: maxSort,
            isActive: true,
          })
          .returning();
        l2Id = insertedL2.id;
        l2ByKey.set(grpKey, l2Id);
        groupsAdded += 1;
      }

      const toInsert = group.items.filter(
        (it) => !existingProdKeys.has(`${l2Id}:${it.name.trim().toLowerCase()}`),
      );
      if (toInsert.length > 0) {
        await executor.insert(products).values(
          toInsert.map((it) => ({
            storeId,
            categoryId: l2Id,
            templateId: null,
            name: it.name,
            emoji: it.emoji,
            description: it.description || `${it.unit} — أضف السعر لاحقاً`,
            price: null, // بدون سعر — التاجر يضيف السعر بعدين
            oldPrice: null,
            costPrice: '0',
            imageUrl: group.imageUrl || section.imageUrl || '',
            thumbUrl: group.imageUrl || section.imageUrl || '',
            isFeatured: false,
            isActive: true,
          })),
        );
        for (const it of toInsert) {
          existingProdKeys.add(`${l2Id}:${it.name.trim().toLowerCase()}`);
        }
        itemsAdded += toInsert.length;
      }
    }
  }

  return { sectionsAdded, groupsAdded, itemsAdded };
}

export async function provisionStoreByType(storeId: number, storeType: string): Promise<void> {
  const existingCats = await db
    .select()
    .from(categories)
    .where(eq(categories.storeId, storeId))
    .limit(1);

  if (existingCats.length > 0) return;

  // Prefer live Super Admin global_sectors override (covers customized builtins & custom sectors)
  const [overrideSector] = await db
    .select()
    .from(globalSectors)
    .where(eq(globalSectors.key, storeType))
    .limit(1);

  if (
    overrideSector &&
    Array.isArray(overrideSector.categoriesJson) &&
    overrideSector.categoriesJson.length > 0
  ) {
    const rawCats = overrideSector.categoriesJson as Array<Record<string, unknown>>;
    let sortIdx = 0;
    for (const cat of rawCats) {
      if (cat.isActive === false) continue;
      const catName = String(cat.name || '').trim();
      if (!catName) continue;
      sortIdx += 1;
      const catEmoji = String(cat.emoji || overrideSector.emoji || '📦').trim() || '📦';
      const catImg = String(cat.imageUrl || overrideSector.imageUrl || '').trim();
      const [insertedCat] = await db
        .insert(categories)
        .values({
          storeId,
          parentId: null,
          level: 1,
          name: catName,
          emoji: catEmoji,
          colorHex: '#075E54',
          bgHex: '#F0F2F5',
          imageUrl: catImg,
          sortOrder: sortIdx,
          isActive: true,
        })
        .returning();
      const rawItems = Array.isArray(cat.items) ? cat.items : [];
      const itemRows = rawItems
        .map((rawIt) => {
          if (typeof rawIt === 'string') {
            const name = rawIt.trim();
            if (!name) return null;
            return {
              storeId,
              categoryId: insertedCat.id,
              templateId: null,
              name,
              emoji: catEmoji,
              description: `${name} — يحدد التاجر السعر لاحقاً`,
              price: null,
              oldPrice: null,
              costPrice: '0',
              imageUrl: catImg,
              thumbUrl: catImg,
              isFeatured: false,
              isActive: true,
            };
          }
          const it = (rawIt || {}) as Record<string, unknown>;
          if (it.isActive === false) return null;
          const name = String(it.name || '').trim();
          if (!name) return null;
          const img = String(it.imageUrl || catImg || '').trim();
          return {
            storeId,
            categoryId: insertedCat.id,
            templateId: null,
            name,
            emoji: String(it.emoji || catEmoji).trim() || catEmoji,
            description: String(it.description || `${name} — يحدد التاجر السعر لاحقاً`).trim(),
            price: null, // Empty until store owner sets their own price
            oldPrice: null,
            costPrice: '0',
            imageUrl: img,
            thumbUrl: img,
            isFeatured: false,
            isActive: true,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      if (itemRows.length > 0) {
        await db.insert(products).values(itemRows);
      }
    }
  } else {
    const builtinCats = getCategoriesForStoreType(storeType);
    if (builtinCats.length > 0) {
      const typeTemplates = getTemplatesForStoreType(storeType);
      const dbTemplates = await db
        .select()
        .from(productTemplates)
        .where(eq(productTemplates.storeType, storeType));

      const templateIdByKey = new Map<string, number>();
      for (const t of dbTemplates) {
        templateIdByKey.set(`${t.categoryKey}:${t.name}`, t.id);
      }

      for (let idx = 0; idx < builtinCats.length; idx++) {
        const catPalette = builtinCats[idx];
        const [insertedCat] = await db
          .insert(categories)
          .values({
            storeId,
            parentId: null,
            level: 1,
            name: catPalette.name,
            emoji: catPalette.emoji,
            colorHex: '#075E54',
            bgHex: '#F0F2F5',
            imageUrl: catPalette.imageUrl,
            sortOrder: idx + 1,
            isActive: true,
          })
          .returning();

        const matchedItems = typeTemplates.filter((t) => t.categoryKey === catPalette.key);
        if (matchedItems.length > 0) {
          await db.insert(products).values(
            matchedItems.map((t) => ({
              storeId,
              categoryId: insertedCat.id,
              templateId: templateIdByKey.get(`${t.categoryKey}:${t.name}`) ?? null,
              name: t.name,
              emoji: t.emoji,
              description: t.description,
              price: null, // Empty until store owner sets their own price
              oldPrice: null,
              costPrice: '0',
              imageUrl: t.imageUrl || catPalette.imageUrl,
              thumbUrl: t.imageUrl || catPalette.imageUrl,
              isFeatured: false,
              isActive: true,
            })),
          );
        }
      }
    }
  }

  // Initialize isolated bot channels for this store
  await db.insert(botChannels).values([
    {
      storeId,
      channel: 'whatsapp',
      webhookVerifyToken: `SH-${crypto.randomBytes(32).toString('hex').toUpperCase()}`,
      isActive: true,
      isBotOn: true,
      testMode: true,
    },
    {
      storeId,
      channel: 'instagram',
      webhookVerifyToken: `SH-${crypto.randomBytes(32).toString('hex').toUpperCase()}`,
      isActive: true,
      isBotOn: true,
      testMode: true,
    },
    {
      storeId,
      channel: 'messenger',
      webhookVerifyToken: `SH-${crypto.randomBytes(32).toString('hex').toUpperCase()}`,
      isActive: true,
      isBotOn: true,
      testMode: true,
    },
  ]);

  // Initialize isolated bot flow texts for this store
  const flowEntries = Object.entries(DEFAULT_BOT_SETTINGS);
  await db.insert(botFlows).values(
    flowEntries.map(([step, messageTemplateAr]) => ({
      storeId,
      step,
      messageTemplateAr,
      buttonsJson: [],
    })),
  );
}

export async function generateNextOrderNumber(): Promise<string> {
  const res = await db.execute(sql`SELECT COALESCE(MAX(id), 0) + 1001 AS next_num FROM orders`);
  const nextNum = Number((res.rows[0] as { next_num?: string | number })?.next_num || 1001);
  return `WS-${nextNum}`;
}

export async function verifyStoreHasProducts(storeId: number): Promise<boolean> {
  const [{ value }] = await db
    .select({ value: count() })
    .from(products)
    .where(and(eq(products.storeId, storeId), eq(products.isActive, true)));
  return Number(value) > 0;
}

let demoTrackBurgerPromise: Promise<typeof stores.$inferSelect | null> | null = null;

export async function ensureDemoTrackBurgerStore(): Promise<typeof stores.$inferSelect | null> {
  if (demoTrackBurgerPromise) return demoTrackBurgerPromise;

  demoTrackBurgerPromise = (async () => {
    const existingList = await db
      .select()
      .from(stores)
      .where(or(eq(stores.storeCode, 'STR-001'), eq(stores.name, 'تراك برجر')))
      .orderBy(asc(stores.id))
      .limit(1);

    let store = existingList[0] || null;
    const demoPhone = '967771303316';
    const restaurantCover =
      getCategoriesForStoreType('restaurant')[0]?.imageUrl || '';

    if (!store) {
      const storeCode = await generateNextStoreCode();
      const slug = storeCode.toLowerCase();
      const [inserted] = await db
        .insert(stores)
        .values({
          storeCode,
          slug,
          storeType: 'restaurant',
          name: 'تراك برجر',
          description: 'متجر تراك برجر — برجر طازج وشاورما',
          logoUrl: '',
          coverUrl: restaurantCover,
          ownerPhone: demoPhone,
          phone: demoPhone,
          whatsapp: demoPhone,
          notifyWhatsappPhone: demoPhone,
          notifySmsPhone: demoPhone,
          deliveryFee: '0',
          minOrder: '0',
          deliveryTimeText: '30 دقيقة',
          isOpen: true,
          emergencyLocked: false,
          status: 'active',
          testMode: true,
        })
        .returning();
      store = inserted;
    } else if (store.status !== 'active' || store.emergencyLocked) {
      const [updated] = await db
        .update(stores)
        .set({ status: 'active', emergencyLocked: false, isOpen: true })
        .where(eq(stores.id, store.id))
        .returning();
      store = updated || store;
    }

    // Ensure merchant owner "سهيل" exists for this store
    const existingOwner = await db
      .select()
      .from(merchantAccounts)
      .where(and(eq(merchantAccounts.storeId, store.id), eq(merchantAccounts.role, 'owner')))
      .limit(1);

    if (existingOwner.length === 0) {
      await db
        .insert(merchantAccounts)
        .values({
          storeId: store.id,
          role: 'owner',
          approvalStatus: 'approved',
          name: 'سهيل',
          phone: demoPhone,
          email: '',
          username: store.storeCode,
          passwordHash: '',
          mustChangePassword: false,
          twoFactorEnabled: true,
          isActive: true,
        })
        .onConflictDoNothing();
    }

    // Ensure category "برجر" exists
    const existingCats = await db
      .select()
      .from(categories)
      .where(and(eq(categories.storeId, store.id), eq(categories.name, 'برجر')))
      .limit(1);

    let burgerCat = existingCats[0] || null;
    if (!burgerCat) {
      const [insertedCat] = await db
        .insert(categories)
        .values({
          storeId: store.id,
          parentId: null,
          level: 1,
          name: 'برجر',
          emoji: '🍔',
          colorHex: '#075E54',
          bgHex: '#F0F2F5',
          imageUrl: restaurantCover,
          sortOrder: 1,
          isActive: true,
        })
        .returning();
      burgerCat = insertedCat;
    }

    // Ensure products "تراك برجر" (2000) and "شاورما" (850) exist
    const existingProds = await db
      .select()
      .from(products)
      .where(eq(products.storeId, store.id))
      .orderBy(desc(products.id));

    const hasTrackBurger = existingProds.some((p) => p.name.trim() === 'تراك برجر');
    const hasShawarma = existingProds.some((p) => p.name.trim() === 'شاورما');

    if (!hasTrackBurger) {
      await db.insert(products).values({
        storeId: store.id,
        categoryId: burgerCat.id,
        templateId: null,
        name: 'تراك برجر',
        emoji: '🍔',
        description: 'برجر تراك المميز طازج وساخن',
        price: '2000',
        oldPrice: null,
        costPrice: '0',
        imageUrl: restaurantCover,
        thumbUrl: restaurantCover,
        isFeatured: true,
        isActive: true,
      });
    }

    if (!hasShawarma) {
      await db.insert(products).values({
        storeId: store.id,
        categoryId: burgerCat.id,
        templateId: null,
        name: 'شاورما',
        emoji: '🌯',
        description: 'شاورما طازجة بتتبيلة خاصة',
        price: '850',
        oldPrice: null,
        costPrice: '0',
        imageUrl: restaurantCover,
        thumbUrl: restaurantCover,
        isFeatured: false,
        isActive: true,
      });
    }

    // Ensure bot channels & flows exist for WhatsApp ordering/bot
    await db
      .insert(botChannels)
      .values([
        {
          storeId: store.id,
          channel: 'whatsapp',
          webhookVerifyToken: `SH-${crypto.randomBytes(32).toString('hex').toUpperCase()}`,
          isActive: true,
          isBotOn: true,
          testMode: true,
        },
        {
          storeId: store.id,
          channel: 'instagram',
          webhookVerifyToken: `SH-${crypto.randomBytes(32).toString('hex').toUpperCase()}`,
          isActive: true,
          isBotOn: true,
          testMode: true,
        },
        {
          storeId: store.id,
          channel: 'messenger',
          webhookVerifyToken: `SH-${crypto.randomBytes(32).toString('hex').toUpperCase()}`,
          isActive: true,
          isBotOn: true,
          testMode: true,
        },
      ])
      .onConflictDoNothing();

    const flowEntries = Object.entries(DEFAULT_BOT_SETTINGS);
    await db
      .insert(botFlows)
      .values(
        flowEntries.map(([step, messageTemplateAr]) => ({
          storeId: store.id,
          step,
          messageTemplateAr,
          buttonsJson: [],
        })),
      )
      .onConflictDoNothing();

    return store;
  })().catch((err) => {
    demoTrackBurgerPromise = null;
    console.warn('Demo Track Burger seed warning:', (err as Error)?.message || err);
    return null;
  });

  return demoTrackBurgerPromise;
}
