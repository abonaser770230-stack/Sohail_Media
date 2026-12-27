import { pool } from '../../db/index.ts';
import { handleIncomingMessage, type BotResponse } from '../botEngine.ts';
import {
  processSuperAdminMerchantDecision,
  sendAdminWhatsAppText,
  sendWhatsAppViaUltraMsg,
} from '../securityService.ts';
import { normalizeYemenPhone, SUPER_ADMIN_PHONES } from '../../shared/whatsappConfig.ts';

export interface ResolvedWhatsAppStore {
  id: number;
  name: string;
  storeCode: string | null;
  status: string;
  whatsapp: string;
  notifyWhatsappPhone: string;
  ownerPhone: string;
  phone: string;
}

async function getStoreColumnsSafe(): Promise<Set<string>> {
  const res = await pool.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'stores'`,
  );
  return new Set(res.rows.map((r: { column_name: string }) => r.column_name));
}

async function tableExistsSafe(tableName: string): Promise<boolean> {
  const res = await pool.query(`SELECT to_regclass($1) AS tbl`, [`public.${tableName}`]);
  return Boolean(res.rows?.[0]?.tbl);
}

async function loadSafeStoresForMatch(storeIdFilter?: number): Promise<ResolvedWhatsAppStore[]> {
  const cols = await getStoreColumnsSafe();
  if (!cols.has('id') || !cols.has('name')) return [];

  const candidateCols = [
    'id',
    'name',
    'store_code',
    'status',
    'whatsapp',
    'notify_whatsapp_phone',
    'owner_phone',
    'phone',
  ].filter((c) => cols.has(c));

  const sql =
    storeIdFilter !== undefined
      ? `SELECT ${candidateCols.join(', ')} FROM public.stores WHERE id = $1 LIMIT 1`
      : `SELECT ${candidateCols.join(', ')} FROM public.stores`;
  const res = storeIdFilter !== undefined ? await pool.query(sql, [storeIdFilter]) : await pool.query(sql);

  return res.rows.map((r: Record<string, unknown>) => ({
    id: Number(r.id),
    name: String(r.name || ''),
    storeCode: r.store_code ? String(r.store_code) : null,
    status: cols.has('status') && r.status ? String(r.status) : 'active',
    whatsapp: cols.has('whatsapp') && r.whatsapp ? String(r.whatsapp) : '',
    notifyWhatsappPhone:
      cols.has('notify_whatsapp_phone') && r.notify_whatsapp_phone
        ? String(r.notify_whatsapp_phone)
        : '',
    ownerPhone: cols.has('owner_phone') && r.owner_phone ? String(r.owner_phone) : '',
    phone: cols.has('phone') && r.phone ? String(r.phone) : '',
  }));
}

export async function resolveStoreByWhatsAppNumber(
  rawToPhone?: string | null,
): Promise<ResolvedWhatsAppStore | null> {
  const norm = normalizeYemenPhone(rawToPhone);
  if (!norm) return null;

  if (await tableExistsSafe('bot_channels')) {
    try {
      const waChannelsRes = await pool.query(
        `SELECT store_id, phone_number_or_page_id FROM public.bot_channels WHERE channel = 'whatsapp' AND is_active = TRUE`,
      );
      const matchedChan = waChannelsRes.rows.find(
        (c: { store_id: number; phone_number_or_page_id: string }) =>
          normalizeYemenPhone(c.phone_number_or_page_id) === norm,
      );
      if (matchedChan) {
        const [st] = await loadSafeStoresForMatch(Number(matchedChan.store_id));
        if (st && st.status !== 'suspended' && st.status !== 'pending') return st;
      }
    } catch {
      // Fallback gracefully to stores lookup if bot_channels columns differ
    }
  }

  const allStores = await loadSafeStoresForMatch();
  const matchedStore = allStores.find(
    (s) =>
      s.status !== 'suspended' &&
      s.status !== 'pending' &&
      (normalizeYemenPhone(s.whatsapp) === norm ||
        normalizeYemenPhone(s.notifyWhatsappPhone) === norm ||
        normalizeYemenPhone(s.ownerPhone) === norm ||
        normalizeYemenPhone(s.phone) === norm),
  );
  return matchedStore || null;
}

export function extractIncomingWhatsAppFields(body: Record<string, unknown>): {
  from: string;
  to: string;
  messageText: string;
  actionId?: string;
} | null {
  // 1) Meta WhatsApp Cloud API format
  const entry = Array.isArray(body.entry) ? body.entry[0] : null;
  const changes = entry && Array.isArray(entry.changes) ? entry.changes[0] : null;
  const value = changes?.value;
  const msg = Array.isArray(value?.messages) ? value.messages[0] : null;
  if (msg) {
    const from = String(msg.from || '');
    const to = String(value?.metadata?.display_phone_number || value?.metadata?.phone_number_id || '');
    let messageText = '';
    let actionId: string | undefined;

    if (msg.type === 'text') {
      messageText = String(msg.text?.body || '');
    } else if (msg.type === 'interactive') {
      const reply = msg.interactive?.button_reply || msg.interactive?.list_reply;
      actionId = reply?.id ? String(reply.id) : undefined;
      messageText = reply?.title ? String(reply.title) : '';
    } else if (msg.type === 'location' && msg.location) {
      const lat = Number(msg.location.latitude);
      const lng = Number(msg.location.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        messageText = `https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
      }
    }
    return { from, to, messageText, actionId };
  }

  // 2) UltraMsg webhook format ({ data: { from, to, body, type, lat, lng } })
  const data = (body.data && typeof body.data === 'object' ? body.data : body) as Record<string, unknown>;
  const rawFrom = String(data.from || '');
  const rawTo = String(data.to || data.recipient || data.businessPhone || '');
  const rawType = String(data.type || 'chat');
  if (rawFrom && (data.body !== undefined || (data.lat !== undefined && data.lng !== undefined))) {
    const cleanFrom = rawFrom.replace(/@c\.us$/i, '').replace(/\D/g, '');
    const cleanTo = rawTo.replace(/@c\.us$/i, '').replace(/\D/g, '');
    let messageText = String(data.body || '');
    if (rawType === 'location' && data.lat !== undefined && data.lng !== undefined) {
      const lat = Number(data.lat);
      const lng = Number(data.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        messageText = `https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
      }
    }
    return {
      from: cleanFrom,
      to: cleanTo,
      messageText,
      actionId: data.actionId ? String(data.actionId) : undefined,
    };
  }

  return null;
}

export function formatWhatsAppPayload(to: string, reply: BotResponse) {
  const effectiveButtons =
    reply.products && reply.products.length > 0
      ? [
          ...reply.products.slice(0, 9).map((p) => ({
            id: `order_product_${p.id}`,
            title: `${p.name} - ${p.priceFormatted}`.slice(0, 24),
          })),
          ...reply.buttons,
        ]
      : reply.buttons;

  if (effectiveButtons.length <= 3 && effectiveButtons.length > 0) {
    return {
      messaging_product: 'whatsapp',
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: reply.text },
        action: {
          buttons: effectiveButtons.map((b) => ({
            type: 'reply',
            reply: { id: b.id, title: b.title.slice(0, 20) },
          })),
        },
      },
    };
  }

  if (effectiveButtons.length > 3) {
    return {
      messaging_product: 'whatsapp',
      to,
      type: 'interactive',
      interactive: {
        type: 'list',
        body: { text: reply.text },
        action: {
          button: (reply.listTitle || 'القائمة الرئيسية 📋').slice(0, 20),
          sections: [
            {
              title: 'القائمة التفاعلية',
              rows: effectiveButtons.slice(0, 10).map((b) => ({
                id: b.id,
                title: b.title.slice(0, 24),
              })),
            },
          ],
        },
      },
    };
  }

  return {
    messaging_product: 'whatsapp',
    to,
    type: 'text',
    text: { body: reply.text },
  };
}

export async function processWhatsAppWebhook(storeId: number, body: Record<string, unknown>) {
  const extracted = extractIncomingWhatsAppFields(body);
  if (!extracted) return null;

  const { from, messageText, actionId } = extracted;

  // Intercept Super Admin [قبول] / [رفض] button clicks from WhatsApp strictly for SUPER_ADMIN_PHONES
  const normalizedFrom = normalizeYemenPhone(from) || '';
  if (
    actionId &&
    normalizedFrom &&
    (SUPER_ADMIN_PHONES as readonly string[]).includes(normalizedFrom)
  ) {
    const decisionMatch = /^(approve|reject)_merchant_(\d+)$/.exec(actionId);
    if (decisionMatch) {
      const action = decisionMatch[1] as 'approve' | 'reject';
      const accountId = Number(decisionMatch[2]);
      const updated = await processSuperAdminMerchantDecision({
        accountId,
        action,
        actorIdentifier: `whatsapp:${normalizedFrom}`,
      });
      const confirmText = updated
        ? action === 'approve'
          ? `✅ تم قبول التاجر ${updated.name} (${updated.phone || updated.email || updated.username}) وتفعيل حسابه.`
          : `⛔ تم رفض طلب التاجر ${updated.name} (${updated.phone || updated.email || updated.username}).`
        : 'لم يتم العثور على طلب التاجر أو تم التعامل معه مسبقاً.';
      await sendAdminWhatsAppText(confirmText);
      return { handledAdminDecision: true, action, accountId, updated: Boolean(updated), confirmText };
    }
  }

  const reply = await handleIncomingMessage('whatsapp', storeId, from, messageText, actionId);
  const waPayload = formatWhatsAppPayload(from, reply);

  let testMode = true;
  if (await tableExistsSafe('bot_channels')) {
    try {
      const chanRes = await pool.query(
        `SELECT test_mode FROM public.bot_channels WHERE store_id = $1 AND channel = 'whatsapp' LIMIT 1`,
        [storeId],
      );
      if (chanRes.rows?.[0]?.test_mode !== undefined) {
        testMode = Boolean(chanRes.rows[0].test_mode);
      }
    } catch {
      testMode = true;
    }
  }

  const outboundLines = [reply.text];
  if (reply.buttons && reply.buttons.length > 0) {
    outboundLines.push('', ...reply.buttons.map((b) => `• ${b.title}`));
  }
  if (reply.navButtons && reply.navButtons.length > 0) {
    outboundLines.push('', reply.navButtons.map((n) => `[${n.title}]`).join(' '));
  }
  const outboundText = outboundLines.join('\n');

  const ultraRes = await sendWhatsAppViaUltraMsg(from, outboundText);
  return { reply, waPayload, ultraMsgStatus: ultraRes.status, testMode };
}
