// Minimal Telegram Bot API client. Messages are sent as plain text (no
// parse_mode), so model output can never be interpreted as Telegram markup.
// Errors never include the request URL, because it contains the bot token.
import { telegramConfig } from './telegram.config.js';

const API_BASE = 'https://api.telegram.org';
const REQUEST_TIMEOUT_MS = 15_000;

/** Telegram rejects messages longer than this. */
export const MAX_MESSAGE_LENGTH = 4096;

export class TelegramApiError extends Error {
  constructor(
    readonly method: string,
    readonly status: number,
    description: string,
  ) {
    super(`Telegram ${method} failed (${status}): ${description}`);
    this.name = 'TelegramApiError';
  }
}

export async function callTelegram<T>(
  method: string,
  body: Record<string, unknown>,
  { timeoutMs = REQUEST_TIMEOUT_MS }: { timeoutMs?: number } = {},
): Promise<T> {
  const token = telegramConfig().botToken;
  if (!token) throw new TelegramApiError(method, 0, 'bot token is not configured');

  let response: Response;
  try {
    response = await fetch(`${API_BASE}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    // Deliberately not the original error: it can contain the URL.
    const reason =
      error instanceof Error && error.name === 'TimeoutError' ? 'timed out' : 'network error';
    throw new TelegramApiError(method, 0, reason);
  }

  const payload = (await response.json().catch(() => null)) as {
    ok?: boolean;
    result?: T;
    description?: string;
  } | null;

  if (!response.ok || !payload?.ok) {
    throw new TelegramApiError(method, response.status, payload?.description ?? 'unknown error');
  }
  return payload.result as T;
}

/** Splits text into Telegram-sized parts, preferring paragraph and line breaks. */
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

export async function sendMessage(chatId: string, text: string): Promise<void> {
  for (const part of splitMessage(text)) {
    await callTelegram('sendMessage', {
      chat_id: chatId,
      text: part,
      link_preview_options: { is_disabled: true },
    });
  }
}

/** Shows "typing..." while the answer is prepared. Best effort. */
export async function sendTyping(chatId: string): Promise<void> {
  await callTelegram('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(
    () => undefined,
  );
}
