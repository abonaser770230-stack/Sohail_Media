import { and, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { botChannels } from '../../db/schema.ts';
import { decryptToken } from '../crypto.ts';
import { handleIncomingMessage, type BotResponse } from '../botEngine.ts';

export const MESSENGER_PERSISTENT_MENU = [
  { type: 'postback', title: 'حدد الخدمة 📋', payload: 'show_services' },
  { type: 'postback', title: '🥦 تصفح الأقسام', payload: 'menu_categories' },
  { type: 'postback', title: '🛒 عرض السلة', payload: 'menu_cart' },
  { type: 'postback', title: '🧾 تتبع طلبي', payload: 'menu_track' },
];

export function formatMessengerQuickReplies(recipientId: string, reply: BotResponse) {
  const quickReplies = reply.buttons.slice(0, 13).map((b) => ({
    content_type: 'text',
    title: b.title.slice(0, 20),
    payload: b.id,
  }));

  return {
    recipient: { id: recipientId },
    messaging_type: 'RESPONSE',
    message:
      quickReplies.length > 0
        ? { text: reply.text, quick_replies: quickReplies }
        : { text: reply.text },
  };
}

export async function processMessengerWebhook(storeId: number, body: Record<string, unknown>) {
  const entry = Array.isArray(body.entry) ? body.entry[0] : null;
  const messaging = entry && Array.isArray(entry.messaging) ? entry.messaging[0] : null;
  if (!messaging?.sender?.id) return null;

  const senderId = String(messaging.sender.id);
  const messageText = String(messaging.message?.text || '');
  const actionId = messaging.message?.quick_reply?.payload
    ? String(messaging.message.quick_reply.payload)
    : messaging.postback?.payload
      ? String(messaging.postback.payload)
      : undefined;

  const reply = await handleIncomingMessage('messenger', storeId, senderId, messageText, actionId);
  const fbPayload = formatMessengerQuickReplies(senderId, reply);

  const [channelRow] = await db
    .select()
    .from(botChannels)
    .where(and(eq(botChannels.storeId, storeId), eq(botChannels.channel, 'messenger')))
    .limit(1);

  const token = channelRow?.accessTokenEncrypted
    ? decryptToken(channelRow.accessTokenEncrypted)
    : '';

  if (token && !channelRow?.testMode) {
    await fetch(`https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fbPayload),
    });
  }

  return {
    reply,
    fbPayload,
    persistentMenu: MESSENGER_PERSISTENT_MENU,
    testMode: channelRow?.testMode ?? true,
  };
}
