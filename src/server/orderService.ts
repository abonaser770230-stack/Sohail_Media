import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { ensureOrdersClientRequestIdColumnSafe } from './dbBootstrap.ts';
import {
  coupons,
  customers,
  notifications,
  orderItems,
  orderStatusHistory,
  orders,
  products,
  productVariants,
  revenues,
  stores,
  type CartItemJson,
} from '../db/schema.ts';
import { notifyCustomerStatusChange, notifyMerchantNewOrder } from './notifications.ts';
import { logAudit } from './securityService.ts';
import { syncOrderToSupabase } from './supabaseClient.ts';
import { ORDER_STATUS_META, computeAdenOpenStatus, formatYER } from '../shared/catalogData.ts';
import { normalizeYemenPhone, PAYMENT_METHODS } from '../shared/whatsappConfig.ts';

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const value = error as { code?: string; cause?: { code?: string } };
  return value.code === '23505' || value.cause?.code === '23505';
}

export interface CreateOrderInput {
  storeId: number;
  customerId?: number | null;
  channel: 'web' | 'whatsapp' | 'instagram' | 'messenger';
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  items: Array<{ productId: number; quantity: number; variantId?: number | null }>;
  paymentMethod: string;
  walletType?: string;
  paymentReference?: string;
  paymentReceiptUrl?: string;
  couponCode?: string;
  clientRequestId?: string;
}

export async function createOrderTransaction(input: CreateOrderInput) {
  const customerName = String(input.customerName || '').trim();
  const rawCustomerPhone = String(input.customerPhone || '').trim();
  const customerPhone = normalizeYemenPhone(rawCustomerPhone);
  const customerAddress = String(input.customerAddress || '').trim();
  if (customerName.length < 2 || customerName.length > 120 || !customerPhone || customerAddress.length < 3 || customerAddress.length > 500) {
    throw new Error('تحقق من الاسم ورقم الهاتف اليمني والموقع؛ الاسم حتى 120 حرفاً والموقع حتى 500 حرف');
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('السلة فارغة، أضف منتجات أولاً');
  }
  if (input.items.length > 50) {
    throw new Error('لا يمكن إضافة أكثر من 50 صنفاً مختلفاً في الطلب الواحد');
  }
  if ((input.paymentReference || '').length > 160 || (input.walletType || '').length > 80 || (input.paymentReceiptUrl || '').length > 512 || (input.couponCode || '').length > 64) {
    throw new Error('بعض بيانات الدفع أو الكوبون تتجاوز الحد المسموح');
  }

  const matchedMethod = PAYMENT_METHODS.find(
    (m) => m.id === input.paymentMethod || m.label === input.paymentMethod,
  );
  const resolvedPaymentMethod = matchedMethod
    ? matchedMethod.isWallet
      ? 'wallet'
      : 'cash'
    : input.paymentMethod === 'wallet'
      ? 'wallet'
      : 'cash';
  const resolvedWalletType =
    resolvedPaymentMethod === 'wallet'
      ? input.walletType?.trim() || matchedMethod?.label || 'محفظة إلكترونية'
      : '';

  if (
    resolvedPaymentMethod === 'wallet' &&
    !input.paymentReference?.trim() &&
    !input.paymentReceiptUrl?.trim()
  ) {
    throw new Error('يرجى إرفاق صورة إشعار الدفع أو كتابة رقم العملية');
  }

  const cleanClientReqId = input.clientRequestId?.trim().slice(0, 120) || null;
  let hasClientRequestIdColumn = false;
  if (cleanClientReqId) {
    hasClientRequestIdColumn = await ensureOrdersClientRequestIdColumnSafe().catch(() => false);
    if (hasClientRequestIdColumn) {
      const [existingOrder] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.storeId, input.storeId), eq(orders.clientRequestId, cleanClientReqId)))
        .limit(1)
        .catch(() => [undefined]);
      if (existingOrder) return existingOrder;
    }
  }

  let created: {
    order: typeof orders.$inferSelect;
    store: typeof stores.$inferSelect;
    resolvedItems: CartItemJson[];
    total: number;
    duplicate?: boolean;
  };
  try {
    created = await db.transaction(async (tx) => {
    // Serialize order-number allocation across all app instances.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(741852962)`);
    // Recheck idempotency after acquiring the cross-instance lock. The earlier
    // preflight read is only an optimization; it cannot prevent simultaneous retries.
    if (hasClientRequestIdColumn && cleanClientReqId) {
      const [duplicateOrder] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.storeId, input.storeId), eq(orders.clientRequestId, cleanClientReqId)))
        .limit(1);
      if (duplicateOrder) {
        const [duplicateStore] = await tx
          .select()
          .from(stores)
          .where(eq(stores.id, duplicateOrder.storeId))
          .limit(1);
        if (!duplicateStore) throw new Error('المتجر المرتبط بالطلب السابق غير موجود');
        return {
          order: duplicateOrder,
          store: duplicateStore,
          resolvedItems: (duplicateOrder.items || []) as CartItemJson[],
          total: Number(duplicateOrder.total || 0),
          duplicate: true,
        };
      }
    }
    // Allocate the number on the SAME transaction connection that owns the advisory lock.
    // Using the global db pool here would bypass pg_advisory_xact_lock and race across replicas.
    const numberResult = await tx.execute(sql`SELECT COALESCE(MAX(id), 0) + 1001 AS next_num FROM orders`);
    const nextNum = Number((numberResult.rows[0] as { next_num?: string | number } | undefined)?.next_num || 1001);
    const orderNumber = `WS-${nextNum}`;
    const [store] = await tx.select().from(stores).where(eq(stores.id, input.storeId)).limit(1);
    if (!store) throw new Error('المتجر غير موجود');
    if (store.emergencyLocked) {
      throw new Error('هذا المتجر مقفل مؤقتاً من الإدارة 🔒');
    }
    if (store.status !== 'active') {
      throw new Error('هذا المتجر متوقف حالياً');
    }
    const openState = computeAdenOpenStatus(store.openingTime, store.closingTime, store.isOpen);
    if (!openState.isOpenNow) {
      throw new Error(openState.closedBannerText);
    }

    const resolvedItems: CartItemJson[] = [];
    let subtotal = 0;
    const itemGroups = new Map<string, { productId: number; variantId: number | null; quantity: number }>();
    for (const rawItem of input.items) {
      const productId = Number(rawItem.productId);
      const quantity = Number(rawItem.quantity);
      const variantId = rawItem.variantId !== undefined && rawItem.variantId !== null && Number(rawItem.variantId) > 0
        ? Number(rawItem.variantId)
        : null;
      if (!Number.isSafeInteger(productId) || productId <= 0 || !Number.isSafeInteger(quantity) || quantity <= 0 || quantity > 100000 || (variantId !== null && (!Number.isSafeInteger(variantId) || variantId <= 0))) {
        throw new Error('يوجد صنف أو كمية غير صالحة في السلة');
      }
      const key = `${productId}:${variantId ?? 'base'}`;
      const existing = itemGroups.get(key);
      const combinedQuantity = (existing?.quantity || 0) + quantity;
      if (!Number.isSafeInteger(combinedQuantity) || combinedQuantity > 100000) {
        throw new Error('الكمية الإجمالية للصنف تتجاوز الحد المسموح');
      }
      itemGroups.set(key, { productId, variantId, quantity: combinedQuantity });
    }
    const normalizedRequestItems = Array.from(itemGroups.values()).sort(
      (a, b) => a.productId - b.productId || (a.variantId ?? 0) - (b.variantId ?? 0),
    );

    for (const reqItem of normalizedRequestItems) {
      const qty = reqItem.quantity;
      const [prod] = await tx
        .select()
        .from(products)
        .where(and(eq(products.id, reqItem.productId), eq(products.storeId, store.id)))
        .for('update')
        .limit(1);

      if (!prod || !prod.isActive) {
        throw new Error('أحد المنتجات غير متوفر حالياً في المتجر');
      }
      const reqVariantId =
        reqItem.variantId !== undefined && reqItem.variantId !== null && Number(reqItem.variantId) > 0
          ? Number(reqItem.variantId)
          : null;

      let chosenVariant: typeof productVariants.$inferSelect | null = null;
      if (reqVariantId) {
        const [vRow] = await tx
          .select()
          .from(productVariants)
          .where(
            and(
              eq(productVariants.id, reqVariantId),
              eq(productVariants.productId, prod.id),
              eq(productVariants.storeId, store.id),
              eq(productVariants.isActive, true),
            ),
          )
          .for('update')
          .limit(1);
        if (!vRow) {
          throw new Error(`الخيار المختار للصنف "${prod.name}" غير متوفر حالياً`);
        }
        chosenVariant = vRow;
      }

      const priceNum = chosenVariant ? Number(chosenVariant.price || 0) : Number(prod.price || 0);
      if (!Number.isFinite(priceNum) || priceNum <= 0) {
        throw new Error(`المنتج "${prod.name}" لم يحدد له التاجر سعراً بعد`);
      }

      const costNum = Number(prod.costPrice || 0);
      if (!Number.isFinite(costNum) || costNum < 0) throw new Error(`تكلفة الصنف "${prod.name}" غير صالحة في بيانات المتجر`);
      subtotal += priceNum * qty;
      if (!Number.isFinite(subtotal)) throw new Error('إجمالي الطلب يتجاوز الحد الحسابي المسموح');

      resolvedItems.push({
        productId: prod.id,
        name: prod.name,
        emoji: prod.emoji,
        price: priceNum,
        costPrice: costNum,
        quantity: qty,
        unitName: prod.unitName || 'حبة',
        variantId: chosenVariant ? chosenVariant.id : null,
        variantLabel: chosenVariant ? chosenVariant.label : '',
        selectedAttributes: chosenVariant ? chosenVariant.attributesJson : undefined,
        imageUrl: prod.thumbUrl || prod.imageUrl || null,
      });
    }

    const minOrderNum = Number(store.minOrder || 0);
    if (subtotal < minOrderNum) {
      throw new Error(`الحد الأدنى للطلب هو ${formatYER(minOrderNum)}`);
    }

    let discountAmount = 0;
    let appliedCouponCode = '';
    if (input.couponCode?.trim()) {
      const codeUpper = input.couponCode.trim().toUpperCase();
      const [coupon] = await tx
        .select()
        .from(coupons)
        .where(and(eq(coupons.storeId, store.id), eq(coupons.code, codeUpper), eq(coupons.isActive, true)))
        .limit(1);

      if (!coupon) {
        throw new Error(`كود الخصم "${codeUpper}" غير صالح أو منتهي`);
      }
      if (coupon.usageCount >= coupon.maxUsage) {
        throw new Error(`تم استنفاد الحد الأقصى لاستخدام كود الخصم "${codeUpper}"`);
      }
      const rawCouponExpiry = String(coupon.expiresAt || '').trim();
      const couponExpiry = /^\d{4}-\d{2}-\d{2}$/.test(rawCouponExpiry)
        ? new Date(`${rawCouponExpiry}T23:59:59.999Z`)
        : new Date(rawCouponExpiry);
      if (!Number.isFinite(couponExpiry.getTime()) || couponExpiry.getTime() < Date.now()) {
        throw new Error(`كود الخصم "${codeUpper}" منتهي الصلاحية`);
      }
      if (subtotal < Number(coupon.minOrder || 0)) {
        throw new Error(`كود الخصم يتطلب حد أدنى للطلب ${formatYER(coupon.minOrder)}`);
      }
      discountAmount =
        coupon.discountType === 'percent'
          ? Math.round((subtotal * Number(coupon.discountValue)) / 100)
          : Math.min(subtotal, Number(coupon.discountValue));
      appliedCouponCode = codeUpper;

      const [couponClaim] = await tx
        .update(coupons)
        .set({ usageCount: sql`${coupons.usageCount} + 1` })
        .where(
          and(
            eq(coupons.id, coupon.id),
            eq(coupons.isActive, true),
            lt(coupons.usageCount, coupon.maxUsage),
          ),
        )
        .returning({ id: coupons.id });
      if (!couponClaim) {
        throw new Error(`تم استنفاد الحد الأقصى لاستخدام كود الخصم "${codeUpper}"`);
      }
    }

    const deliveryFeeNum = Number(store.deliveryFee || 0);
    const total = Math.max(0, subtotal - discountAmount + deliveryFeeNum);

    let customerId = input.customerId ?? null;
    if (customerId) {
      const [ownedCustomer] = await tx
        .select({ id: customers.id })
        .from(customers)
        .where(and(eq(customers.id, customerId), eq(customers.storeId, store.id)))
        .limit(1);
      if (!ownedCustomer) throw new Error('العميل المحدد لا يتبع هذا المتجر');
    } else {
      const extId = customerPhone;
      const [customerRow] = await tx
        .insert(customers)
        .values({
          storeId: store.id,
          channel: input.channel,
          externalId: extId,
          name: input.customerName.trim(),
          phone: customerPhone,
          address: input.customerAddress.trim(),
          currentStep: 'main_menu',
          cartJson: [],
        })
        .onConflictDoUpdate({
          target: [customers.storeId, customers.channel, customers.externalId],
          set: {
            name: input.customerName.trim(),
            phone: customerPhone,
            address: input.customerAddress.trim(),
            updatedAt: new Date(),
          },
        })
        .returning({ id: customers.id });
      customerId = customerRow.id;
    }

    const [newOrder] = await tx
      .insert(orders)
      .values({
        orderNumber,
        storeId: store.id,
        customerId,
        channel: input.channel,
        customerName: input.customerName.trim(),
        customerPhone: customerPhone,
        customerAddress: input.customerAddress.trim(),
        items: resolvedItems,
        subtotal: String(subtotal),
        deliveryFee: String(deliveryFeeNum),
        discount: String(discountAmount),
        couponCode: appliedCouponCode,
        total: String(total),
        profit: '0',
        status: 'received',
        paymentMethod: resolvedPaymentMethod,
        walletType: resolvedWalletType,
        paymentReference:
          resolvedPaymentMethod === 'wallet' ? input.paymentReference?.trim() || '' : '',
        paymentReceiptUrl:
          resolvedPaymentMethod === 'wallet' ? input.paymentReceiptUrl?.trim() || '' : '',
        paymentStatus: 'pending',
        ...(hasClientRequestIdColumn && cleanClientReqId ? { clientRequestId: cleanClientReqId } : {}),
      })
      .returning();

    for (const item of resolvedItems) {
      const profitPerItem = item.price - item.costPrice;
      await tx.insert(orderItems).values({
        orderId: newOrder.id,
        productId: item.productId,
        variantId: item.variantId ?? null,
        variantLabel: item.variantLabel || '',
        productName: item.name,
        priceAtPurchase: String(item.price),
        costPrice: String(item.costPrice),
        quantity: item.quantity,
        profitPerItem: String(profitPerItem),
      });


    }

    await tx.insert(orderStatusHistory).values({
      orderId: newOrder.id,
      status: 'received',
      note: 'جديد — تم استلام الطلب بنجاح من الزبون',
      changedBy: input.channel,
    });

    if (customerId) {
      await tx
        .update(customers)
        .set({
          name: input.customerName.trim(),
          phone: customerPhone,
          address: input.customerAddress.trim(),
          cartJson: [],
          currentStep: 'main_menu',
          totalOrders: sql`${customers.totalOrders} + 1`,
          totalSpent: sql`${customers.totalSpent} + ${total}`,
          updatedAt: new Date(),
        })
        .where(eq(customers.id, customerId));
    }

      return { order: newOrder, store, resolvedItems, total };
    });
  } catch (error) {
    if (hasClientRequestIdColumn && cleanClientReqId && isUniqueViolation(error)) {
      const [existingOrder] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.storeId, input.storeId), eq(orders.clientRequestId, cleanClientReqId)))
        .limit(1);
      if (existingOrder) return existingOrder;
    }
    throw error;
  }

  // A retried client request returns the original order without repeating notifications or sync.
  if (created.duplicate) return created.order;

  const itemsSummary = created.resolvedItems
    .map(
      (i) =>
        `${i.emoji} ${i.name}${i.variantLabel ? ` (${i.variantLabel})` : ''} × ${i.quantity} ${i.unitName || 'حبة'}`,
    )
    .join('، ');
  const paymentLabel =
    created.order.paymentMethod === 'wallet'
      ? `📱 ${created.order.walletType || 'محفظة'}${
          created.order.paymentReference ? ` (${created.order.paymentReference})` : ' + صورة إشعار'
        }`
      : '💵 كاش عند الاستلام';

  await notifyMerchantNewOrder({
    storeId: created.store.id,
    orderId: created.order.id,
    orderNumber: created.order.orderNumber,
    customerName: created.order.customerName,
    customerPhone: created.order.customerPhone,
    customerAddress: created.order.customerAddress,
    itemsSummary,
    total: created.total,
    paymentLabel,
  });

  try {
    const savedItems = await db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, created.order.id));
    const syncResult = await syncOrderToSupabase(
      {
        id: created.order.id,
        storeId: created.order.storeId,
        customerName: created.order.customerName,
        customerPhone: created.order.customerPhone,
        customerAddress: created.order.customerAddress,
        items: created.order.items,
        deliveryFee: created.order.deliveryFee,
        total: created.order.total,
        status: created.order.status,
        paymentMethod: created.order.paymentMethod,
        createdAt: created.order.createdAt,
      },
      savedItems.map((it) => ({
        id: it.id,
        productId: it.productId,
        productName: it.productName,
        quantity: it.quantity,
        price: it.priceAtPurchase,
      })),
    );
    if (!syncResult.ok) console.warn('Order committed in PostgreSQL but Supabase sync failed:', syncResult.error);
  } catch (syncError) {
    console.warn('Order committed in PostgreSQL but Supabase sync threw:', syncError);
    // non-blocking Supabase sync warning already logged
  }

  return created.order;
}

export async function updateOrderStatusTransaction(params: {
  orderId: number;
  storeId: number;
  newStatus: 'received' | 'accepted' | 'preparing' | 'on_the_way' | 'delivered' | 'rejected';
  changedBy: string;
  note?: string;
}) {
  const result = await db.transaction(async (tx) => {
    // Serialize escalation delivery and status transitions using the same per-order lock.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(741852966, ${params.orderId})`);
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, params.orderId), eq(orders.storeId, params.storeId)))
      .for('update')
      .limit(1);

    if (!order) throw new Error('الطلب غير موجود في هذا المتجر');

    const currentStatus = order.status;
    if (currentStatus === params.newStatus) {
      return { order, changed: false };
    }
    const allowedTransitions: Record<string, string[]> = {
      received: ['accepted', 'rejected'],
      accepted: ['preparing', 'rejected'],
      preparing: ['on_the_way', 'rejected'],
      on_the_way: ['delivered', 'rejected'],
    };
    if (!allowedTransitions[currentStatus]?.includes(params.newStatus)) {
      throw new Error(`لا يمكن نقل حالة الطلب من ${currentStatus} إلى ${params.newStatus}`);
    }

    const orderId = order.id;
    const storeId = order.storeId;
    const orderNumber = order.orderNumber;
    const deliveryFeeNum = Number(order.deliveryFee || 0);
    const totalNum = Number(order.total || 0);
    let computedProfit = Number(order.profit || 0);
    let paymentStatus = order.paymentStatus || 'pending';

    if (params.newStatus === 'delivered') {
      const itemsRows = await tx
        .select()
        .from(orderItems)
        .where(eq(orderItems.orderId, orderId));
      const itemsProfit = itemsRows.reduce((sum, row) => {
        const lineProfit =
          (Number(row.priceAtPurchase) - Number(row.costPrice)) * Number(row.quantity);
        return sum + lineProfit;
      }, 0);
      computedProfit = itemsProfit - deliveryFeeNum;
      paymentStatus = 'paid';

      const [existingRevenue] = await tx
        .select()
        .from(revenues)
        .where(eq(revenues.orderId, orderId))
        .limit(1);
      if (existingRevenue) {
        await tx
          .update(revenues)
          .set({
            storeId,
            amount: String(totalNum),
            profit: String(computedProfit),
            source: `توصيل طلب #${orderNumber}`,
          })
          .where(eq(revenues.id, existingRevenue.id));
      } else {
        await tx.insert(revenues).values({
          storeId,
          orderId,
          amount: String(totalNum),
          profit: String(computedProfit),
          source: `توصيل طلب #${orderNumber}`,
        });
      }
    }

    const cleanNote = params.note?.trim() || ORDER_STATUS_META[params.newStatus]?.label || params.newStatus;
    const [updatedOrder] = await tx
      .update(orders)
      .set({
        status: params.newStatus,
        profit: String(computedProfit),
        paymentStatus,
        cancelRequestNote: params.newStatus === 'rejected' ? params.note?.trim() || cleanNote : order.cancelRequestNote,
        updatedAt: new Date(),
      })
      .where(and(eq(orders.id, orderId), eq(orders.storeId, storeId), eq(orders.status, currentStatus)))
      .returning();

    if (!updatedOrder) throw new Error('تغيرت حالة الطلب أثناء المعالجة؛ لم يتم اعتماد العملية');

    await tx.insert(orderStatusHistory).values({
      orderId,
      status: params.newStatus,
      note: cleanNote,
      changedBy: params.changedBy,
    });

    return { order: updatedOrder, changed: true };
  });

  const savedOrder = result.order;
  const updatedOrder = {
    id: savedOrder.id,
    orderNumber: savedOrder.orderNumber,
    storeId: savedOrder.storeId,
    channel: savedOrder.channel,
    customerName: savedOrder.customerName,
    customerPhone: savedOrder.customerPhone,
    customerAddress: savedOrder.customerAddress,
    items: Array.isArray(savedOrder.items) ? savedOrder.items : [],
    subtotal: String(savedOrder.subtotal || 0),
    deliveryFee: String(savedOrder.deliveryFee || 0),
    discount: String(savedOrder.discount || 0),
    total: String(savedOrder.total || 0),
    profit: String(savedOrder.profit || 0),
    status: savedOrder.status,
    paymentMethod: savedOrder.paymentMethod,
    paymentStatus: savedOrder.paymentStatus,
    cancelRequestNote: savedOrder.cancelRequestNote || '',
    createdAt: savedOrder.createdAt,
  };

  if (!result.changed) return updatedOrder;

  await logAudit({
    storeId: updatedOrder.storeId,
    actorIdentifier: params.changedBy,
    actorRole: 'merchant',
    action: 'ORDER_STATUS_UPDATED',
    targetType: 'order',
    targetId: updatedOrder.orderNumber,
    details: `تغيير حالة الطلب #${updatedOrder.orderNumber} إلى ${params.newStatus}${params.note?.trim() ? ` — السبب: ${params.note.trim()}` : ''}`,
  }).catch(() => {});

  await notifyCustomerStatusChange({
    storeId: updatedOrder.storeId,
    orderId: updatedOrder.id,
    orderNumber: updatedOrder.orderNumber,
    customerPhone: updatedOrder.customerPhone,
    channel: updatedOrder.channel,
    status: params.newStatus,
  }).catch(() => {});

  try {
    const savedItems = await db.select().from(orderItems).where(eq(orderItems.orderId, updatedOrder.id));
    const syncResult = await syncOrderToSupabase(
      {
        id: updatedOrder.id,
        storeId: updatedOrder.storeId,
        customerName: updatedOrder.customerName,
        customerPhone: updatedOrder.customerPhone,
        customerAddress: updatedOrder.customerAddress,
        items: updatedOrder.items,
        deliveryFee: updatedOrder.deliveryFee,
        total: updatedOrder.total,
        status: updatedOrder.status,
        paymentMethod: updatedOrder.paymentMethod,
        createdAt: updatedOrder.createdAt,
      },
      savedItems.map((item) => ({
        id: item.id,
        productId: item.productId,
        productName: item.productName,
        quantity: item.quantity,
        price: item.priceAtPurchase,
      })),
    );
    if (!syncResult.ok) console.warn('Order status committed in PostgreSQL but Supabase sync failed:', syncResult.error);
  } catch (syncError) {
    console.warn('Order status committed in PostgreSQL but Supabase sync threw:', syncError);
  }

  return updatedOrder;
}

export async function getLastOrderForCustomer(storeId: number, customerId: number) {
  const [lastOrder] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.storeId, storeId), eq(orders.customerId, customerId)))
    .orderBy(desc(orders.createdAt))
    .limit(1);
  return lastOrder || null;
}
