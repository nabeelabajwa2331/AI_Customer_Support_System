import { timingSafeEqual } from 'node:crypto';

import { Router } from 'express';

import {
  createLinkCode,
  isTelegramLinked,
  unlinkTelegram,
} from '../channels/telegram/link.service.js';
import { handleTelegramUpdate, type TelegramUpdate } from '../channels/telegram/telegram.bot.js';
import { telegramConfig, telegramEnabled } from '../channels/telegram/telegram.config.js';
import { AppError } from '../lib/errors.js';
import { authenticate } from '../middleware/authenticate.js';
import { ticketRateLimiter } from '../middleware/rateLimits.js';

export const telegramRouter = Router();

function sameSecret(received: string | undefined, expected: string): boolean {
  if (typeof received !== 'string') return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function assertEnabled(): void {
  if (!telegramEnabled()) {
    throw new AppError(503, 'TELEGRAM_NOT_CONFIGURED', 'Telegram is not set up on this server.');
  }
}

// Telegram calls this for every message. Only requests carrying the secret
// registered with setWebhook are accepted. The reply to Telegram is sent at
// once and the message is handled afterwards, because answering can take
// longer than Telegram waits; duplicates from Telegram retries are ignored.
telegramRouter.post('/webhook', (req, res) => {
  const { webhookSecret } = telegramConfig();
  if (!telegramEnabled() || !webhookSecret) {
    res.status(404).json({ success: false, code: 'NOT_FOUND', message: 'Not found' });
    return;
  }
  if (!sameSecret(req.get('X-Telegram-Bot-Api-Secret-Token'), webhookSecret)) {
    res.status(401).json({ success: false, code: 'UNAUTHORIZED', message: 'Unauthorized' });
    return;
  }

  res.status(200).json({ ok: true });
  void handleTelegramUpdate(req.body as TelegramUpdate);
});

// For the website's Settings page.
telegramRouter.get('/link', authenticate, async (req, res) => {
  const enabled = telegramEnabled();
  res.status(200).json({
    success: true,
    enabled,
    botUsername: enabled ? telegramConfig().botUsername : null,
    linked: enabled ? await isTelegramLinked(req.user!.id) : false,
  });
});

telegramRouter.post('/link-code', authenticate, ticketRateLimiter, async (req, res) => {
  assertEnabled();
  const { code, expiresAt } = await createLinkCode(req.user!.id);
  const { botUsername } = telegramConfig();
  res.status(201).json({
    success: true,
    code,
    expiresAt,
    botUsername,
    // Opens the bot and sends "/start CODE" with one tap.
    deepLink: botUsername ? `https://t.me/${botUsername}?start=${code}` : null,
  });
});

telegramRouter.delete('/link', authenticate, async (req, res) => {
  await unlinkTelegram({ userId: req.user!.id });
  res.status(200).json({ success: true });
});
