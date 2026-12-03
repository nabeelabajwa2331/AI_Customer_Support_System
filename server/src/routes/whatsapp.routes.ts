import { createHmac, timingSafeEqual } from 'node:crypto';

import { Router } from 'express';

import {
  createLinkCode,
  linkedNumberHint,
  unlinkWhatsApp,
} from '../channels/whatsapp/link.service.js';
import { handleWhatsAppMessage, type IncomingMessage } from '../channels/whatsapp/whatsapp.bot.js';
import { whatsappConfig, whatsappEnabled } from '../channels/whatsapp/whatsapp.config.js';
import { AppError } from '../lib/errors.js';
import { authenticate } from '../middleware/authenticate.js';
import { ticketRateLimiter } from '../middleware/rateLimits.js';

export const whatsappRouter = Router();

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function validSignature(rawBody: Buffer | undefined, header: string | undefined): boolean {
  const { appSecret } = whatsappConfig();
  if (!rawBody || !appSecret || !header?.startsWith('sha256=')) return false;
  const expected = `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  return safeEqual(header, expected);
}

/** Text and other messages from a Cloud API webhook payload; statuses are ignored. */
export function extractMessages(payload: unknown): IncomingMessage[] {
  const entries = (payload as { entry?: unknown[] })?.entry;
  if (!Array.isArray(entries)) return [];

  return entries.flatMap((entry) =>
    ((entry as { changes?: unknown[] })?.changes ?? []).flatMap((change) => {
      const value = (change as { field?: string; value?: { messages?: unknown[] } }) ?? {};
      if (value.field !== 'messages' || !Array.isArray(value.value?.messages)) return [];
      return value.value.messages.flatMap((raw) => {
        const message = raw as {
          id?: unknown;
          from?: unknown;
          type?: unknown;
          text?: { body?: unknown };
        };
        if (typeof message.id !== 'string' || typeof message.from !== 'string') return [];
        return [
          {
            id: message.id,
            from: message.from,
            type: typeof message.type === 'string' ? message.type : 'unknown',
            ...(typeof message.text?.body === 'string' ? { text: message.text.body } : {}),
          },
        ];
      });
    }),
  );
}

/** Delivery failures Meta reports later, e.g. a reply that could not reach the customer. */
export function extractFailedStatuses(payload: unknown): string[] {
  const entries = (payload as { entry?: unknown[] })?.entry;
  if (!Array.isArray(entries)) return [];

  return entries.flatMap((entry) =>
    ((entry as { changes?: unknown[] })?.changes ?? []).flatMap((change) => {
      const statuses = (change as { value?: { statuses?: unknown[] } })?.value?.statuses;
      if (!Array.isArray(statuses)) return [];
      return statuses.flatMap((raw) => {
        const status = raw as {
          status?: unknown;
          recipient_id?: unknown;
          errors?: Array<{ code?: unknown; title?: unknown; error_data?: { details?: unknown } }>;
        };
        if (status.status !== 'failed') return [];
        const to = typeof status.recipient_id === 'string' ? status.recipient_id.slice(-4) : '????';
        const errors = (status.errors ?? [])
          .map(
            (e) =>
              `${String(e.title ?? 'error')} (code ${String(e.code ?? '?')})${typeof e.error_data?.details === 'string' ? `: ${e.error_data.details}` : ''}`,
          )
          .join('; ');
        return [`reply to ...${to} failed: ${errors || 'no details'}`];
      });
    }),
  );
}

const notFound = { success: false, code: 'NOT_FOUND', message: 'Not found' };

// Meta calls this once when the webhook is added in the dashboard.
whatsappRouter.get('/webhook', (req, res) => {
  const { verifyToken } = whatsappConfig();
  if (!whatsappEnabled() || !verifyToken) {
    res.status(404).json(notFound);
    return;
  }
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && typeof token === 'string' && safeEqual(token, verifyToken)) {
    res
      .status(200)
      .type('text/plain')
      .send(typeof challenge === 'string' ? challenge : '');
    return;
  }
  res.status(403).json({ success: false, code: 'FORBIDDEN', message: 'Verification failed' });
});

// Acknowledged before handling, because answering can take longer than Meta waits.
whatsappRouter.post('/webhook', (req, res) => {
  if (!whatsappEnabled()) {
    res.status(404).json(notFound);
    return;
  }
  if (!validSignature(req.rawBody, req.get('X-Hub-Signature-256'))) {
    // Usually a wrong WHATSAPP_APP_SECRET when it happens to every call.
    console.warn('[whatsapp] Rejected a webhook call with a missing or invalid signature.');
    res.status(401).json({ success: false, code: 'UNAUTHORIZED', message: 'Bad signature' });
    return;
  }

  res.status(200).json({ ok: true });
  const messages = extractMessages(req.body);
  for (const message of messages) {
    console.log(`[whatsapp] Received a ${message.type} message from ...${message.from.slice(-4)}.`);
  }
  for (const failure of extractFailedStatuses(req.body))
    console.warn(`[whatsapp] Meta reports: ${failure}`);
  for (const message of messages) void handleWhatsAppMessage(message);
});

whatsappRouter.get('/link', authenticate, async (req, res) => {
  const enabled = whatsappEnabled();
  const hint = enabled ? await linkedNumberHint(req.user!.id) : null;
  res.status(200).json({
    success: true,
    enabled,
    businessNumber: enabled ? whatsappConfig().businessNumber : null,
    linked: hint !== null,
    linkedNumber: hint,
  });
});

whatsappRouter.post('/link-code', authenticate, ticketRateLimiter, async (req, res) => {
  if (!whatsappEnabled()) {
    throw new AppError(503, 'WHATSAPP_NOT_CONFIGURED', 'WhatsApp is not set up on this server.');
  }
  const { code, expiresAt } = await createLinkCode(req.user!.id);
  const { businessNumber } = whatsappConfig();
  const message = `LINK ${code}`;
  res.status(201).json({
    success: true,
    code,
    message,
    expiresAt,
    businessNumber,
    deepLink: businessNumber
      ? `https://wa.me/${businessNumber}?text=${encodeURIComponent(message)}`
      : null,
  });
});

whatsappRouter.delete('/link', authenticate, async (req, res) => {
  await unlinkWhatsApp({ userId: req.user!.id });
  res.status(200).json({ success: true });
});
