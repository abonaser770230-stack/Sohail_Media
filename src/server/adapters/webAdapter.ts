import { handleIncomingMessage, type BotChannelType, type BotResponse } from '../botEngine.ts';

export async function handleWebBotMessage(params: {
  storeId: number;
  sessionId: string;
  channel?: BotChannelType;
  messageText: string;
  actionId?: string;
}): Promise<BotResponse> {
  return handleIncomingMessage(
    params.channel || 'web',
    params.storeId,
    params.sessionId,
    params.messageText,
    params.actionId,
  );
}
