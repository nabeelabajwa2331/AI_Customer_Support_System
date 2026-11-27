import { config } from '../../config/env.js';
import type { TelegramConfig } from '../../config/env.js';

/** Read through a function so tests can enable the channel without env changes. */
export function telegramConfig(): TelegramConfig {
  return config.telegram;
}

export function telegramEnabled(): boolean {
  const { botToken, webhookSecret } = telegramConfig();
  return Boolean(botToken && webhookSecret);
}
