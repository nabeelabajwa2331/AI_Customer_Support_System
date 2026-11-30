// npm run whatsapp -- check | send <number> <message>
import 'dotenv/config';

import { callGraph, sendText } from '../channels/whatsapp/whatsapp.client.js';
import { whatsappConfig, whatsappEnabled } from '../channels/whatsapp/whatsapp.config.js';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function check(): Promise<void> {
  const { phoneNumberId, businessNumber } = whatsappConfig();
  const info = await callGraph<{ display_phone_number?: string; verified_name?: string }>(
    `${phoneNumberId}?fields=display_phone_number,verified_name`,
    { method: 'GET' },
  );
  console.log(`Connected: ${info.verified_name ?? '(no name)'} ${info.display_phone_number ?? ''}`);

  const digits = (info.display_phone_number ?? '').replace(/\D/g, '');
  if (!businessNumber) {
    console.log(`Tip: set WHATSAPP_BUSINESS_NUMBER=${digits} for one-tap links in Settings.`);
  } else if (digits && businessNumber !== digits) {
    console.warn(
      `Warning: WHATSAPP_BUSINESS_NUMBER is ${businessNumber}, but this number is ${digits}.`,
    );
  }
  console.log('Webhook path: /api/whatsapp/webhook');
}

async function main(): Promise<void> {
  if (!whatsappEnabled()) {
    fail(
      'Set WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN in server/.env first.',
    );
  }

  const [command, to, ...words] = process.argv.slice(2);
  switch (command) {
    case 'check':
      return check();
    case 'send':
      if (!to || words.length === 0) fail('Usage: npm run whatsapp -- send 923001234567 Hello');
      await sendText(to.replace(/\D/g, ''), words.join(' '));
      console.log('Sent.');
      return;
    default:
      fail('Usage: npm run whatsapp -- check | send <number> <message>');
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
