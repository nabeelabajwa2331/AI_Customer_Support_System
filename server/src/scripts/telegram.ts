// Telegram bot setup and local testing.
//
//   npm run telegram -- webhook https://your-api.onrender.com   register the webhook (production)
//   npm run telegram -- info                                    show the bot and webhook status
//   npm run telegram -- delete-webhook                          stop sending updates to the webhook
//   npm run telegram -- poll                                    run the bot locally, no public URL needed
//
// Needs TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET in server/.env (or the
// environment). "poll" removes any webhook first, because Telegram delivers
// updates either to a webhook or by polling, not both.
import 'dotenv/config';

import { handleTelegramUpdate, type TelegramUpdate } from '../channels/telegram/telegram.bot.js';
import { callTelegram } from '../channels/telegram/telegram.client.js';
import { telegramConfig, telegramEnabled } from '../channels/telegram/telegram.config.js';
import { prisma } from '../lib/prisma.js';

const POLL_TIMEOUT_SECONDS = 30;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function describeBot(): Promise<void> {
  const me = await callTelegram<{ username: string; first_name: string }>('getMe', {});
  console.log(`Bot: @${me.username} (${me.first_name})`);
  const configured = telegramConfig().botUsername;
  if (configured && configured.toLowerCase() !== me.username.toLowerCase()) {
    console.warn(
      `Warning: TELEGRAM_BOT_USERNAME is "${configured}" but the token belongs to @${me.username}.`,
    );
  } else if (!configured) {
    console.log(
      `Tip: set TELEGRAM_BOT_USERNAME=${me.username} so Settings can show a one-tap link.`,
    );
  }
}

async function setWebhook(baseUrl: string | undefined): Promise<void> {
  if (!baseUrl) fail('Usage: npm run telegram -- webhook https://your-api.onrender.com');
  let url: URL;
  try {
    url = new URL('/api/telegram/webhook', baseUrl.replace(/\/+$/, '').replace(/\/api$/, '') + '/');
  } catch {
    fail(`Not a valid URL: ${baseUrl}`);
  }
  if (url.protocol !== 'https:') fail('Telegram requires an https:// URL.');

  await callTelegram('setWebhook', {
    url: url.toString(),
    secret_token: telegramConfig().webhookSecret,
    allowed_updates: ['message'],
    drop_pending_updates: true,
  });
  console.log(`Webhook set to ${url.toString()}`);
  await describeBot();
}

async function info(): Promise<void> {
  await describeBot();
  const webhook = await callTelegram<{
    url: string;
    pending_update_count: number;
    last_error_message?: string;
  }>('getWebhookInfo', {});
  console.log(
    `Webhook: ${webhook.url || '(none: use "poll" locally or "webhook <url>" when deployed)'}`,
  );
  console.log(`Waiting updates: ${webhook.pending_update_count}`);
  if (webhook.last_error_message) console.log(`Last delivery error: ${webhook.last_error_message}`);
}

async function poll(): Promise<void> {
  await callTelegram('deleteWebhook', { drop_pending_updates: false });
  await describeBot();
  console.log('Polling for messages. Press Ctrl+C to stop.');

  let offset = 0;
  let stopping = false;
  process.on('SIGINT', () => {
    stopping = true;
    console.log('\nStopping after the current request...');
  });

  while (!stopping) {
    try {
      const updates = await callTelegram<TelegramUpdate[]>(
        'getUpdates',
        { offset, timeout: POLL_TIMEOUT_SECONDS, allowed_updates: ['message'] },
        { timeoutMs: (POLL_TIMEOUT_SECONDS + 10) * 1000 },
      );
      for (const update of updates) {
        offset = update.update_id + 1;
        // Not awaited: one slow answer must not hold up other chats. The bot
        // keeps each chat's messages in order itself.
        void handleTelegramUpdate(update);
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : 'Polling failed');
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
  }
}

async function main(): Promise<void> {
  if (!telegramEnabled()) {
    fail('Set TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET in server/.env first.');
  }

  const [command, argument] = process.argv.slice(2);
  switch (command) {
    case 'webhook':
      return setWebhook(argument);
    case 'info':
      return info();
    case 'delete-webhook':
      await callTelegram('deleteWebhook', { drop_pending_updates: false });
      console.log('Webhook removed.');
      return;
    case 'poll':
      return poll();
    default:
      fail('Usage: npm run telegram -- <webhook URL | info | delete-webhook | poll>');
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
