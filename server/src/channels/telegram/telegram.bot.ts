// The Telegram channel. Each private-chat text message becomes the same
// support turn the web chat uses (handleSupportTurn), so answers, evidence,
// escalation and logging are identical on both channels.
//
// Trust rules:
// - The chat is anonymous until linked with a one-time code from the website.
//   Unlinked chats get general policy answers only; no account data is read
//   and nothing is handed over in their name.
// - Once linked, every lookup uses the linked account's id, never message text.
// - Only private chats are served, so a linked account is never answered in a group.
import { NO_RELEVANT_EVIDENCE_ANSWER } from '../../ai/answer-phrases.js';
import { answerCustomerQuestion } from '../../ai/chat.service.js';
import { config } from '../../config/env.js';
import { detectEscalation } from '../../escalation/detector.js';
import { prisma } from '../../lib/prisma.js';
import { currentTelegramConversation } from '../../services/conversation.service.js';
import { handleSupportTurn } from '../../services/support-turn.service.js';
import type { SupportTurnResult } from '../../services/support-turn.service.js';
import { addTicketMessage, escalateConversation } from '../../services/tickets.service.js';
import { findLinkedUser, redeemLinkCode, unlinkTelegram } from './link.service.js';
import { sendMessage, sendTyping } from './telegram.client.js';

/** The parts of a Telegram Update this bot reads. */
export interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    chat: { id: number; type: string };
    from?: { id: number; is_bot?: boolean };
    text?: string;
  };
}

/** Longer messages are rejected rather than cut, same limit as the web chat box. */
export const MAX_TELEGRAM_QUESTION_LENGTH = 2_000;
const RATE_WINDOW_MS = 60_000;
const RECENT_UPDATE_LIMIT = 1_000;

export const TEXT = {
  welcomeUnlinked: [
    "Hi! I'm the support assistant.",
    '',
    'I can answer general questions about our policies right away. To check your own orders and refunds, or to reach a person, link your account:',
    '1. Sign in on the website and open Settings.',
    '2. Under Telegram, press "Connect Telegram".',
    '3. Send me the code it shows, like: /link ABCD2345',
  ].join('\n'),
  welcomeLinked: (name: string) =>
    `Hi ${name}! Ask me about your orders, refunds or our policies.\n\nCommands: /new starts a new conversation, /human hands it to a person, /unlink disconnects this chat.`,
  linked: (name: string) =>
    `Done! This chat is now linked to ${name}'s account. Ask me about your orders, refunds or our policies.`,
  badCode:
    "That code didn't work. Codes can be used once and expire after 10 minutes. Create a new one in Settings on the website and send /link followed by the code.",
  linkUsage: 'Send the code from Settings on the website, like: /link ABCD2345',
  unlinked:
    'This chat is no longer linked to your account. Send /start to see how to link it again.',
  notLinked: "This chat isn't linked to an account. Send /start to see how to link it.",
  newConversation: 'Started a new conversation. What can I help you with?',
  needsLinkForPerson:
    'A member of our team needs to look at this, and to hand it over I need to know your account. Please link this chat (send /start for the steps) or contact us through the website.',
  safetyFirst: 'If anyone is hurt or in danger, contact your local emergency services first.',
  generalOnly:
    '(Link your account to let me check your own orders and refunds. Send /start for the steps.)',
  tooLong: `That message is too long. Please keep questions under ${MAX_TELEGRAM_QUESTION_LENGTH} characters.`,
  textOnly: 'I can only read text messages. Please type your question.',
  rateLimited: 'You are sending messages quickly. Please wait a minute and try again.',
  failed: 'Sorry, something went wrong on our side. Please try again in a moment.',
  addedToRequest: (number: number) =>
    `Added to your request #${number}. A member of the team will reply here. Send /new to ask the assistant something else.`,
  handedOver: (number: number, alreadyOpen: boolean) =>
    alreadyOpen
      ? `Your conversation is already with our support team (request #${number}). Their replies will be sent to you here.`
      : `I've passed your conversation to our support team (request #${number}). Their replies will be sent to you here, and you can also follow it under My requests on the website.`,
  repliesHere: "The team's replies will also be sent to you here.",
  suggestHuman: 'Still need help? Send /human to talk to a person.',
} as const;

// ---------------------------------------------------------------------------
// Per-process state: duplicate updates, rate limits and per-chat ordering.
// ---------------------------------------------------------------------------

const recentUpdates = new Set<number>();
const chatHits = new Map<string, number[]>();
const chatQueues = new Map<string, Promise<void>>();

/** Clears in-memory state (tests). */
export function resetTelegramBotState(): void {
  recentUpdates.clear();
  chatHits.clear();
  chatQueues.clear();
}

/** Telegram re-delivers an update when a webhook call fails; handle each once. */
function isDuplicate(updateId: number): boolean {
  if (recentUpdates.has(updateId)) return true;
  recentUpdates.add(updateId);
  if (recentUpdates.size > RECENT_UPDATE_LIMIT) {
    recentUpdates.delete(recentUpdates.values().next().value as number);
  }
  return false;
}

/** Same per-minute budget as the web chat. Returns true when over the limit. */
function isRateLimited(chatId: string, now: number): boolean {
  const hits = (chatHits.get(chatId) ?? []).filter((at) => now - at < RATE_WINDOW_MS);
  hits.push(now);
  chatHits.set(chatId, hits);
  return hits.length > config.chatRateLimitPerMinute;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

/** Plain-text answer with what was checked, the sources and the next step. */
export function formatTurn(result: SupportTurnResult): string {
  const parts = [result.answer.trim()];

  const findings = result.findings ?? [];
  if (findings.length > 0) {
    parts.push(`What I checked:\n${findings.map((f) => `• ${f.label}`).join('\n')}`);
  }

  const titles = [...new Set(result.sources.map((s) => s.document.title))].slice(0, 3);
  if (titles.length > 0) parts.push(`Based on: ${titles.join(', ')}`);

  if (result.escalation?.status === 'suggested') parts.push(TEXT.suggestHuman);
  else if (result.escalation) parts.push(TEXT.repliesHere);

  return parts.join('\n\n');
}

// ---------------------------------------------------------------------------
// Handling
// ---------------------------------------------------------------------------

function parseCommand(text: string): { command: string; args: string } | null {
  const match = /^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(text.trim());
  return match ? { command: match[1]!.toLowerCase(), args: (match[2] ?? '').trim() } : null;
}

async function link(chatId: string, code: string): Promise<string> {
  if (!code) return TEXT.linkUsage;
  const user = await redeemLinkCode(chatId, code);
  return user ? TEXT.linked(user.name) : TEXT.badCode;
}

/** Messages from a chat that is not linked: general policy answers only. */
async function answerAnonymously(question: string): Promise<string> {
  const trigger = detectEscalation(question);
  if (trigger) {
    return trigger.reason === 'SAFETY'
      ? `${TEXT.needsLinkForPerson}\n\n${TEXT.safetyFirst}`
      : TEXT.needsLinkForPerson;
  }

  // No user context: the assistant cannot read any account data.
  const result = await answerCustomerQuestion(question);
  return result.answer === NO_RELEVANT_EVIDENCE_ANSWER
    ? `${result.answer}\n\n${TEXT.generalOnly}`
    : formatTurn({ ...result, chatLogId: null });
}

async function openTicketFor(conversationId: string) {
  return prisma.ticket.findFirst({
    where: { conversationId, status: { not: 'RESOLVED' } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, number: true },
  });
}

async function handleText(chatId: string, text: string): Promise<string> {
  const command = parseCommand(text);
  const user = await findLinkedUser(chatId);

  if (command) {
    switch (command.command) {
      case 'start':
        // Deep links (t.me/<bot>?start=CODE) arrive as "/start CODE".
        if (command.args) return link(chatId, command.args);
        return user ? TEXT.welcomeLinked(user.name) : TEXT.welcomeUnlinked;
      case 'link':
        return link(chatId, command.args);
      case 'unlink':
        return (await unlinkTelegram({ chatId })) ? TEXT.unlinked : TEXT.notLinked;
      case 'new':
        if (!user) return TEXT.notLinked;
        await currentTelegramConversation(user.id, { fresh: true });
        return TEXT.newConversation;
      case 'human': {
        if (!user) return TEXT.needsLinkForPerson;
        const conversationId = await currentTelegramConversation(user.id);
        const result = await escalateConversation({
          customerId: user.id,
          conversationId,
          reason: null,
          trigger: 'customer',
          ...(command.args ? { note: command.args } : {}),
        });
        return TEXT.handedOver(result.ticket.number, result.alreadyOpen);
      }
      case 'help':
      default:
        return user ? TEXT.welcomeLinked(user.name) : TEXT.welcomeUnlinked;
    }
  }

  if (text.length > MAX_TELEGRAM_QUESTION_LENGTH) return TEXT.tooLong;
  if (!user) return answerAnonymously(text);

  const conversationId = await currentTelegramConversation(user.id);

  // Once a person has the conversation, messages go to them, not the assistant.
  const ticket = await openTicketFor(conversationId);
  if (ticket) {
    await addTicketMessage({ id: user.id, role: 'CUSTOMER' }, ticket.id, text);
    return TEXT.addedToRequest(ticket.number);
  }

  return formatTurn(await handleSupportTurn({ userId: user.id, conversationId, question: text }));
}

async function processMessage(chatId: string, text: string | undefined): Promise<void> {
  if (isRateLimited(chatId, Date.now())) {
    // Tell them once per window, then stay quiet.
    if (chatHits.get(chatId)!.length === config.chatRateLimitPerMinute + 1) {
      await sendMessage(chatId, TEXT.rateLimited);
    }
    return;
  }

  if (typeof text !== 'string' || text.trim().length === 0) {
    await sendMessage(chatId, TEXT.textOnly);
    return;
  }

  void sendTyping(chatId);
  let reply: string;
  try {
    reply = await handleText(chatId, text.trim());
  } catch (error) {
    console.error(
      `[telegram] Could not handle a message: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
    reply = TEXT.failed;
  }
  await sendMessage(chatId, reply);
}

/**
 * Handles one update from Telegram (webhook or polling). Resolves when the
 * reply has been sent; never rejects for a bad message. Messages from the same
 * chat are handled in the order they arrived.
 */
export async function handleTelegramUpdate(update: TelegramUpdate): Promise<void> {
  if (typeof update?.update_id !== 'number' || isDuplicate(update.update_id)) return;

  const message = update.message;
  if (!message || message.chat?.type !== 'private' || message.from?.is_bot) return;

  const chatId = String(message.chat.id);
  const previous = chatQueues.get(chatId) ?? Promise.resolve();
  const current = previous
    .then(() => processMessage(chatId, message.text))
    .catch((error: unknown) => {
      console.error(
        `[telegram] Could not reply: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    });
  chatQueues.set(chatId, current);
  await current;
  if (chatQueues.get(chatId) === current) chatQueues.delete(chatId);
}
