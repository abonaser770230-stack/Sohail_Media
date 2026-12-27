import {
  boolean,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export interface CartItemJson {
  productId: number;
  name: string;
  emoji: string;
  price: number;
  costPrice: number;
  quantity: number;
  unitName?: string;
  variantId?: number | null;
  variantLabel?: string;
  selectedAttributes?: Record<string, string>;
  imageUrl?: string | null;
}

export interface BotButtonJson {
  id: string;
  title: string;
}


export const apiRateLimits = pgTable(
  'api_rate_limits',
  {
    bucket: text('bucket').notNull(),
    keyHash: text('key_hash').notNull(),
    windowStartedAt: timestamp('window_started_at').notNull().defaultNow(),
    requestCount: integer('request_count').notNull().default(0),
    expiresAt: timestamp('expires_at').notNull(),
  },
  (table) => [uniqueIndex('api_rate_limits_bucket_key_idx').on(table.bucket, table.keyHash)],
);

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  name: text('name').default(''),
  role: text('role').notNull().default('customer'), // 'admin' | 'merchant' | 'customer'
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const stores = pgTable('stores', {
  id: serial('id').primaryKey(),
  storeCode: text('store_code').notNull().unique(), // e.g. STR-001
  slug: text('slug').notNull().unique(),
  storeType: text('store_type').notNull().default('grocery'), // restaurant | grocery | clothing | pharmacy | sweets | gifts | silver
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  logoUrl: text('logo_url').notNull().default(''),
  coverUrl: text('cover_url').notNull().default(''),
  ownerPhone: text('owner_phone').notNull().default(''),
  phone: text('phone').notNull().default(''),
  whatsapp: text('whatsapp').notNull().default(''),
  address: text('address').notNull().default(''),
  locationUrl: text('location_url').notNull().default(''),
  deliveryFee: numeric('delivery_fee', { precision: 12, scale: 2 }).notNull().default('0'),
  minOrder: numeric('min_order', { precision: 12, scale: 2 }).notNull().default('0'),
  deliveryTimeText: text('delivery_time_text').notNull().default('30 دقيقة'),
  isOpen: boolean('is_open').notNull().default(true),
  emergencyLocked: boolean('emergency_locked').notNull().default(false),
  openingTime: text('opening_time').notNull().default('08:00 صباحاً'),
  closingTime: text('closing_time').notNull().default('11:30 مساءً'),
  walletEnabled: boolean('wallet_enabled').notNull().default(true),
  walletType: text('wallet_type').notNull().default(''),
  walletNumber: text('wallet_number').notNull().default(''),
  walletNumbersJson: jsonb('wallet_numbers_json').$type<Record<string, string>>().notNull().default({}),
  notifyTelegramChatId: text('notify_telegram_chat_id').notNull().default(''),
  notifyWhatsappPhone: text('notify_whatsapp_phone').notNull().default(''),
  notifySmsPhone: text('notify_sms_phone').notNull().default(''),
  notifyCallEnabled: boolean('notify_call_enabled').notNull().default(false),
  ratingAvg: numeric('rating_avg', { precision: 3, scale: 2 }).notNull().default('5.00'),
  ratingCount: integer('rating_count').notNull().default(0),
  status: text('status').notNull().default('active'), // 'active' | 'pending' | 'suspended'
  ownerUid: text('owner_uid').notNull().default(''),
  ownerEmail: text('owner_email').notNull().default(''),
  testMode: boolean('test_mode').notNull().default(true),
  botEnabled: boolean('bot_enabled').notNull().default(true),
  appEnabled: boolean('app_enabled').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const storeAdmins = pgTable(
  'store_admins',
  {
    id: serial('id').primaryKey(),
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    email: text('email').notNull(),
    role: text('role').notNull().default('owner'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('store_admins_store_email_idx').on(table.storeId, table.email)],
);

export const merchantAccounts = pgTable('merchant_accounts', {
  id: serial('id').primaryKey(),
  storeId: integer('store_id').references(() => stores.id, { onDelete: 'cascade' }), // null until approved merchant creates store or for super_admin
  role: text('role').notNull().default('owner'),
  name: text('name').notNull().default(''),
  phone: text('phone').notNull().default(''),
  email: text('email').notNull().default(''),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull().default(''),
  approvalStatus: text('approval_status').notNull().default('pending'), // 'pending' | 'approved' | 'rejected' | 'suspended'
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  twoFactorEnabled: boolean('two_factor_enabled').notNull().default(true),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lockedUntil: timestamp('locked_until'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const twoFactorCodes = pgTable('two_factor_codes', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id')
    .notNull()
    .references(() => merchantAccounts.id, { onDelete: 'cascade' }),
  codeHash: text('code_hash').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  attempts: integer('attempts').notNull().default(0),
  consumed: boolean('consumed').notNull().default(false),
  whatsappStatus: text('whatsapp_status').notNull().default('pending'),
  smsStatus: text('sms_status').notNull().default('not_needed'),
  failureReason: text('failure_reason').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const systemSettings = pgTable('system_settings', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  valueEncrypted: text('value_encrypted').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const adminAlerts = pgTable('admin_alerts', {
  id: serial('id').primaryKey(),
  accountId: integer('account_id').references(() => merchantAccounts.id, { onDelete: 'cascade' }),
  alertType: text('alert_type').notNull().default('merchant_registration'),
  title: text('title').notNull(),
  body: text('body').notNull(),
  smsSender: text('sms_sender').notNull().default('771303316'),
  smsRecipient: text('sms_recipient').notNull().default('771303316'),
  smsStatus: text('sms_status').notNull().default('sent'),
  resolvedAction: text('resolved_action').notNull().default('pending'), // 'pending' | 'approved' | 'rejected'
  isResolved: boolean('is_resolved').notNull().default(false),
  resolvedAt: timestamp('resolved_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const storeApplications = pgTable('store_applications', {
  id: serial('id').primaryKey(),
  ownerAccountId: integer('owner_account_id').notNull().references(() => merchantAccounts.id, { onDelete: 'cascade' }),
  storeName: text('store_name').notNull(),
  storeType: text('store_type').notNull(),
  phone: text('phone').notNull(),
  address: text('address').notNull().default(''),
  description: text('description').notNull().default(''),
  socialLinksJson: jsonb('social_links_json').$type<Record<string, string>>().notNull().default({}),
  walletNumbersJson: jsonb('wallet_numbers_json').$type<Record<string, string>>().notNull().default({}),
  status: text('status').notNull().default('pending'),
  reviewedBy: text('reviewed_by').notNull().default(''),
  reviewedAt: timestamp('reviewed_at'),
  decisionNote: text('decision_note').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  storeId: integer('store_id').references(() => stores.id, { onDelete: 'set null' }),
  actorIdentifier: text('actor_identifier').notNull().default('system'),
  actorRole: text('actor_role').notNull().default('system'),
  action: text('action').notNull(),
  targetType: text('target_type').notNull().default(''),
  targetId: text('target_id').notNull().default(''),
  details: text('details').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const backupLogs = pgTable('backup_logs', {
  id: serial('id').primaryKey(),
  fileName: text('file_name').notNull(),
  trigger: text('trigger').notNull().default('manual'), // 'scheduled_02am' | 'manual'
  status: text('status').notNull().default('completed'),
  tablesCount: integer('tables_count').notNull().default(0),
  recordsCount: integer('records_count').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const storeSocialLinks = pgTable('store_social_links', {
  id: serial('id').primaryKey(),
  storeId: integer('store_id')
    .notNull()
    .references(() => stores.id, { onDelete: 'cascade' }),
  platform: text('platform').notNull(), // whatsapp | instagram | facebook | tiktok | snapchat | telegram | website
  url: text('url').notNull(),
  isActive: boolean('is_active').notNull().default(true),
});

export const categories = pgTable('categories', {
  id: serial('id').primaryKey(),
  storeId: integer('store_id')
    .notNull()
    .references(() => stores.id, { onDelete: 'cascade' }),
  parentId: integer('parent_id'), // NULL = المستوى 1 (قسم رئيسي), non-null = المستوى 2 (مجموعة سلع داخل القسم)
  level: integer('level').notNull().default(1), // 1 = مجموعة اقسام/قسم، 2 = مجموعة سلع
  name: text('name').notNull(),
  emoji: text('emoji').notNull().default('🛒'),
  colorHex: text('color_hex').notNull().default('#075E54'),
  bgHex: text('bg_hex').notNull().default('#F0F2F5'),
  imageUrl: text('image_url').notNull().default(''),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
});

export const productTemplates = pgTable('product_templates', {
  id: serial('id').primaryKey(),
  storeType: text('store_type').notNull().default('grocery'),
  parentCategoryKey: text('parent_category_key').notNull().default(''),
  parentCategoryName: text('parent_category_name').notNull().default(''),
  parentCategoryEmoji: text('parent_category_emoji').notNull().default(''),
  categoryKey: text('category_key').notNull(),
  categoryName: text('category_name').notNull(),
  categoryEmoji: text('category_emoji').notNull(),
  colorHex: text('color_hex').notNull(),
  bgHex: text('bg_hex').notNull(),
  name: text('name').notNull(),
  emoji: text('emoji').notNull(),
  unit: text('unit').notNull().default('حبة'),
  defaultPrice: numeric('default_price', { precision: 12, scale: 2 }).notNull().default('0'),
  defaultCost: numeric('default_cost', { precision: 12, scale: 2 }).notNull().default('0'),
  description: text('description').notNull().default(''),
  imageUrl: text('image_url').notNull().default(''),
});

export const units = pgTable('units', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const products = pgTable('products', {
  id: serial('id').primaryKey(),
  storeId: integer('store_id')
    .notNull()
    .references(() => stores.id, { onDelete: 'cascade' }),
  categoryId: integer('category_id')
    .notNull()
    .references(() => categories.id, { onDelete: 'cascade' }),
  templateId: integer('template_id').references(() => productTemplates.id, { onDelete: 'set null' }),
  unitId: integer('unit_id').references(() => units.id, { onDelete: 'set null' }),
  unitName: text('unit_name').notNull().default('حبة'),
  name: text('name').notNull(),
  emoji: text('emoji').notNull().default('📦'),
  description: text('description').notNull().default(''),
  price: numeric('price', { precision: 12, scale: 2 }), // Null / 0 until store owner assigns a price
  oldPrice: numeric('old_price', { precision: 12, scale: 2 }),
  costPrice: numeric('cost_price', { precision: 12, scale: 2 }).notNull().default('0'),
  imageUrl: text('image_url').notNull().default(''),
  thumbUrl: text('thumb_url').notNull().default(''),
  isFeatured: boolean('is_featured').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const attributes = pgTable('attributes', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const attributeValues = pgTable(
  'attribute_values',
  {
    id: serial('id').primaryKey(),
    attributeId: integer('attribute_id')
      .notNull()
      .references(() => attributes.id, { onDelete: 'cascade' }),
    value: text('value').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [uniqueIndex('attr_values_attr_val_idx').on(table.attributeId, table.value)],
);

export const categoryAttributes = pgTable(
  'category_attributes',
  {
    id: serial('id').primaryKey(),
    categoryId: integer('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    attributeId: integer('attribute_id')
      .notNull()
      .references(() => attributes.id, { onDelete: 'cascade' }),
  },
  (table) => [uniqueIndex('cat_attr_unique_idx').on(table.categoryId, table.attributeId)],
);

export const productVariants = pgTable('product_variants', {
  id: serial('id').primaryKey(),
  productId: integer('product_id')
    .notNull()
    .references(() => products.id, { onDelete: 'cascade' }),
  storeId: integer('store_id')
    .notNull()
    .references(() => stores.id, { onDelete: 'cascade' }),
  attributesJson: jsonb('attributes_json').$type<Record<string, string>>().notNull().default({}),
  label: text('label').notNull().default(''),
  price: numeric('price', { precision: 12, scale: 2 }).notNull().default('0'),
  isActive: boolean('is_active').notNull().default(true),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const customers = pgTable(
  'customers',
  {
    id: serial('id').primaryKey(),
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull().default('web'), // 'whatsapp' | 'instagram' | 'messenger' | 'web'
    externalId: text('external_id').notNull(),
    name: text('name').notNull().default(''),
    phone: text('phone').notNull().default(''),
    address: text('address').notNull().default(''),
    currentStep: text('current_step').notNull().default('welcome'),
    stepDataJson: jsonb('step_data_json').$type<Record<string, unknown>>().notNull().default({}),
    cartJson: jsonb('cart_json').$type<CartItemJson[]>().notNull().default([]),
    totalOrders: integer('total_orders').notNull().default(0),
    totalSpent: numeric('total_spent', { precision: 12, scale: 2 }).notNull().default('0'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('customers_store_channel_ext_idx').on(
      table.storeId,
      table.channel,
      table.externalId,
    ),
  ],
);

export const orders = pgTable('orders', {
  id: serial('id').primaryKey(),
  orderNumber: text('order_number').notNull().unique(),
  storeId: integer('store_id')
    .notNull()
    .references(() => stores.id, { onDelete: 'cascade' }),
  customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
  channel: text('channel').notNull().default('web'),
  customerName: text('customer_name').notNull(),
  customerPhone: text('customer_phone').notNull(),
  customerAddress: text('customer_address').notNull(),
  items: jsonb('items').$type<CartItemJson[]>().notNull().default([]),
  subtotal: numeric('subtotal', { precision: 12, scale: 2 }).notNull(),
  deliveryFee: numeric('delivery_fee', { precision: 12, scale: 2 }).notNull().default('0'),
  discount: numeric('discount', { precision: 12, scale: 2 }).notNull().default('0'),
  couponCode: text('coupon_code').default(''),
  total: numeric('total', { precision: 12, scale: 2 }).notNull(),
  profit: numeric('profit', { precision: 12, scale: 2 }).notNull().default('0'),
  status: text('status').notNull().default('received'), // received | accepted | preparing | on_the_way | delivered | rejected
  paymentMethod: text('payment_method').notNull().default('cash'), // 'cash' | 'wallet'
  walletType: text('wallet_type').default(''),
  paymentReference: text('payment_reference').default(''),
  paymentReceiptUrl: text('payment_receipt_url').default(''),
  paymentStatus: text('payment_status').notNull().default('pending'), // 'pending' | 'paid'
  cancelRequestNote: text('cancel_request_note').default(''),
  escalationSent: boolean('escalation_sent').notNull().default(false),
  clientRequestId: text('client_request_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('orders_store_client_req_idx').on(table.storeId, table.clientRequestId),
]);

export const orderItems = pgTable('order_items', {
  id: serial('id').primaryKey(),
  orderId: integer('order_id')
    .notNull()
    .references(() => orders.id, { onDelete: 'cascade' }),
  productId: integer('product_id').references(() => products.id, { onDelete: 'set null' }),
  variantId: integer('variant_id').references(() => productVariants.id, { onDelete: 'set null' }),
  variantLabel: text('variant_label').notNull().default(''),
  productName: text('product_name').notNull(),
  priceAtPurchase: numeric('price_at_purchase', { precision: 12, scale: 2 }).notNull(),
  costPrice: numeric('cost_price', { precision: 12, scale: 2 }).notNull().default('0'),
  quantity: integer('quantity').notNull(),
  profitPerItem: numeric('profit_per_item', { precision: 12, scale: 2 }).notNull().default('0'),
});

export const orderStatusHistory = pgTable('order_status_history', {
  id: serial('id').primaryKey(),
  orderId: integer('order_id')
    .notNull()
    .references(() => orders.id, { onDelete: 'cascade' }),
  status: text('status').notNull(),
  note: text('note').notNull().default(''),
  changedBy: text('changed_by').notNull().default('system'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const expenses = pgTable('expenses', {
  id: serial('id').primaryKey(),
  storeId: integer('store_id')
    .notNull()
    .references(() => stores.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  category: text('category').notNull().default('تشغيل'),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  note: text('note').notNull().default(''),
  expenseDate: text('expense_date').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const revenues = pgTable('revenues', {
  id: serial('id').primaryKey(),
  storeId: integer('store_id')
    .notNull()
    .references(() => stores.id, { onDelete: 'cascade' }),
  orderId: integer('order_id').references(() => orders.id, { onDelete: 'set null' }),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  profit: numeric('profit', { precision: 12, scale: 2 }).notNull().default('0'),
  source: text('source').notNull().default('طلب متجر'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const coupons = pgTable(
  'coupons',
  {
    id: serial('id').primaryKey(),
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    discountType: text('discount_type').notNull().default('fixed'), // 'fixed' | 'percent'
    discountValue: numeric('discount_value', { precision: 12, scale: 2 }).notNull(),
    minOrder: numeric('min_order', { precision: 12, scale: 2 }).notNull().default('0'),
    usageCount: integer('usage_count').notNull().default(0),
    maxUsage: integer('max_usage').notNull().default(100),
    isActive: boolean('is_active').notNull().default(true),
    expiresAt: text('expires_at').notNull().default('2027-12-31'),
  },
  (table) => [uniqueIndex('coupons_store_code_idx').on(table.storeId, table.code)],
);

export const reviews = pgTable('reviews', {
  id: serial('id').primaryKey(),
  storeId: integer('store_id')
    .notNull()
    .references(() => stores.id, { onDelete: 'cascade' }),
  orderId: integer('order_id').references(() => orders.id, { onDelete: 'set null' }),
  customerName: text('customer_name').notNull(),
  rating: integer('rating').notNull(),
  comment: text('comment').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  storeId: integer('store_id')
    .notNull()
    .references(() => stores.id, { onDelete: 'cascade' }),
  orderId: integer('order_id').references(() => orders.id, { onDelete: 'set null' }),
  recipientType: text('recipient_type').notNull().default('merchant'), // 'merchant' | 'customer'
  channel: text('channel').notNull().default('web'),
  title: text('title').notNull(),
  body: text('body').notNull(),
  status: text('status').notNull().default('sent'), // 'sent' | 'test_mode' | 'failed'
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const botChannels = pgTable(
  'bot_channels',
  {
    id: serial('id').primaryKey(),
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull(), // 'whatsapp' | 'instagram' | 'messenger'
    phoneNumberOrPageId: text('phone_number_or_page_id').notNull().default(''),
    accessTokenEncrypted: text('access_token_encrypted').notNull().default(''),
    webhookVerifyToken: text('webhook_verify_token').notNull().default('wasel-verify-token'),
    displayName: text('display_name').notNull().default(''),
    isActive: boolean('is_active').notNull().default(true),
    isBotOn: boolean('is_bot_on').notNull().default(true),
    testMode: boolean('test_mode').notNull().default(true),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('bot_channels_store_channel_idx').on(table.storeId, table.channel)],
);

export const botFlows = pgTable(
  'bot_flows',
  {
    id: serial('id').primaryKey(),
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    step: text('step').notNull(),
    messageTemplateAr: text('message_template_ar').notNull(),
    buttonsJson: jsonb('buttons_json').$type<BotButtonJson[]>().notNull().default([]),
  },
  (table) => [uniqueIndex('bot_flows_store_step_idx').on(table.storeId, table.step)],
);

export const favorites = pgTable(
  'favorites',
  {
    id: serial('id').primaryKey(),
    customerId: integer('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    productId: integer('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('favorites_customer_product_idx').on(table.customerId, table.productId)],
);

export const globalSectors = pgTable('global_sectors', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  label: text('label').notNull(),
  emoji: text('emoji').notNull().default('🏪'),
  imageUrl: text('image_url').notNull().default(''),
  isBuiltin: boolean('is_builtin').notNull().default(false),
  categoriesJson: jsonb('categories_json')
    .$type<Array<{ key: string; name: string; emoji: string; imageUrl?: string; items: string[] }>>()
    .notNull()
    .default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const productRatings = pgTable(
  'product_ratings',
  {
    id: serial('id').primaryKey(),
    storeId: integer('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    productId: integer('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    customerName: text('customer_name').notNull().default('زبون'),
    rating: integer('rating').notNull(),
    comment: text('comment').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('product_ratings_order_product_idx').on(table.orderId, table.productId),
  ],
);

