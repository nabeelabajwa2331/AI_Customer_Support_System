// Errors never include the access token or the raw response.
import { whatsappConfig } from './whatsapp.config.js';

const GRAPH_BASE = 'https://graph.facebook.com';
const REQUEST_TIMEOUT_MS = 15_000;

export const MAX_MESSAGE_LENGTH = 4096;

export class WhatsAppApiError extends Error {
  constructor(
    readonly status: number,
    description: string,
  ) {
    super(`WhatsApp API request failed (${status}): ${description}`);
    this.name = 'WhatsAppApiError';
  }
}

export async function callGraph<T>(
  path: string,
  { method = 'POST', body }: { method?: 'GET' | 'POST'; body?: Record<string, unknown> } = {},
): Promise<T> {
  const { accessToken, graphApiVersion } = whatsappConfig();
  if (!accessToken) throw new WhatsAppApiError(0, 'access token is not configured');

  let response: Response;
  try {
    response = await fetch(`${GRAPH_BASE}/${graphApiVersion}/${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const reason =
      error instanceof Error && error.name === 'TimeoutError' ? 'timed out' : 'network error';
    throw new WhatsAppApiError(0, reason);
  }

  const payload = (await response.json().catch(() => null)) as
    (T & { error?: { message?: string; code?: number } }) | null;

  if (!response.ok || !payload || payload.error) {
    const detail = payload?.error
      ? `${payload.error.message ?? 'error'} (code ${payload.error.code ?? '?'})`
      : 'unknown error';
    throw new WhatsAppApiError(response.status, detail);
  }
  return payload;
}

export function splitMessage(text: string, limit = MAX_MESSAGE_LENGTH): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    const cut = Math.max(
      window.lastIndexOf('\n\n'),
      window.lastIndexOf('\n'),
      window.lastIndexOf(' '),
    );
    const at = cut > limit / 2 ? cut : limit;
    parts.push(rest.slice(0, at).trimEnd());
    rest = rest.slice(at).trimStart();
  }
  if (rest.length > 0) parts.push(rest);
  return parts;
}

/** `to` is the customer's number, digits only. */
export async function sendText(to: string, text: string): Promise<void> {
  const { phoneNumberId } = whatsappConfig();
  for (const part of splitMessage(text)) {
    await callGraph(`${phoneNumberId}/messages`, {
      body: {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'text',
        text: { body: part, preview_url: false },
      },
    });
  }
}

/** Shows the blue ticks. Best effort. */
export async function markRead(messageId: string): Promise<void> {
  const { phoneNumberId } = whatsappConfig();
  await callGraph(`${phoneNumberId}/messages`, {
    body: { messaging_product: 'whatsapp', status: 'read', message_id: messageId },
  }).catch(() => undefined);
}
