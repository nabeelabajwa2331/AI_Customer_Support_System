import { config } from '../../config/env.js';
import type { WhatsAppConfig } from '../../config/env.js';

export const WHATSAPP_WEBHOOK_PATH = '/api/whatsapp/webhook';

// A function, so tests can enable the channel without env changes.
export function whatsappConfig(): WhatsAppConfig {
  return config.whatsapp;
}

export function whatsappEnabled(): boolean {
  const { accessToken, phoneNumberId, appSecret, verifyToken } = whatsappConfig();
  return Boolean(accessToken && phoneNumberId && appSecret && verifyToken);
}
