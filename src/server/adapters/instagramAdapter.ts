import { and, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { botChannels } from '../../db/schema.ts';
import { decryptToken } from '../crypto.ts';
import { handleIncomingMessage, type BotResponse } from '../botEngine.ts';

export function formatInstagramQuickReplies(recipientId: string, reply: BotResponse) {
  const quickReplies = reply.buttons.slice(0, 13).map((b) => ({
    content_type: 'text',
    title: b.title.slice(0, 20),
    payload: b.id,
  }));

  return {
    recipient: { id: recipientId },
    message:
      quickReplies.length > 0
        ? { text: reply.text, quick_replies: quickReplies }
        : { text: reply.text },
  };
}

export async function processInstagramWebhook(storeId: number, body: Record<string, unknown>) {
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

  const reply = await handleIncomingMessage('instagram', storeId, senderId, messageText, actionId);
  const igPayload = formatInstagramQuickReplies(senderId, reply);

  const [channelRow] = await db
    .select()
    .from(botChannels)
    .where(and(eq(botChannels.storeId, storeId), eq(botChannels.channel, 'instagram')))
    .limit(1);

  const token = channelRow?.accessTokenEncrypted
    ? decryptToken(channelRow.accessTokenEncrypted)
    : '';

  if (token && !channelRow?.testMode) {
    await fetch(`https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(igPayload),
    });
  }

  return { reply, igPayload, testMode: channelRow?.testMode ?? true };
}
