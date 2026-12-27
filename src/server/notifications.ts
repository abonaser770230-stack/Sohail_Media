import { and, eq, gt, lt } from 'drizzle-orm';
import { db, pool } from '../db/index.ts';
import { notifications, orders, stores } from '../db/schema.ts';
import { dispatchSmsFromServer, sendWhatsAppViaUltraMsg } from './securityService.ts';
import { ORDER_STATUS_META, formatYER, formatYemenDateTime } from '../shared/catalogData.ts';

interface MerchantOrderPayload {
  storeId: number;
  orderId: number;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  itemsSummary: string;
  total: number;
  paymentLabel: string;
}

export async function notifyMerchantNewOrder(payload: MerchantOrderPayload): Promise<void> {
  const [store] = await db.select().from(stores).where(eq(stores.id, payload.storeId)).limit(1);
  if (!store) return;

  const title = `طلب جديد! 🛎️ #${payload.orderNumber}`;
  const body = `طلب جديد! 🛎️\nمتجر: ${store.name}\nالتوقيت (اليمن): ${formatYemenDateTime(new Date())}\nزبون: ${payload.customerName}\nرقم: ${payload.customerPhone}\nموقع: ${payload.customerAddress}\nالطلب: ${payload.itemsSummary}\nالإجمالي: ${formatYER(payload.total)} (${payload.paymentLabel})`;

  // 1. FIRST: UltraMsg WhatsApp notification to merchant's WhatsApp
  const waRecipient =
    store.whatsapp || store.notifyWhatsappPhone || store.ownerPhone || store.phone;
  let waStatus: 'sent' | 'preview_only' | 'failed' = 'preview_only';
  if (waRecipient) {
    const waRes = await sendWhatsAppViaUltraMsg(waRecipient, body);
    waStatus = waRes.status;
    await db.insert(notifications).values({
      storeId: store.id,
      orderId: payload.orderId,
      recipientType: 'merchant',
      channel: 'whatsapp',
      title: `${title} (UltraMsg)`,
      body,
      status: waStatus === 'sent' ? 'sent' : waStatus === 'failed' ? 'failed' : 'test_mode',
      isRead: false,
    });
  }

  // 2. SECOND: In-app dashboard alert
  await db.insert(notifications).values({
    storeId: store.id,
    orderId: payload.orderId,
    recipientType: 'merchant',
    channel: 'web',
    title,
    body,
    status: 'sent',
    isRead: false,
  });

  // 3. THIRD (BACKUP ONLY): SMS via the configured SMS gateway if UltraMsg did not accept the message
  const smsRecipient = store.ownerPhone || store.notifySmsPhone || store.phone;
  if (smsRecipient && waStatus !== 'sent') {
    const smsText = `طلب جديد #${payload.orderNumber} في متجرك (${store.name}) بقيمة ${formatYER(payload.total)} من ${payload.customerName} (${payload.customerPhone}).`;
    const smsRes = await dispatchSmsFromServer(smsRecipient, smsText, `new-order-${payload.orderId}`);
    await db.insert(notifications).values({
      storeId: store.id,
      orderId: payload.orderId,
      recipientType: 'merchant',
      channel: 'sms',
      title: `SMS احتياطي إلى ${smsRecipient}`,
      body: smsText,
      status: smsRes.status === 'sent' ? 'sent' : smsRes.status === 'failed' ? 'failed' : 'test_mode',
      isRead: false,
    });
  }

  // 4. Optional Telegram notification if configured by merchant
  const telegramToken = process.env['TELEGRAM_BOT_TOKEN'];
  if (store.notifyTelegramChatId) {
    let status: 'sent' | 'test_mode' | 'failed' = 'test_mode';
    if (telegramToken && !store.testMode) {
      try {
        const resp = await fetch(`https://api.telegram.org/bot${telegramToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: store.notifyTelegramChatId,
            text: body,
            reply_markup: {
              inline_keyboard: [
                [
                  { text: 'قبول ✅', callback_data: `accept:${payload.orderId}` },
                  { text: 'رفض ❌', callback_data: `reject:${payload.orderId}` },
                ],
              ],
            },
          }),
        });
        status = resp.ok ? 'sent' : 'failed';
      } catch (err) {
        console.error('Telegram send failed:', err);
        status = 'failed';
      }
    }
    await db.insert(notifications).values({
      storeId: store.id,
      orderId: payload.orderId,
      recipientType: 'merchant',
      channel: 'telegram',
      title,
      body,
      status,
      isRead: false,
    });
  }
}

export async function notifyCustomerStatusChange(params: {
  storeId: number;
  orderId: number;
  orderNumber: string;
  customerPhone: string;
  channel: string;
  status: string;
}): Promise<void> {
  const meta = ORDER_STATUS_META[params.status] || ORDER_STATUS_META.received;
  const title = `${meta.emoji} تحديث طلبك #${params.orderNumber} — ${meta.label}`;
  const body = `${meta.emoji} ${meta.customerMsg}\nرقم الطلب للتتبع: ${params.orderNumber}`;

  // In-app notification is separate from the actual WhatsApp delivery result.
  await db.insert(notifications).values({
    storeId: params.storeId,
    orderId: params.orderId,
    recipientType: 'customer',
    channel: 'web',
    title,
    body,
    status: 'sent',
    isRead: false,
  });

  if (params.customerPhone) {
    const waRes = await sendWhatsAppViaUltraMsg(params.customerPhone, `${title}\n${body}`);
    await db.insert(notifications).values({
      storeId: params.storeId,
      orderId: params.orderId,
      recipientType: 'customer',
      channel: 'whatsapp',
      title: `${title} (WhatsApp)`,
      body,
      status: waRes.status === 'sent' ? 'sent' : waRes.status === 'failed' ? 'failed' : 'test_mode',
      isRead: false,
    });
  }
}

export async function escalateUnacceptedOrders(): Promise<number> {
  const lockClient = await pool.connect();
  let lockAcquired = false;
  try {
    const lockResult = await lockClient.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [741852964],
    );
    lockAcquired = Boolean(lockResult.rows[0]?.locked);
    if (!lockAcquired) return 0;

    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    const overdueOrders = await db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.status, 'received'),
          eq(orders.escalationSent, false),
          lt(orders.createdAt, fiveMinutesAgo),
        ),
      );

    let escalated = 0;
    for (const order of overdueOrders) {
      // Use the same per-order advisory lock as status transitions. This closes
      // the gap between the final status check and external notification delivery.
      const orderLock = await lockClient.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock($1, $2) AS locked',
        [741852966, order.id],
      );
      if (!orderLock.rows[0]?.locked) continue;
      try {
        // Avoid retrying a known failed delivery every minute; retry after a short cooldown.
        const recentAttempt = await db
          .select({ id: notifications.id })
          .from(notifications)
          .where(
            and(
              eq(notifications.orderId, order.id),
              eq(notifications.recipientType, 'merchant'),
              eq(notifications.title, `🚨 تصعيد طلب #${order.orderNumber}`),
              gt(notifications.createdAt, new Date(Date.now() - 10 * 60 * 1000)),
            ),
          )
          .limit(1);
        if (recentAttempt.length > 0) continue;

        const [currentOrder] = await db
          .select({ status: orders.status, escalationSent: orders.escalationSent })
          .from(orders)
          .where(eq(orders.id, order.id))
          .limit(1);
        if (!currentOrder || currentOrder.status !== 'received' || currentOrder.escalationSent) continue;

        const [store] = await db.select().from(stores).where(eq(stores.id, order.storeId)).limit(1);
        if (!store) continue;

        const targetPhone = store.ownerPhone || store.notifySmsPhone || store.phone;
        const message = `تنبيه عاجل: لديك طلب جديد #${order.orderNumber} في متجر ${store.name} بمبلغ ${formatYER(order.total)} لم يتم قبوله منذ 5 دقائق!`;
        const waResult = targetPhone
          ? await sendWhatsAppViaUltraMsg(targetPhone, message)
          : { status: 'failed' as const, hasGateway: false, errorReason: 'No merchant phone' };
        const smsResult = waResult.status === 'sent' || !targetPhone
          ? { status: 'preview_only' as const, hasGateway: false, errorReason: '' }
          : await dispatchSmsFromServer(targetPhone, message, `order-escalation-${order.id}`);
        const delivered = waResult.status === 'sent' || smsResult.status === 'sent';
        const status = delivered ? 'sent' : waResult.status === 'failed' || smsResult.status === 'failed' ? 'failed' : 'test_mode';

        await db.insert(notifications).values({
          storeId: store.id,
          orderId: order.id,
          recipientType: 'merchant',
          channel: waResult.status === 'sent' ? 'whatsapp' : 'sms',
          title: `🚨 تصعيد طلب #${order.orderNumber}`,
          body: message,
          status,
          isRead: false,
        });

        if (delivered) {
          await db.update(orders)
            .set({ escalationSent: true })
            .where(and(eq(orders.id, order.id), eq(orders.status, 'received'), eq(orders.escalationSent, false)));
          escalated++;
        }
      } finally {
        await lockClient.query('SELECT pg_advisory_unlock($1, $2)', [741852966, order.id]).catch(() => undefined);
      }
    }

    return escalated;
  } finally {
    if (lockAcquired) {
      await lockClient.query('SELECT pg_advisory_unlock($1)', [741852964]).catch(() => undefined);
    }
    lockClient.release();
  }
}
