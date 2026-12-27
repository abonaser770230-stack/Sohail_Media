import { and, desc, eq } from 'drizzle-orm';
import { db, pool } from '../db/index.ts';
import {
  notifications,
  orders,
  type CartItemJson,
} from '../db/schema.ts';
import { createOrderTransaction } from './orderService.ts';
import { computeAdenOpenStatus, formatYER, ORDER_STATUS_META } from '../shared/catalogData.ts';
import { buildWhatsAppUrl, normalizeYemenPhone, PAYMENT_METHODS } from '../shared/whatsappConfig.ts';
import { enqueueBotTask } from './botQueue.ts';
import { matchYemeniDialectIntent } from './yemeniIntent.ts';

interface SafeBotStore {
  id: number;
  name: string;
  status: string;
  emergencyLocked: boolean;
  botEnabled: boolean;
  whatsapp: string;
  phone: string;
  openingTime: string;
  closingTime: string;
  isOpen: boolean;
  coverUrl: string;
  logoUrl: string;
  address: string;
  deliveryFee: string;
  walletNumber: string;
  walletNumbersJson: Record<string, string>;
}

interface SafeBotProduct {
  id: number;
  storeId: number;
  categoryId: number;
  name: string;
  emoji: string;
  description: string;
  price: string;
  costPrice: string;
  unitName: string;
  imageUrl: string;
  thumbUrl: string;
  isActive: boolean;
}

interface SafeBotCategory {
  id: number;
  storeId: number;
  name: string;
  emoji: string;
  imageUrl: string;
  sortOrder: number;
  isActive: boolean;
}

interface SafeBotCustomer {
  id: number;
  storeId: number;
  channel: string;
  externalId: string;
  name: string;
  phone: string;
  address: string;
  currentStep: string;
  stepDataJson: Record<string, unknown>;
  cartJson: CartItemJson[];
}

const inMemoryBotCustomerStore = new Map<string, SafeBotCustomer>();

async function getTableColumnsSet(tableName: string): Promise<Set<string>> {
  const res = await pool.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
    [tableName],
  );
  return new Set(res.rows.map((r: { column_name: string }) => r.column_name));
}

async function tableExistsInPublic(tableName: string): Promise<boolean> {
  const res = await pool.query(`SELECT to_regclass($1) AS tbl`, [`public.${tableName}`]);
  return Boolean(res.rows?.[0]?.tbl);
}

async function loadStoreSafeForBot(storeId: number): Promise<SafeBotStore | null> {
  const cols = await getTableColumnsSet('stores');
  if (!cols.has('id') || !cols.has('name')) return null;

  const pickCols = [
    'id',
    'name',
    'status',
    'emergency_locked',
    'bot_enabled',
    'whatsapp',
    'phone',
    'opening_time',
    'closing_time',
    'is_open',
    'cover_url',
    'logo_url',
    'address',
    'delivery_fee',
    'wallet_number',
    'wallet_numbers_json',
  ].filter((c) => cols.has(c));

  const res = await pool.query(
    `SELECT ${pickCols.join(', ')} FROM public.stores WHERE id = $1 LIMIT 1`,
    [storeId],
  );
  const r = res.rows?.[0] as Record<string, unknown> | undefined;
  if (!r) return null;

  return {
    id: Number(r.id),
    name: String(r.name || ''),
    status: cols.has('status') && r.status ? String(r.status) : 'active',
    emergencyLocked: cols.has('emergency_locked') ? Boolean(r.emergency_locked) : false,
    botEnabled: cols.has('bot_enabled') && r.bot_enabled !== undefined ? Boolean(r.bot_enabled) : true,
    whatsapp: cols.has('whatsapp') && r.whatsapp ? String(r.whatsapp) : '',
    phone: cols.has('phone') && r.phone ? String(r.phone) : '',
    openingTime: cols.has('opening_time') && r.opening_time ? String(r.opening_time) : '08:00 صباحاً',
    closingTime: cols.has('closing_time') && r.closing_time ? String(r.closing_time) : '11:30 مساءً',
    isOpen: cols.has('is_open') && r.is_open !== undefined ? Boolean(r.is_open) : true,
    coverUrl: cols.has('cover_url') && r.cover_url ? String(r.cover_url) : '',
    logoUrl: cols.has('logo_url') && r.logo_url ? String(r.logo_url) : '',
    address: cols.has('address') && r.address ? String(r.address) : '',
    deliveryFee: cols.has('delivery_fee') && r.delivery_fee !== null && r.delivery_fee !== undefined ? String(r.delivery_fee) : '0',
    walletNumber: cols.has('wallet_number') && r.wallet_number ? String(r.wallet_number) : '',
    walletNumbersJson:
      cols.has('wallet_numbers_json') && r.wallet_numbers_json && typeof r.wallet_numbers_json === 'object'
        ? (r.wallet_numbers_json as Record<string, string>)
        : {},
  };
}

async function loadProductsSafeForBot(storeId: number): Promise<SafeBotProduct[]> {
  const cols = await getTableColumnsSet('products');
  if (!cols.has('id') || !cols.has('name')) return [];
  const pickCols = [
    'id',
    'store_id',
    'category_id',
    'name',
    'emoji',
    'description',
    'price',
    'cost_price',
    'unit_name',
    'unit',
    'image_url',
    'thumb_url',
    'is_active',
  ].filter((c) => cols.has(c));

  const whereParts = [cols.has('store_id') ? 'store_id = $1' : '1=1'];
  if (cols.has('is_active')) whereParts.push('COALESCE(is_active, TRUE) = TRUE');
  const params = cols.has('store_id') ? [storeId] : [];
  const res = await pool.query(
    `SELECT ${pickCols.join(', ')} FROM public.products WHERE ${whereParts.join(' AND ')} ORDER BY id`,
    params,
  );
  return res.rows.map((r: Record<string, unknown>) => ({
    id: Number(r.id),
    storeId: cols.has('store_id') ? Number(r.store_id) : storeId,
    categoryId: cols.has('category_id') ? Number(r.category_id || 0) : 0,
    name: String(r.name || ''),
    emoji: cols.has('emoji') && r.emoji ? String(r.emoji) : '📦',
    description: cols.has('description') && r.description ? String(r.description) : '',
    price: r.price !== null && r.price !== undefined ? String(r.price) : '0',
    costPrice: cols.has('cost_price') && r.cost_price !== null && r.cost_price !== undefined ? String(r.cost_price) : '0',
    unitName:
      (cols.has('unit_name') && r.unit_name ? String(r.unit_name) : '') ||
      (cols.has('unit') && r.unit ? String(r.unit) : '') ||
      'حبة',
    imageUrl: cols.has('image_url') && r.image_url ? String(r.image_url) : '',
    thumbUrl: cols.has('thumb_url') && r.thumb_url ? String(r.thumb_url) : '',
    isActive: cols.has('is_active') && r.is_active !== undefined ? Boolean(r.is_active) : true,
  }));
}

async function loadCategoriesSafeForBot(storeId: number): Promise<SafeBotCategory[]> {
  const cols = await getTableColumnsSet('categories');
  if (!cols.has('id') || !cols.has('name')) return [];
  const pickCols = ['id', 'store_id', 'name', 'emoji', 'image_url', 'sort_order', 'is_active'].filter((c) =>
    cols.has(c),
  );
  const whereParts = [cols.has('store_id') ? 'store_id = $1' : '1=1'];
  if (cols.has('is_active')) whereParts.push('COALESCE(is_active, TRUE) = TRUE');
  const orderBy = cols.has('sort_order') ? 'sort_order, id' : 'id';
  const params = cols.has('store_id') ? [storeId] : [];
  const res = await pool.query(
    `SELECT ${pickCols.join(', ')} FROM public.categories WHERE ${whereParts.join(' AND ')} ORDER BY ${orderBy}`,
    params,
  );
  return res.rows.map((r: Record<string, unknown>) => ({
    id: Number(r.id),
    storeId: cols.has('store_id') ? Number(r.store_id) : storeId,
    name: String(r.name || ''),
    emoji: cols.has('emoji') && r.emoji ? String(r.emoji) : '🛒',
    imageUrl: cols.has('image_url') && r.image_url ? String(r.image_url) : '',
    sortOrder: cols.has('sort_order') && r.sort_order !== null ? Number(r.sort_order) : 0,
    isActive: cols.has('is_active') && r.is_active !== undefined ? Boolean(r.is_active) : true,
  }));
}

export type BotChannelType = 'whatsapp' | 'instagram' | 'messenger' | 'web';

export interface BotActionButton {
  id: string;
  title: string;
  colorHex?: string;
  bgHex?: string;
}

export interface BotProductCard {
  id: number;
  name: string;
  emoji: string;
  price: number;
  priceFormatted: string;
  unitName: string;
  imageUrl: string;
  description: string;
  hasVariants?: boolean;
}

export interface BotCartLine {
  lineKey: string;
  productId: number;
  variantId?: number | null;
  variantLabel?: string;
  name: string;
  emoji: string;
  price: number;
  unitName: string;
  quantity: number;
  lineTotal: number;
  lineTotalFormatted: string;
}

export interface BotResponse {
  text: string;
  storeImageUrl?: string;
  buttons: BotActionButton[];
  navButtons: BotActionButton[];
  products?: BotProductCard[];
  cartItems?: BotCartLine[];
  listTitle?: string;
  whatsappDirectUrl?: string;
  allowReceiptUpload?: boolean;
  allowLocationShare?: boolean;
  cartCount: number;
  cartTotal: number;
  step: string;
  orderNumber?: string;
}

function normalizeArabicText(raw: string): string {
  const eastern = '٠١٢٣٤٥٦٧٨٩';
  let out = raw.trim();
  for (let i = 0; i < eastern.length; i++) {
    out = out.replaceAll(eastern[i], String(i));
  }
  out = out.replace(/[\uFE0F\u20E3]/g, '').trim();
  return out;
}

function isGreetingMessage(raw: string): boolean {
  const clean = normalizeArabicText(raw)
    .toLowerCase()
    .replace(/[ًٌٍَُِّْ!.,؟?]/g, '')
    .trim();
  if (!clean) return false;
  const greetings = [
    'مرحبا',
    'اهلا',
    'أهلا',
    'السلام',
    'السلام عليكم',
    'سلام',
    'هلا',
    'hi',
    'hello',
    'start',
    'ابدأ',
    'ابدا',
  ];
  return greetings.some((g) => clean === g || clean.startsWith(`${g} `));
}

function kuraimiNavBar(cartCount: number): BotActionButton[] {
  return [
    { id: 'go_home', title: '🏠 الرئيسية' },
    { id: 'go_back', title: '🔙 رجوع' },
    { id: 'open_cart', title: `🛒 السلة${cartCount > 0 ? ` (${cartCount})` : ''}` },
  ];
}

function computeCartTotals(cart: CartItemJson[]) {
  const count = cart.reduce((sum, i) => sum + i.quantity, 0);
  const subtotal = cart.reduce((sum, i) => sum + i.price * i.quantity, 0);
  return { count, subtotal };
}

export async function handleIncomingMessage(
  channel: BotChannelType,
  storeId: number,
  externalId: string,
  messageText: string,
  actionId?: string,
): Promise<BotResponse> {
  const customerKey = `${storeId}:${channel}:${externalId}`;
  return enqueueBotTask(customerKey, () =>
    processIncomingMessageInternal(channel, storeId, externalId, messageText, actionId),
  );
}

async function processIncomingMessageInternal(
  channel: BotChannelType,
  storeId: number,
  externalId: string,
  messageText: string,
  actionId?: string,
): Promise<BotResponse> {
  const store = await loadStoreSafeForBot(storeId);
  if (!store || store.status === 'suspended' || store.emergencyLocked) {
    return {
      text: store?.emergencyLocked
        ? 'هذا المتجر مقفل مؤقتاً من الإدارة 🔒.'
        : 'عذراً، هذا المتجر غير متوفر حالياً.',
      buttons: [],
      navButtons: [],
      cartCount: 0,
      cartTotal: 0,
      step: 'locked',
    };
  }

  if (store.botEnabled === false && channel !== 'web') {
    return {
      text: `أهلاً بك في ${store.name}، بوت المواقع متوقف حالياً. يمكنك الطلب عبر صفحة المتجر أو التواصل مع التاجر مباشرة: ${store.whatsapp || store.phone}`,
      buttons: [],
      navButtons: [],
      whatsappDirectUrl: store.whatsapp ? buildWhatsAppUrl(store.whatsapp) : undefined,
      cartCount: 0,
      cartTotal: 0,
      step: 'paused',
    };
  }

  if (channel !== 'web' && (await tableExistsInPublic('bot_channels'))) {
    try {
      const chanRes = await pool.query(
        `SELECT is_active, is_bot_on FROM public.bot_channels WHERE store_id = $1 AND channel = $2 LIMIT 1`,
        [store.id, channel],
      );
      const chanConfig = chanRes.rows?.[0] as { is_active?: boolean; is_bot_on?: boolean } | undefined;
      if (chanConfig && (!chanConfig.is_active || !chanConfig.is_bot_on)) {
        return {
          text: `أهلاً بك في ${store.name}، البوت متوقف مؤقتاً. تواصل مباشرة مع التاجر: ${store.whatsapp || store.phone}`,
          buttons: [],
          navButtons: kuraimiNavBar(0),
          whatsappDirectUrl: store.whatsapp ? buildWhatsAppUrl(store.whatsapp) : undefined,
          cartCount: 0,
          cartTotal: 0,
          step: 'paused',
        };
      }
    } catch {
      // Ignore optional bot_channels differences
    }
  }

  const openState = computeAdenOpenStatus(store.openingTime, store.closingTime, store.isOpen);

  const hasCustomersTable = await tableExistsInPublic('customers');
  const memKey = `${store.id}:${channel}:${externalId}`;
  let customer: SafeBotCustomer;

  if (hasCustomersTable) {
    const custRes = await pool.query(
      `SELECT id, store_id, channel, external_id, name, phone, address, current_step, step_data_json, cart_json
       FROM public.customers
       WHERE store_id = $1 AND channel = $2 AND external_id = $3
       LIMIT 1`,
      [store.id, channel, externalId],
    );
    let row = custRes.rows?.[0] as Record<string, unknown> | undefined;
    if (!row) {
      const defaultPhone = channel === 'whatsapp' && /^\d{7,15}$/.test(externalId) ? externalId : '';
      const insRes = await pool.query(
        `INSERT INTO public.customers (store_id, channel, external_id, name, phone, address, current_step, step_data_json, cart_json)
         VALUES ($1, $2, $3, '', $4, '', 'main_menu', $5::jsonb, $6::jsonb)
         RETURNING id, store_id, channel, external_id, name, phone, address, current_step, step_data_json, cart_json`,
        [store.id, channel, externalId, defaultPhone, JSON.stringify({ history: [] }), JSON.stringify([])],
      );
      row = insRes.rows[0] as Record<string, unknown> | undefined;
    }
    const safeRow = row || {
      id: Date.now(),
      store_id: store.id,
      channel,
      external_id: externalId,
      name: '',
      phone: '',
      address: '',
      current_step: 'main_menu',
      step_data_json: { history: [] },
      cart_json: [],
    };
    customer = {
      id: Number(safeRow.id),
      storeId: Number(safeRow.store_id),
      channel: String(safeRow.channel),
      externalId: String(safeRow.external_id),
      name: String(safeRow.name || ''),
      phone: String(safeRow.phone || ''),
      address: String(safeRow.address || ''),
      currentStep: String(safeRow.current_step || 'main_menu'),
      stepDataJson: (safeRow.step_data_json || {}) as Record<string, unknown>,
      cartJson: Array.isArray(safeRow.cart_json) ? (safeRow.cart_json as CartItemJson[]) : [],
    };
  } else {
    const existingMem = inMemoryBotCustomerStore.get(memKey);
    if (existingMem) {
      customer = existingMem;
    } else {
      customer = {
        id: Date.now(),
        storeId: store.id,
        channel,
        externalId,
        name: '',
        phone: channel === 'whatsapp' && /^\d{7,15}$/.test(externalId) ? externalId : '',
        address: '',
        currentStep: 'main_menu',
        stepDataJson: { history: [] },
        cartJson: [],
      };
      inMemoryBotCustomerStore.set(memKey, customer);
    }
  }

  const cart: CartItemJson[] = Array.isArray(customer.cartJson) ? customer.cartJson : [];
  const stepData = (customer.stepDataJson || {}) as Record<string, unknown>;
  const historyStack: string[] = Array.isArray(stepData.history)
    ? (stepData.history as string[])
    : [];
  const input = (actionId || messageText || '').trim();
  const textRaw = (messageText || '').trim();
  const normalizedNum = normalizeArabicText(actionId || textRaw);
  const { count: cartCount, subtotal: cartSubtotal } = computeCartTotals(cart);

  const saveCustomerState = async (
    nextStep: string,
    nextCart: CartItemJson[] = cart,
    nextData: Record<string, unknown> = stepData,
    extraFields: { name?: string; phone?: string; address?: string } = {},
  ) => {
    if (!hasCustomersTable) {
      customer.currentStep = nextStep;
      customer.cartJson = nextCart;
      customer.stepDataJson = nextData;
      if (extraFields.name !== undefined) customer.name = extraFields.name;
      if (extraFields.phone !== undefined) customer.phone = extraFields.phone;
      if (extraFields.address !== undefined) customer.address = extraFields.address;
      inMemoryBotCustomerStore.set(memKey, customer);
      return;
    }
    const sets: string[] = [
      'current_step = $1',
      'cart_json = $2::jsonb',
      'step_data_json = $3::jsonb',
      'updated_at = NOW()',
    ];
    const params: unknown[] = [nextStep, JSON.stringify(nextCart), JSON.stringify(nextData)];
    if (extraFields.name !== undefined) {
      params.push(extraFields.name);
      sets.push(`name = $${params.length}`);
    }
    if (extraFields.phone !== undefined) {
      params.push(extraFields.phone);
      sets.push(`phone = $${params.length}`);
    }
    if (extraFields.address !== undefined) {
      params.push(extraFields.address);
      sets.push(`address = $${params.length}`);
    }
    params.push(customer.id);
    await pool.query(
      `UPDATE public.customers SET ${sets.join(', ')} WHERE id = $${params.length}`,
      params,
    );
  };

  const hasVariantsTbl = await tableExistsInPublic('product_variants');
  const [rawProducts, storeVariantRows] = await Promise.all([
    loadProductsSafeForBot(store.id),
    hasVariantsTbl
      ? pool.query(
          `SELECT id, product_id, label, price, attributes_json FROM public.product_variants WHERE store_id = $1 AND is_active = TRUE ORDER BY id`,
          [store.id],
        ).then((r) => r.rows.map((v: Record<string, unknown>) => ({
          id: Number(v.id), productId: Number(v.product_id), label: String(v.label || ''),
          price: String(v.price || '0'),
          attributesJson: v.attributes_json && typeof v.attributes_json === 'object' ? v.attributes_json as Record<string, string> : {},
        }))).catch(() => [] as Array<{ id: number; productId: number; label: string; price: string; attributesJson: Record<string, string> }>)
      : Promise.resolve([] as Array<{ id: number; productId: number; label: string; price: string; attributesJson: Record<string, string> }>),
  ]);
  const varsByProdId = new Map<number, typeof storeVariantRows>();
  for (const v of storeVariantRows) {
    const list = varsByProdId.get(v.productId) || [];
    list.push(v);
    varsByProdId.set(v.productId, list);
  }
  const cartLineKey = (item: Pick<CartItemJson, 'productId' | 'variantId'>) =>
    `${item.productId}_${item.variantId || 0}`;

  const pricedProducts = rawProducts
    .filter((p) => {
      const pVars = varsByProdId.get(p.id) || [];
      return Number(p.price || 0) > 0 || pVars.some((v) => Number(v.price || 0) > 0);
    })
    .map((p) => {
      const pVars = varsByProdId.get(p.id) || [];
      const hasVariants = pVars.length > 0;
      const minVarPrice = hasVariants
        ? pVars.reduce((m, v) => Math.min(m, Number(v.price || 0)), Number(pVars[0].price || 0))
        : 0;
      const effectivePrice = Number(p.price || 0) > 0 ? Number(p.price) : minVarPrice;
      return { ...p, price: String(effectivePrice), unitName: p.unitName || 'حبة', hasVariants };
    });

  const nonEmptyCategoryIds = new Set(pricedProducts.map((p) => p.categoryId));
  const rawCats = await loadCategoriesSafeForBot(store.id);
  const storeCats = rawCats.filter((c) => nonEmptyCategoryIds.has(c.id));

  const storeHeroImage = store.coverUrl || store.logoUrl || storeCats[0]?.imageUrl || '';

  const renderMainMenu = async (): Promise<BotResponse> => {
    await saveCustomerState('main_menu', cart, { ...stepData, history: [] });
    const statusLine = openState.isOpenNow
      ? `🟢 مفتوح الآن (${openState.openingLabel} - ${openState.closingLabel})`
      : `🔴 ${openState.closedBannerText}`;
    const utilStart = storeCats.length + 1;
    const catButtons: BotActionButton[] = storeCats.map((c, idx) => ({
      id: `cat_${c.id}`,
      title: `${idx + 1}. ${c.emoji} ${c.name}`,
    }));
    const utilButtons: BotActionButton[] = [
      { id: 'menu_track', title: `${utilStart}. 📦 تتبع طلبك` },
      { id: 'menu_payment', title: `${utilStart + 1}. 💳 طرق الدفع والمحافظ` },
      { id: 'menu_contact', title: `${utilStart + 2}. 📞 تواصل مع التاجر` },
    ];
    const catLines = storeCats.map((c, idx) => `${idx + 1}. ${c.emoji} ${c.name}`).join('\n');
    const utilLines = [
      `${utilStart}. 📦 تتبع طلبك`,
      `${utilStart + 1}. 💳 طرق الدفع والمحافظ`,
      `${utilStart + 2}. 📞 تواصل مع التاجر`,
    ].join('\n');
    const listBody = catLines ? `${catLines}\n${utilLines}` : utilLines;
    return {
      text: `أهلاً بك في ${store.name}\n${statusLine}\n${store.address ? `📍 ${store.address}\n` : ''}\n${listBody}\n\nأرسل الرقم المطلوب أو اكتب طلبك بالعامي (مثل: اشتي مندي، اشتي شاورما صاروخ) 👇`,
      storeImageUrl: storeHeroImage,
      listTitle: store.name,
      buttons: [...catButtons, ...utilButtons],
      navButtons: kuraimiNavBar(cartCount),
      cartCount,
      cartTotal: cartSubtotal,
      step: 'main_menu',
    };
  };

  const renderCategoryView = async (
    cat: (typeof storeCats)[number],
    nextHist: string[],
  ): Promise<BotResponse> => {
    const catProds = pricedProducts.filter((p) => p.categoryId === cat.id);
    await saveCustomerState(`cat_${cat.id}`, cart, { ...stepData, history: nextHist });

    if (catProds.length === 0) {
      return {
        text: `${cat.emoji} قسم ${cat.name} في ${store.name}\nلا توجد أصناف مسعرة متوفرة في هذا القسم حالياً.`,
        buttons: [],
        navButtons: kuraimiNavBar(cartCount),
        cartCount,
        cartTotal: cartSubtotal,
        step: `cat_${cat.id}`,
      };
    }

    const itemLines = catProds
      .map((p, idx) => {
        const unit = p.unitName || 'حبة';
        return `${idx + 1}. ${p.emoji || '📦'} ${p.name} — ${formatYER(p.price)} / ${unit}`;
      })
      .join('\n');

    return {
      text: `${cat.emoji} ${cat.name}\n${itemLines}\n\nأرسل رقم الصنف للإضافة إلى السلة أو اضغط "أضف للسلة":`,
      products: catProds.map((p, idx) => ({
        id: p.id,
        name: `${idx + 1}. ${p.name}`,
        emoji: p.emoji || '📦',
        price: Number(p.price),
        priceFormatted: `${formatYER(p.price)} / ${p.unitName || 'حبة'}`,
        unitName: p.unitName || 'حبة',
        imageUrl: p.thumbUrl || p.imageUrl || '',
        description: p.description || '',
        hasVariants: Boolean(p.hasVariants),
      })),
      buttons: [],
      navButtons: kuraimiNavBar(cartCount),
      cartCount,
      cartTotal: cartSubtotal,
      step: `cat_${cat.id}`,
    };
  };

  const renderCart = async (nextHistory = historyStack, currentCart = cart): Promise<BotResponse> => {
    const totals = computeCartTotals(currentCart);
    await saveCustomerState('cart_view', currentCart, { ...stepData, history: nextHistory });
    if (currentCart.length === 0) {
      return {
        text: 'سلتك فارغة حالياً 🛒\nتصفح الأقسام وأضف المنتجات التي تريدها.',
        buttons: [{ id: 'go_home', title: '📋 عرض الأقسام' }],
        navButtons: kuraimiNavBar(0),
        cartItems: [],
        cartCount: 0,
        cartTotal: 0,
        step: 'cart_view',
      };
    }

    const lines = currentCart
      .map((item, idx) => {
        const unit = item.unitName || 'حبة';
        const vText = item.variantLabel ? ` (${item.variantLabel})` : '';
        return `${idx + 1}. ${item.emoji} ${item.name}${vText} × ${item.quantity} ${unit} = ${formatYER(item.price * item.quantity)}`;
      })
      .join('\n');
    const deliveryFee = Number(store.deliveryFee || 0);
    const grandTotal = totals.subtotal + deliveryFee;

    return {
      text: `🛒 محتويات سلتك في ${store.name}:\n\n${lines}\n\nالمجموع الفرعي: ${formatYER(totals.subtotal)}\nرسوم التوصيل (من المتجر مباشرة): ${formatYER(deliveryFee)}\n💰 الإجمالي: ${formatYER(grandTotal)}`,
      cartItems: currentCart.map((item) => ({
        lineKey: cartLineKey(item),
        productId: item.productId,
        variantId: item.variantId ?? null,
        variantLabel: item.variantLabel || '',
        name: item.name,
        emoji: item.emoji,
        price: item.price,
        unitName: item.unitName || 'حبة',
        quantity: item.quantity,
        lineTotal: item.price * item.quantity,
        lineTotalFormatted: formatYER(item.price * item.quantity),
      })),
      buttons: [
        { id: 'checkout_start', title: '✅ تأكيد الطلب وإدخال البيانات' },
        { id: 'clear_cart', title: '🗑️ تفريغ السلة' },
      ],
      navButtons: kuraimiNavBar(totals.count),
      cartCount: totals.count,
      cartTotal: totals.subtotal,
      step: 'cart_view',
    };
  };

  // Helper: render a step-by-step attribute picker prompt for a product with variants
  const getOrderedAttrNames = (pVars: typeof storeVariantRows): string[] => {
    const names: string[] = [];
    for (const v of pVars) {
      const obj = (v.attributesJson || {}) as Record<string, string>;
      for (const k of Object.keys(obj)) {
        if (obj[k] && !names.includes(k)) names.push(k);
      }
    }
    return names;
  };

  const renderVariantStep = async (
    prod: (typeof pricedProducts)[number],
    pVars: typeof storeVariantRows,
    attrIndex: number,
    selectedAttrs: Record<string, string>,
    pendingQty: number,
    nextHist: string[],
  ): Promise<BotResponse> => {
    const attrNames = getOrderedAttrNames(pVars);
    const currentAttr = attrNames[attrIndex];
    if (!currentAttr) {
      return renderMainMenu();
    }

    // Match variants against previously chosen attributes
    const matchingSoFar = pVars.filter((v) => {
      const obj = (v.attributesJson || {}) as Record<string, string>;
      return attrNames.slice(0, attrIndex).every((prevName) => {
        const chosen = selectedAttrs[prevName];
        return !chosen || obj[prevName] === chosen;
      });
    });

    const uniqueValues: Array<{ val: string }> = [];
    const seen = new Set<string>();
    for (const v of matchingSoFar) {
      const obj = (v.attributesJson || {}) as Record<string, string>;
      const val = obj[currentAttr];
      if (!val) continue;
      if (!seen.has(val)) {
        seen.add(val);
        uniqueValues.push({ val });
      }
    }

    const stepId = `var_pick_${prod.id}_${attrIndex}`;
    await saveCustomerState(stepId, cart, {
      ...stepData,
      history: nextHist,
      varProductId: prod.id,
      varAttrIndex: attrIndex,
      varSelectedAttrs: selectedAttrs,
      varPendingQty: pendingQty,
      varAttrValues: uniqueValues.map((u) => u.val),
    });

    const chosenSummary = Object.entries(selectedAttrs)
      .filter(([, v]) => Boolean(v))
      .map(([k, v]) => `${k}: ${v}`)
      .join(' • ');
    const lines = uniqueValues
      .map((u, idx) => `${idx + 1}. ${u.val}`)
      .join('\n');

    return {
      text: `${prod.emoji || '📦'} ${prod.name}${chosenSummary ? `\nالاختيار الحالي: ${chosenSummary}` : ''}\n\nاختر ${currentAttr} (${attrIndex + 1}/${attrNames.length}):\n${lines}`,
      buttons: uniqueValues.map((u, idx) => ({
        id: `vsel_${prod.id}_${attrIndex}_${idx}`,
        title: `${idx + 1}. ${u.val}`,
      })),
      navButtons: kuraimiNavBar(cartCount),
      cartCount,
      cartTotal: cartSubtotal,
      step: stepId,
    };
  };

  // -------------------------------------------------------------------------
  // 🏠 الرئيسية / Greeting
  // -------------------------------------------------------------------------
  if (
    normalizedNum === '0' ||
    input === 'go_home' ||
    input === 'القائمة الرئيسية' ||
    isGreetingMessage(textRaw)
  ) {
    return renderMainMenu();
  }

  // -------------------------------------------------------------------------
  // 🔙 رجوع (1 step back)
  // -------------------------------------------------------------------------
  if (input === 'go_back' || textRaw === 'رجوع') {
    const prev = historyStack[historyStack.length - 1];
    const remaining = historyStack.slice(0, -1);
    if (!prev || prev === 'main_menu') {
      return renderMainMenu();
    }
    if (prev.startsWith('cat_')) {
      const catId = Number(prev.replace('cat_', ''));
      const cat = storeCats.find((c) => c.id === catId);
      if (cat) {
        return renderCategoryView(cat, remaining);
      }
    }
    if (prev === 'cart_view') {
      return renderCart(remaining);
    }
    if (prev === 'checkout_details' || prev === 'checkout_start') {
      await saveCustomerState('checkout_details', cart, { ...stepData, history: remaining });
      return {
        text: 'أرسل الآن اسمك + رقم جوالك + موقعك/عنوانك في رسالة واحدة (أو استخدم زر إرسال موقعي الحالي GPS):\nمثال: أحمد محمد - 771000000 - صنعاء شارع حدة',
        allowLocationShare: true,
        buttons: [],
        navButtons: kuraimiNavBar(cartCount),
        cartCount,
        cartTotal: cartSubtotal,
        step: 'checkout_details',
      };
    }
    if (prev === 'checkout_payment') {
      await saveCustomerState('checkout_payment', cart, { ...stepData, history: remaining });
      const methodButtons = PAYMENT_METHODS.map((m) => ({
        id: `pay_method_${m.id}`,
        title: m.isWallet ? `💳 ${m.label}` : `💵 ${m.label}`,
      }));
      const savedAddr = String(stepData.checkoutAddress || customer.address || '');
      return {
        text: `${savedAddr ? `📍 الموقع المسجل: ${savedAddr}\n` : ''}اختر طريقة الدفع المناسبة:`,
        buttons: methodButtons,
        navButtons: kuraimiNavBar(cartCount),
        cartCount,
        cartTotal: cartSubtotal,
        step: 'checkout_payment',
      };
    }
    if (prev.startsWith('var_pick_')) {
      const parts = prev.split('_');
      const vProdId = Number(parts[2]);
      const vAttrIdx = Number(parts[3] || 0);
      const vProd = pricedProducts.find((p) => p.id === vProdId);
      const pVars = varsByProdId.get(vProdId) || [];
      if (vProd && pVars.length > 0) {
        const attrNames = getOrderedAttrNames(pVars);
        const prevAttrs = { ...((stepData.varSelectedAttrs || {}) as Record<string, string>) };
        for (let i = vAttrIdx; i < attrNames.length; i++) {
          delete prevAttrs[attrNames[i]];
        }
        return renderVariantStep(
          vProd,
          pVars,
          vAttrIdx,
          prevAttrs,
          Number(stepData.varPendingQty || 1),
          remaining,
        );
      }
    }
    return renderMainMenu();
  }

  // -------------------------------------------------------------------------
  // 🛒 السلة
  // -------------------------------------------------------------------------
  if (input === 'open_cart' || textRaw === 'السلة') {
    const current = customer.currentStep || 'main_menu';
    const nextHist =
      current === 'cart_view' ? historyStack : [...historyStack.slice(-5), current];
    return renderCart(nextHist);
  }

  if (input === 'clear_cart') {
    await saveCustomerState('main_menu', [], { ...stepData, history: [] });
    return {
      text: 'تم تفريغ السلة بنجاح 🗑️\nاضغط 🏠 الرئيسية لتصفح الأقسام.',
      buttons: [],
      navButtons: kuraimiNavBar(0),
      cartCount: 0,
      cartTotal: 0,
      step: 'cart_view',
    };
  }

  // -------------------------------------------------------------------------
  // Closed store guard for browsing/ordering
  // -------------------------------------------------------------------------
  const numericChoice =
    !actionId && /^\d+$/.test(normalizedNum) ? Number(normalizedNum) : null;
  const isMenuNumericStep =
    customer.currentStep === 'main_menu' ||
    customer.currentStep === 'order_confirmed' ||
    customer.currentStep === 'payment_info' ||
    customer.currentStep === 'seller_handoff' ||
    customer.currentStep === 'track_result';
  const mainNumericUtility =
    numericChoice !== null && isMenuNumericStep
      ? numericChoice === storeCats.length + 1
        ? 'menu_track'
        : numericChoice === storeCats.length + 2
          ? 'menu_payment'
          : numericChoice === storeCats.length + 3
            ? 'menu_contact'
            : null
      : null;

  const allowWhileClosed =
    input === 'menu_track' ||
    input.startsWith('track_num_') ||
    input === 'menu_payment' ||
    input === 'menu_contact' ||
    mainNumericUtility !== null;

  if (!openState.isOpenNow && !allowWhileClosed) {
    return {
      text: `🔴 ${openState.closedBannerText}\nساعات العمل (توقيت عدن): ${openState.openingLabel} - ${openState.closingLabel}`,
      buttons: [
        { id: 'menu_track', title: '📦 تتبع طلبك' },
        { id: 'menu_contact', title: '📞 تواصل مع التاجر' },
      ],
      navButtons: kuraimiNavBar(cartCount),
      cartCount,
      cartTotal: cartSubtotal,
      step: 'closed',
    };
  }

  // In-chat Cart Quantity Controls (+ / - / حذف) — supports variant lineKeys (prodId_varId) and legacy prodId
  if (input.startsWith('qty_inc_')) {
    const rawKey = input.replace('qty_inc_', '');
    const nextCart = cart.map((item) => {
      const match = cartLineKey(item) === rawKey || String(item.productId) === rawKey;
      if (!match) return item;
      return { ...item, quantity: Math.min(999, item.quantity + 1) };
    });
    return renderCart(historyStack, nextCart);
  }

  if (input.startsWith('qty_dec_')) {
    const rawKey = input.replace('qty_dec_', '');
    const nextCart = cart
      .map((item) =>
        cartLineKey(item) === rawKey || String(item.productId) === rawKey
          ? { ...item, quantity: item.quantity - 1 }
          : item,
      )
      .filter((item) => item.quantity > 0);
    return renderCart(historyStack, nextCart);
  }

  if (input.startsWith('cart_remove_')) {
    const rawKey = input.replace('cart_remove_', '');
    const nextCart = cart.filter(
      (item) => cartLineKey(item) !== rawKey && String(item.productId) !== rawKey,
    );
    return renderCart(historyStack, nextCart);
  }

  // -------------------------------------------------------------------------
  // Kuraimi Numeric Selection (1-2-3 Categories, 1-2-3 Items inside Category)
  // -------------------------------------------------------------------------
  if (
    numericChoice !== null &&
    numericChoice >= 1 &&
    isMenuNumericStep &&
    numericChoice <= storeCats.length
  ) {
    const selectedCat = storeCats[numericChoice - 1];
    const nextHist = [...historyStack.slice(-5), 'main_menu'];
    return renderCategoryView(selectedCat, nextHist);
  }

  let numericSelectedProductId: number | null = null;
  if (
    numericChoice !== null &&
    numericChoice >= 1 &&
    customer.currentStep?.startsWith('cat_')
  ) {
    const activeCatId = Number(customer.currentStep.replace('cat_', ''));
    const catProds = pricedProducts.filter((p) => p.categoryId === activeCatId);
    if (numericChoice <= catProds.length) {
      numericSelectedProductId = catProds[numericChoice - 1].id;
    }
  }

  // -------------------------------------------------------------------------
  // Category Selection (cat_<id>)
  // -------------------------------------------------------------------------
  if (input.startsWith('cat_')) {
    const catId = Number(input.replace('cat_', ''));
    const cat = storeCats.find((c) => c.id === catId);
    if (!cat) {
      return renderMainMenu();
    }

    const nextHist = [...historyStack.slice(-5), 'main_menu'];
    return renderCategoryView(cat, nextHist);
  }

  // -------------------------------------------------------------------------
  // Step-by-step Variant Selection inside Bot (vsel_<prodId>_<attrIdx>_<valIdx> or numeric)
  // -------------------------------------------------------------------------
  let matchedVarSelect: { prodId: number; attrIdx: number; valIdx: number } | null = null;
  if (input.startsWith('vsel_')) {
    const m = /^vsel_(\d+)_(\d+)_(\d+)$/.exec(input);
    if (m) {
      matchedVarSelect = { prodId: Number(m[1]), attrIdx: Number(m[2]), valIdx: Number(m[3]) };
    }
  } else if (numericChoice !== null && numericChoice >= 1 && customer.currentStep?.startsWith('var_pick_')) {
    const parts = customer.currentStep.split('_');
    matchedVarSelect = { prodId: Number(parts[2]), attrIdx: Number(parts[3] || 0), valIdx: numericChoice - 1 };
  }

  if (matchedVarSelect) {
    const prod = pricedProducts.find((p) => p.id === matchedVarSelect!.prodId);
    const pVars = varsByProdId.get(matchedVarSelect.prodId) || [];
    const attrNames = getOrderedAttrNames(pVars);
    const currentAttr = attrNames[matchedVarSelect.attrIdx];
    const offeredVals = Array.isArray(stepData.varAttrValues)
      ? (stepData.varAttrValues as string[])
      : [];
    const pickedValue = offeredVals[matchedVarSelect.valIdx];
    if (!prod || !currentAttr || !pickedValue) {
      return renderMainMenu();
    }

    const updatedAttrs: Record<string, string> = {
      ...((stepData.varSelectedAttrs || {}) as Record<string, string>),
      [currentAttr]: pickedValue,
    };
    const pendingQty = Math.max(1, Number(stepData.varPendingQty || 1));

    // If more attributes remain, advance 1 step with history pushed
    if (matchedVarSelect.attrIdx + 1 < attrNames.length) {
      const nextHist = [...historyStack.slice(-5), customer.currentStep];
      return renderVariantStep(
        prod,
        pVars,
        matchedVarSelect.attrIdx + 1,
        updatedAttrs,
        pendingQty,
        nextHist,
      );
    }

    // Final attribute picked -> resolve matching variant
    const resolvedVar = pVars.find((v) => {
      const obj = (v.attributesJson || {}) as Record<string, string>;
      return attrNames.every((k) => !updatedAttrs[k] || obj[k] === updatedAttrs[k]);
    });
    if (!resolvedVar) {
      return { text: 'تعذر العثور على هذا الخيار، اختر خياراً آخر.', buttons: [{ id: 'go_back', title: '🔙 رجوع' }], navButtons: kuraimiNavBar(cartCount), cartCount, cartTotal: cartSubtotal, step: customer.currentStep };
    }

    const nextCart = [...cart];
    const key = `${prod.id}_${resolvedVar.id}`;
    const existingIdx = nextCart.findIndex((i) => cartLineKey(i) === key);
    const targetQty = existingIdx >= 0 ? nextCart[existingIdx].quantity + pendingQty : pendingQty;


    if (existingIdx >= 0) {
      nextCart[existingIdx] = {
        ...nextCart[existingIdx],
        price: Number(resolvedVar.price),
        quantity: targetQty,
      };
    } else {
      nextCart.push({
        productId: prod.id,
        variantId: resolvedVar.id,
        variantLabel: resolvedVar.label,
        selectedAttributes: (resolvedVar.attributesJson || {}) as Record<string, string>,
        name: prod.name,
        emoji: prod.emoji || '📦',
        price: Number(resolvedVar.price),
        costPrice: Number(prod.costPrice || 0),
        quantity: pendingQty,
        unitName: prod.unitName || 'حبة',
        imageUrl: prod.thumbUrl || prod.imageUrl || null,
      });
    }

    const totals = computeCartTotals(nextCart);
    await saveCustomerState(`cat_${prod.categoryId}`, nextCart, {
      ...stepData,
      varSelectedAttrs: {},
      varAttrValues: [],
      history: ['main_menu'],
    });

    return {
      text: `✅ تمت إضافة "${prod.name}" (${resolvedVar.label}) × ${pendingQty} ${prod.unitName || 'حبة'} = ${formatYER(Number(resolvedVar.price) * pendingQty)} إلى السلة.\nإجمالي السلة: ${formatYER(totals.subtotal)}`,
      buttons: [
        { id: 'open_cart', title: `🛒 عرض السلة (${totals.count})` },
        { id: 'checkout_start', title: '✅ تأكيد الطلب' },
      ],
      navButtons: kuraimiNavBar(totals.count),
      cartCount: totals.count,
      cartTotal: totals.subtotal,
      step: `cat_${prod.categoryId}`,
    };
  }

  // -------------------------------------------------------------------------
  // Add product to cart (if product has variants -> launch step-by-step picker!)
  // -------------------------------------------------------------------------
  if (
    input.startsWith('order_product_') ||
    input.startsWith('add_cart_') ||
    input.startsWith('add_qty_') ||
    numericSelectedProductId !== null
  ) {
    let prodId = numericSelectedProductId ?? 0;
    let addQty = 1;
    if (input.startsWith('add_qty_')) {
      const m = /^add_qty_(\d+)_(\d+)$/.exec(input);
      if (m) {
        prodId = Number(m[1]);
        addQty = Math.max(1, Math.min(50, Number(m[2]) || 1));
      }
    } else if (numericSelectedProductId === null) {
      prodId = Number(input.replace('order_product_', '').replace('add_cart_', ''));
    }
    const prod = pricedProducts.find((p) => p.id === prodId);
    if (!prod) {
      return {
        text: 'تعذر العثور على الصنف، اختر صنفاً آخر.',
        buttons: [{ id: 'go_home', title: '📋 عرض الأقسام' }],
        navButtons: kuraimiNavBar(cartCount),
        cartCount,
        cartTotal: cartSubtotal,
        step: customer.currentStep,
      };
    }

    // If product has active variants, prompt step-by-step (with 1-step back at every step)
    const pVars = varsByProdId.get(prod.id) || [];
    if (pVars.length > 0 && getOrderedAttrNames(pVars).length > 0) {
      const nextHist = [...historyStack.slice(-5), customer.currentStep || `cat_${prod.categoryId}`];
      return renderVariantStep(prod, pVars, 0, {}, addQty, nextHist);
    }

    // Otherwise (e.g. restaurant items without variants), go straight to cart!
    const nextCart = [...cart];
    const existingIdx = nextCart.findIndex((i) => !i.variantId && i.productId === prod.id);
    const targetQty = existingIdx >= 0 ? nextCart[existingIdx].quantity + addQty : addQty;


    if (existingIdx >= 0) {
      nextCart[existingIdx] = {
        ...nextCart[existingIdx],
        unitName: prod.unitName || 'حبة',
        quantity: targetQty,
      };
    } else {
      nextCart.push({
        productId: prod.id,
        name: prod.name,
        emoji: prod.emoji || '📦',
        price: Number(prod.price),
        costPrice: Number(prod.costPrice || 0),
        quantity: addQty,
        unitName: prod.unitName || 'حبة',
        imageUrl: prod.thumbUrl || prod.imageUrl || null,
      });
    }

    const totals = computeCartTotals(nextCart);
    await saveCustomerState(customer.currentStep || 'main_menu', nextCart, stepData);

    return {
      text: `✅ تمت إضافة "${prod.name}" × ${addQty} ${prod.unitName || 'حبة'} (${formatYER(Number(prod.price) * addQty)}) إلى السلة.\nإجمالي السلة: ${formatYER(totals.subtotal)}`,
      buttons: [
        { id: 'open_cart', title: `🛒 عرض السلة (${totals.count})` },
        { id: 'checkout_start', title: '✅ تأكيد الطلب' },
      ],
      navButtons: kuraimiNavBar(totals.count),
      cartCount: totals.count,
      cartTotal: totals.subtotal,
      step: customer.currentStep || 'main_menu',
    };
  }

  // -------------------------------------------------------------------------
  // Checkout Flow inside Bot
  // -------------------------------------------------------------------------
  if (input === 'checkout_start') {
    if (cart.length === 0) return renderCart();
    const nextHist = [...historyStack.slice(-5), 'cart_view'];
    await saveCustomerState('checkout_details', cart, { ...stepData, history: nextHist });
    return {
      text: 'أرسل الآن اسمك + رقم جوالك + موقعك/عنوانك في رسالة واحدة (أو اضغط زر إرسال موقعي الحالي GPS):\nمثال: أحمد محمد - 771000000 - صنعاء شارع حدة',
      allowLocationShare: true,
      buttons: [],
      navButtons: kuraimiNavBar(cartCount),
      cartCount,
      cartTotal: cartSubtotal,
      step: 'checkout_details',
    };
  }

  if (customer.currentStep === 'checkout_details' && !input.startsWith('pay_method_')) {
    const urlMatch = textRaw.match(/https?:\/\/\S+/i);
    const extractedUrl = urlMatch ? urlMatch[0].trim() : '';
    const textWithoutUrl = extractedUrl
      ? textRaw.replace(extractedUrl, '').replace(/موقعي\s*:?/gi, '').trim()
      : textRaw;

    const savedUrl = extractedUrl || String(stepData.pendingLocationUrl || '').trim();

    // Customer shared GPS location first before typing name & phone
    if (extractedUrl && !textWithoutUrl) {
      await saveCustomerState('checkout_details', cart, {
        ...stepData,
        pendingLocationUrl: extractedUrl,
      });
      return {
        text: `📍 تم استلام موقعك بنجاح:\n${extractedUrl}\n\nالآن أرسل اسمك + رقم جوالك فقط لإكمال الطلب (مثال: أحمد محمد - 771000000)`,
        allowLocationShare: true,
        buttons: [],
        navButtons: kuraimiNavBar(cartCount),
        cartCount,
        cartTotal: cartSubtotal,
        step: 'checkout_details',
      };
    }

    const parts = textWithoutUrl.split(/\s*[-،,\n]+\s*/).filter(Boolean);
    const custName = (parts[0] || customer.name || '').trim();
    const rawCustPhone = (parts[1] || customer.phone || externalId).trim();
    const validPhone = normalizeYemenPhone(rawCustPhone);
    const custPhone = validPhone || rawCustPhone;
    const manualAddr = parts.slice(2).join(' - ').trim();
    const custAddr = [manualAddr, savedUrl].filter(Boolean).join(' — ').trim();

    if (custName.length < 2 || (!savedUrl && manualAddr.length < 3 && parts.length < 3)) {
      return {
        text: savedUrl
          ? 'يرجى كتابة اسمك ورقم جوالك بشكل واضح (مثال: خالد علي - 771234000)'
          : 'يرجى كتابة الاسم ورقم الجوال (9 أرقام يبدأ بـ 7) والموقع بشكل واضح أو استخدام زر GPS (مثال: خالد علي - 771234000 - شارع الزبيري)',
        allowLocationShare: true,
        buttons: [],
        navButtons: kuraimiNavBar(cartCount),
        cartCount,
        cartTotal: cartSubtotal,
        step: 'checkout_details',
      };
    }
    if (!validPhone) {
      return {
        text: 'رقم الهاتف اليمني يجب أن يكون 9 أرقام ويبدأ بـ 7 (مثال: 771234000) حتى نتمكن من تأكيد الطلب وتتبع التوصيل.\nأعد إرسال: الاسم - رقم الجوال - الموقع.',
        allowLocationShare: true,
        buttons: [],
        navButtons: kuraimiNavBar(cartCount),
        cartCount,
        cartTotal: cartSubtotal,
        step: 'checkout_details',
      };
    }

    const finalAddr = custAddr || savedUrl || textWithoutUrl;
    const nextHist = [...historyStack.slice(-5), 'checkout_details'];
    await saveCustomerState(
      'checkout_payment',
      cart,
      {
        ...stepData,
        history: nextHist,
        pendingLocationUrl: '',
        checkoutName: custName,
        checkoutPhone: custPhone,
        checkoutAddress: finalAddr,
      },
      { name: custName, phone: custPhone, address: finalAddr },
    );

    const methodButtons = PAYMENT_METHODS.map((m) => ({
      id: `pay_method_${m.id}`,
      title: m.isWallet ? `💳 ${m.label}` : `💵 ${m.label}`,
    }));

    return {
      text: `📍 الموقع المسجل: ${finalAddr}\nاختر طريقة الدفع المناسبة:`,
      buttons: methodButtons,
      navButtons: kuraimiNavBar(cartCount),
      cartCount,
      cartTotal: cartSubtotal,
      step: 'checkout_payment',
    };
  }

  if (input.startsWith('pay_method_')) {
    const methodId = input.replace('pay_method_', '');
    const methodMeta = PAYMENT_METHODS.find((m) => m.id === methodId) || PAYMENT_METHODS[0];
    const wallets = (store.walletNumbersJson || {}) as Record<string, string>;
    const merchantWalletNum =
      wallets[methodMeta.id]?.trim() || store.walletNumber || store.phone || 'غير مضاف';
    const grandTotal = cartSubtotal + Number(store.deliveryFee || 0);

    if (!methodMeta.isWallet) {
      // Cash order immediately placed
      try {
        const botIdemKey = `bot-${customer.id}-${Math.floor(Date.now() / 15000)}-${cart.map((c) => `${c.productId}x${c.quantity}`).join(',')}`;
        const ord = await createOrderTransaction({
          storeId: store.id,
          customerId: customer.id,
          channel,
          customerName: String(stepData.checkoutName || customer.name || 'زبون'),
          customerPhone: String(stepData.checkoutPhone || customer.phone || externalId),
          customerAddress: String(stepData.checkoutAddress || customer.address || 'غير محدد'),
          items: cart.map((i) => ({
            productId: i.productId,
            quantity: i.quantity,
            variantId: i.variantId ?? null,
          })),
          paymentMethod: 'cash',
          clientRequestId: botIdemKey,
        });

        await saveCustomerState('main_menu', [], { ...stepData, history: [] });

        const itemsSummary = cart
          .map(
            (i) =>
              `- ${i.name}${i.variantLabel ? ` (${i.variantLabel})` : ''} × ${i.quantity} ${i.unitName || 'حبة'} = ${formatYER(i.price * i.quantity)}`,
          )
          .join('\n');
        const waMsg = [
          `طلب جديد #${ord.orderNumber} - ${store.name}`,
          `الاسم: ${ord.customerName}`,
          `الجوال: ${ord.customerPhone}`,
          `الموقع: ${ord.customerAddress}`,
          `الطلبات:\n${itemsSummary}`,
          `طريقة الدفع: كاش`,
          `المبلغ الإجمالي: ${formatYER(ord.total)}`,
        ].join('\n');

        return {
          text: `✅ تم استلام طلبك #${ord.orderNumber} بنجاح!\nالمبلغ: ${formatYER(ord.total)} (كاش)\nاضغط أدناه لإرسال تفاصيل الطلب والموقع مباشرة إلى واتساب التاجر 👇`,
          whatsappDirectUrl: store.whatsapp ? buildWhatsAppUrl(store.whatsapp, waMsg) : undefined,
          buttons: [{ id: `track_num_${ord.orderNumber}`, title: '📦 تتبع الطلب' }],
          navButtons: kuraimiNavBar(0),
          cartCount: 0,
          cartTotal: 0,
          step: 'order_confirmed',
          orderNumber: ord.orderNumber,
        };
      } catch (err) {
        return {
          text: `تعذر إتمام الطلب: ${err instanceof Error ? err.message : 'خطأ غير متوقع'}`,
          buttons: [],
          navButtons: kuraimiNavBar(cartCount),
          cartCount,
          cartTotal: cartSubtotal,
          step: 'checkout_payment',
        };
      }
    }

    const nextHist = [...historyStack.slice(-5), 'checkout_payment'];
    await saveCustomerState('checkout_wallet_receipt', cart, {
      ...stepData,
      history: nextHist,
      selectedPaymentMethod: methodMeta.id,
      selectedPaymentLabel: methodMeta.label,
    });

    return {
      text: `💳 الدفع عبر: ${methodMeta.label}\nرقم الحساب/المحفظة لدى التاجر: ${merchantWalletNum}\n💰 المبلغ المطلوب: ${formatYER(grandTotal)}\n\nقم بالتحويل ثم ارفع صورة إشعار الدفع أو اكتب رقم العملية 👇`,
      allowReceiptUpload: true,
      buttons: [],
      navButtons: kuraimiNavBar(cartCount),
      cartCount,
      cartTotal: cartSubtotal,
      step: 'checkout_wallet_receipt',
    };
  }

  if (
    customer.currentStep === 'checkout_wallet_receipt' ||
    input.startsWith('receipt_uploaded_')
  ) {
    const receiptUrl = input.startsWith('receipt_uploaded_')
      ? input.replace('receipt_uploaded_', '').trim()
      : '';
    const refText = !receiptUrl ? textRaw : '';
    if (!receiptUrl && refText.length < 3) {
      return {
        text: 'يرجى رفع صورة إشعار الدفع أو كتابة رقم العملية لتأكيد الطلب.',
        allowReceiptUpload: true,
        buttons: [],
        navButtons: kuraimiNavBar(cartCount),
        cartCount,
        cartTotal: cartSubtotal,
        step: 'checkout_wallet_receipt',
      };
    }

    if (cart.length > 0) {
      try {
        const walletLabel = String(stepData.selectedPaymentLabel || 'محفظة إلكترونية');
        const botWalletIdemKey = `botw-${customer.id}-${Math.floor(Date.now() / 15000)}-${cart.map((c) => `${c.productId}x${c.quantity}`).join(',')}`;
        const ord = await createOrderTransaction({
          storeId: store.id,
          customerId: customer.id,
          channel,
          customerName: String(stepData.checkoutName || customer.name || 'زبون'),
          customerPhone: String(stepData.checkoutPhone || customer.phone || externalId),
          customerAddress: String(stepData.checkoutAddress || customer.address || 'غير محدد'),
          items: cart.map((i) => ({
            productId: i.productId,
            quantity: i.quantity,
            variantId: i.variantId ?? null,
          })),
          paymentMethod: 'wallet',
          walletType: walletLabel,
          paymentReference: refText,
          paymentReceiptUrl: receiptUrl,
          clientRequestId: botWalletIdemKey,
        });

        await saveCustomerState('main_menu', [], { ...stepData, history: [] });

        const itemsSummary = cart
          .map(
            (i) =>
              `- ${i.name}${i.variantLabel ? ` (${i.variantLabel})` : ''} × ${i.quantity} ${i.unitName || 'حبة'} = ${formatYER(i.price * i.quantity)}`,
          )
          .join('\n');
        const waMsg = [
          `طلب جديد #${ord.orderNumber} - ${store.name}`,
          `الاسم: ${ord.customerName}`,
          `الجوال: ${ord.customerPhone}`,
          `الموقع: ${ord.customerAddress}`,
          `الطلبات:\n${itemsSummary}`,
          `الدفع: ${walletLabel}${refText ? ` (رقم: ${refText})` : ' (مرفق إشعار)'}`,
          `المبلغ: ${formatYER(ord.total)}`,
        ].join('\n');

        return {
          text: `✅ تم استلام طلبك #${ord.orderNumber} وإرفاق إثبات الدفع بنجاح!\nيمكنك أيضاً إرسال الطلب والموقع إلى واتساب التاجر 👇`,
          whatsappDirectUrl: store.whatsapp ? buildWhatsAppUrl(store.whatsapp, waMsg) : undefined,
          buttons: [{ id: `track_num_${ord.orderNumber}`, title: '📦 تتبع الطلب' }],
          navButtons: kuraimiNavBar(0),
          cartCount: 0,
          cartTotal: 0,
          step: 'order_confirmed',
          orderNumber: ord.orderNumber,
        };
      } catch (err) {
        return {
          text: `تعذر تأكيد الطلب: ${err instanceof Error ? err.message : 'خطأ غير متوقع'}`,
          buttons: [],
          navButtons: kuraimiNavBar(cartCount),
          cartCount,
          cartTotal: cartSubtotal,
          step: 'checkout_wallet_receipt',
        };
      }
    }
  }

  // -------------------------------------------------------------------------
  // Order Tracking
  // -------------------------------------------------------------------------
  if (input === 'menu_track' || mainNumericUtility === 'menu_track') {
    const nextHist = [...historyStack.slice(-5), 'main_menu'];
    await saveCustomerState('awaiting_track_number', cart, { ...stepData, history: nextHist });
    return {
      text: 'اكتب رقم طلبك للتتبع (مثال: WS-1001):',
      buttons: [],
      navButtons: kuraimiNavBar(cartCount),
      cartCount,
      cartTotal: cartSubtotal,
      step: 'awaiting_track_number',
    };
  }

  if (customer.currentStep === 'awaiting_track_number' || input.startsWith('track_num_')) {
    const rawOrder = input.startsWith('track_num_')
      ? input.replace('track_num_', '')
      : normalizeArabicText(textRaw);
    const cleaned = rawOrder.replace(/^#/, '').trim().toUpperCase();
    const candidates = /^\d+$/.test(cleaned) ? [`WS-${cleaned}`, cleaned] : [cleaned];

    let foundOrder = undefined;
    for (const num of candidates) {
      const [row] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.orderNumber, num), eq(orders.storeId, store.id)))
        .limit(1);
      if (row) {
        foundOrder = row;
        break;
      }
    }

    if (!foundOrder) {
      return {
        text: `لم يتم العثور على طلب برقم "${cleaned}" في ${store.name}. تأكد من الرقم وأعد المحاولة.`,
        buttons: [],
        navButtons: kuraimiNavBar(cartCount),
        cartCount,
        cartTotal: cartSubtotal,
        step: 'awaiting_track_number',
      };
    }

    const meta = ORDER_STATUS_META[foundOrder.status] || ORDER_STATUS_META.received;
    return {
      text: `📦 طلب #${foundOrder.orderNumber}\nالحالة: ${meta.emoji} ${meta.label}\n${meta.customerMsg}\n💰 الإجمالي: ${formatYER(foundOrder.total)}`,
      buttons: [{ id: `track_num_${foundOrder.orderNumber}`, title: '🔄 تحديث الحالة' }],
      navButtons: kuraimiNavBar(cartCount),
      cartCount,
      cartTotal: cartSubtotal,
      step: 'track_result',
      orderNumber: foundOrder.orderNumber,
    };
  }

  // -------------------------------------------------------------------------
  // Payment Methods Info
  // -------------------------------------------------------------------------
  if (input === 'menu_payment' || mainNumericUtility === 'menu_payment') {
    const nextHist = [...historyStack.slice(-5), 'main_menu'];
    await saveCustomerState('payment_info', cart, { ...stepData, history: nextHist });
    const wallets = (store.walletNumbersJson || {}) as Record<string, string>;
    const lines = PAYMENT_METHODS.map((m) => {
      if (!m.isWallet) return `• ${m.label}`;
      const num = wallets[m.id]?.trim();
      return num ? `• ${m.label}: ${num}` : `• ${m.label}`;
    }).join('\n');

    return {
      text: `💳 طرق الدفع المعتمدة في ${store.name}:\n\n${lines}`,
      buttons: [],
      navButtons: kuraimiNavBar(cartCount),
      cartCount,
      cartTotal: cartSubtotal,
      step: 'payment_info',
    };
  }

  // -------------------------------------------------------------------------
  // Direct Seller Contact
  // -------------------------------------------------------------------------
  if (input === 'menu_contact' || mainNumericUtility === 'menu_contact') {
    const nextHist = [...historyStack.slice(-5), 'main_menu'];
    await saveCustomerState('seller_handoff', cart, { ...stepData, history: nextHist });
    await db.insert(notifications).values({
      storeId: store.id,
      recipientType: 'merchant',
      channel,
      title: '💬 طلب تواصل مباشر مع التاجر',
      body: `الزبون (${customer.name || customer.phone || externalId}) طلب التحدث معك.`,
      status: 'sent',
      isRead: false,
    });

    const targetPhone = store.whatsapp || store.phone;
    const directUrl = targetPhone
      ? buildWhatsAppUrl(targetPhone, `مرحباً ${store.name}، أرغب بالاستفسار`)
      : undefined;

    return {
      text: `📞 تواصل مباشرة مع ${store.name}${targetPhone ? `\nرقم المتجر: ${targetPhone}` : ''}`,
      whatsappDirectUrl: directUrl,
      buttons: [],
      navButtons: kuraimiNavBar(cartCount),
      cartCount,
      cartTotal: cartSubtotal,
      step: 'seller_handoff',
    };
  }

  // -------------------------------------------------------------------------
  // Yemeni Dialect Smart Intent Matching (e.g. "اشتي شاورما صاروخ", "ابي اثنين مندي")
  // -------------------------------------------------------------------------
  if (textRaw.length >= 2 && !actionId) {
    const matchRes = matchYemeniDialectIntent(
      textRaw,
      pricedProducts.map((p) => ({
        id: p.id,
        categoryId: p.categoryId,
        name: p.name,
        price: Number(p.price),
        emoji: p.emoji || '📦',
        thumbUrl: p.thumbUrl || p.imageUrl || '',
        imageUrl: p.imageUrl || p.thumbUrl || '',
        description: p.description || '',
      })),
    );
    if (matchRes.matches.length > 0) {
      const top = matchRes.matches[0];
      const nextHist = [...historyStack.slice(-5), customer.currentStep || 'main_menu'];
      await saveCustomerState(customer.currentStep || 'main_menu', cart, { ...stepData, history: nextHist });
      const prodById = new Map(pricedProducts.map((pp) => [pp.id, pp]));
      const lines = matchRes.matches
        .map((p, idx) => {
          const full = prodById.get(p.id);
          const unit = full?.unitName || 'حبة';
          return `${idx + 1}. ${p.emoji} ${p.name} — ${formatYER(p.price)} / ${unit}`;
        })
        .join('\n');
      const header =
        matchRes.intent === 'price'
          ? `فهمتك 👍 هذه الأسعار المتوفرة في ${store.name}:`
          : `فهمت طلبك 👍 هل تقصد أحد هذه الأصناف في ${store.name}؟`;
      const topFull = prodById.get(top.id);
      const topUnit = topFull?.unitName || 'حبة';
      const actionButtons: BotActionButton[] = [
        { id: `add_qty_${top.id}_${matchRes.quantity}`, title: `✅ تأكيد وإضافة ${top.name} × ${matchRes.quantity} ${topUnit}` },
        { id: 'open_cart', title: `🛒 السلة (${cartCount})` },
      ];
      return {
        text: `${header}\n\n${lines}\n\nاختر الصنف لإضافته للسلة بالكمية (${matchRes.quantity}):`,
        products: matchRes.matches.map((p) => {
          const full = prodById.get(p.id);
          const unit = full?.unitName || 'حبة';
          return {
            id: p.id,
            name: p.name,
            emoji: p.emoji,
            price: p.price,
            priceFormatted: `${formatYER(p.price)} / ${unit}`,
            unitName: unit,
            imageUrl: p.thumbUrl || p.imageUrl || '',
                description: p.description || '',
            hasVariants: Boolean(full?.hasVariants),
          };
        }),
        buttons: actionButtons,
        navButtons: kuraimiNavBar(cartCount),
        cartCount,
        cartTotal: cartSubtotal,
        step: 'smart_match',
      };
    }
    if (matchRes.intent !== 'none' && matchRes.queryText) {
      return {
        text: `فهمتك، بحثت عن "${matchRes.queryText}" في ${store.name} ولم أجد صنفاً مطابقاً مسعراً حالياً.\nاختر قسماً من القائمة أو اكتب اسم الصنف بدقة:`,
        buttons: storeCats.slice(0, 6).map((c) => ({ id: `cat_${c.id}`, title: `${c.emoji} ${c.name}` })),
        navButtons: kuraimiNavBar(cartCount),
        cartCount,
        cartTotal: cartSubtotal,
        step: 'main_menu',
      };
    }
  }

  return renderMainMenu();
}
