// Unlinked numbers get general policy answers only: no account data is read
// and nothing is handed over in their name.
import { NO_RELEVANT_EVIDENCE_ANSWER } from '../../ai/answer-phrases.js';
import { answerCustomerQuestion } from '../../ai/chat.service.js';
import { config } from '../../config/env.js';
import { detectEscalation } from '../../escalation/detector.js';
import { prisma } from '../../lib/prisma.js';
import { currentWhatsAppConversation } from '../../services/conversation.service.js';
import { handleSupportTurn } from '../../services/support-turn.service.js';
import type { SupportTurnResult } from '../../services/support-turn.service.js';
import { addTicketMessage, escalateConversation } from '../../services/tickets.service.js';
import { findLinkedUser, redeemLinkCode, unlinkWhatsApp } from './link.service.js';
import { markRead, sendText } from './whatsapp.client.js';

export interface IncomingMessage {
  id: string;
  /** Sender's number, digits only, as delivered by WhatsApp. */
  from: string;
  type: string;
  text?: string;
}

export const MAX_WHATSAPP_QUESTION_LENGTH = 2_000;
const RATE_WINDOW_MS = 60_000;
const RECENT_MESSAGE_LIMIT = 1_000;

export const TEXT = {
  welcomeUnlinked: [
    "Hi! I'm the support assistant.",
    '',
    'I can answer general questions about our policies right away. To check your own orders and refunds, or to reach a person, link your account:',
    '1. Sign in on the website and open Settings.',
    '2. Under WhatsApp, press "Connect WhatsApp".',
    '3. Send me the message it shows, like: LINK ABCD2345',
  ].join('\n'),
  welcomeLinked: (name: string) =>
    `Hi ${name}! Ask me about your orders, refunds or our policies.\n\nReply NEW to start a new conversation, HUMAN to talk to a person, or STOP to disconnect this number.`,
  linked: (name: string) =>
    `Done! This number is now linked to ${name}'s account. Ask me about your orders, refunds or our policies.`,
  badCode:
    "That code didn't work. Codes can be used once and expire after 10 minutes. Create a new one in Settings on the website and send LINK followed by the code.",
  unlinked:
    "This number is no longer linked to your account, and you won't get any more messages from us here. Send HELP to see how to link it again.",
  notLinked: "This number isn't linked to an account. Send HELP to see how to link it.",
  newConversation: 'Started a new conversation. What can I help you with?',
  needsLinkForPerson:
    'A member of our team needs to look at this, and to hand it over I need to know your account. Please link this number (send HELP for the steps) or contact us through the website.',
  safetyFirst: 'If anyone is hurt or in danger, contact your local emergency services first.',
  generalOnly:
    '(Link your account to let me check your own orders and refunds. Send HELP for the steps.)',
  tooLong: `That message is too long. Please keep questions under ${MAX_WHATSAPP_QUESTION_LENGTH} characters.`,
  textOnly: 'I can only read text messages. Please type your question.',
  rateLimited: 'You are sending messages quickly. Please wait a minute and try again.',
  failed: 'Sorry, something went wrong on our side. Please try again in a moment.',
  addedToRequest: (number: number) =>
    `Added to your request #${number}. A member of the team will reply here. Send NEW to ask the assistant something else.`,
  handedOver: (number: number, alreadyOpen: boolean) =>
    alreadyOpen
      ? `Your conversation is already with our support team (request #${number}). Their replies will be sent to you here.`
      : `I've passed your conversation to our support team (request #${number}). Their replies will be sent to you here, and you can also follow it under My requests on the website.`,
  repliesHere: "The team's replies will also be sent to you here.",
  suggestHuman: 'Still need help? Reply HUMAN to talk to a person.',
} as const;

const recentMessages = new Set<string>();
const numberHits = new Map<string, number[]>();
const numberQueues = new Map<string, Promise<void>>();

export function resetWhatsAppBotState(): void {
  recentMessages.clear();
  numberHits.clear();
  numberQueues.clear();
}

// Meta re-delivers a webhook when it does not get a 200 in time.
function isDuplicate(messageId: string): boolean {
  if (recentMessages.has(messageId)) return true;
  recentMessages.add(messageId);
  if (recentMessages.size > RECENT_MESSAGE_LIMIT) {
    recentMessages.delete(recentMessages.values().next().value as string);
  }
  return false;
}

function isRateLimited(number: string, now: number): boolean {
  const hits = (numberHits.get(number) ?? []).filter((at) => now - at < RATE_WINDOW_MS);
  hits.push(now);
  numberHits.set(number, hits);
  return hits.length > config.chatRateLimitPerMinute;
}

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

type Command =
  | { kind: 'link'; code: string }
  | { kind: 'help' | 'unlink' | 'new' }
  | { kind: 'human'; note: string };

// Keywords must be the whole message, so ordinary questions are never hijacked.
export function parseCommand(text: string): Command | null {
  const message = text.trim().replace(/^\//, '');
  const link = /^link\s+([A-Za-z0-9][A-Za-z0-9\s-]{6,12})$/i.exec(message);
  if (link) return { kind: 'link', code: link[1]! };

  const human = /^(?:human|agent|person)(?:\s*[:,-]\s*([\s\S]+))?$/i.exec(message);
  if (human) return { kind: 'human', note: (human[1] ?? '').trim() };

  const word = message.toLowerCase().replace(/[.!]+$/, '');
  if (['help', 'hi', 'hello', 'start', 'menu'].includes(word)) return { kind: 'help' };
  // STOP is the usual opt-out word for business messages.
  if (['unlink', 'stop', 'unsubscribe'].includes(word)) return { kind: 'unlink' };
  if (word === 'new') return { kind: 'new' };
  return null;
}

async function answerAnonymously(question: string): Promise<string> {
  const trigger = detectEscalation(question);
  if (trigger) {
    return trigger.reason === 'SAFETY'
      ? `${TEXT.needsLinkForPerson}\n\n${TEXT.safetyFirst}`
      : TEXT.needsLinkForPerson;
  }

  // No user context, so no account data can be read.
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

async function handleText(from: string, text: string): Promise<string> {
  const command = parseCommand(text);
  const user = await findLinkedUser(from);

  switch (command?.kind) {
    case 'link': {
      const linkedUser = await redeemLinkCode(from, command.code);
      return linkedUser ? TEXT.linked(linkedUser.name) : TEXT.badCode;
    }
    case 'help':
      return user ? TEXT.welcomeLinked(user.name) : TEXT.welcomeUnlinked;
    case 'unlink':
      return (await unlinkWhatsApp({ number: from })) ? TEXT.unlinked : TEXT.notLinked;
    case 'new':
      if (!user) return TEXT.notLinked;
      await currentWhatsAppConversation(user.id, { fresh: true });
      return TEXT.newConversation;
    case 'human': {
      if (!user) return TEXT.needsLinkForPerson;
      const conversationId = await currentWhatsAppConversation(user.id);
      const result = await escalateConversation({
        customerId: user.id,
        conversationId,
        reason: null,
        trigger: 'customer',
        ...(command.note ? { note: command.note } : {}),
      });
      return TEXT.handedOver(result.ticket.number, result.alreadyOpen);
    }
  }

  if (text.length > MAX_WHATSAPP_QUESTION_LENGTH) return TEXT.tooLong;
  if (!user) return answerAnonymously(text);

  const conversationId = await currentWhatsAppConversation(user.id);

  // Once handed over, messages go to the person, not the assistant.
  const ticket = await openTicketFor(conversationId);
  if (ticket) {
    await addTicketMessage({ id: user.id, role: 'CUSTOMER' }, ticket.id, text);
    return TEXT.addedToRequest(ticket.number);
  }

  return formatTurn(await handleSupportTurn({ userId: user.id, conversationId, question: text }));
}

async function processMessage(message: IncomingMessage): Promise<void> {
  const { from } = message;
  if (isRateLimited(from, Date.now())) {
    if (numberHits.get(from)!.length === config.chatRateLimitPerMinute + 1) {
      await sendText(from, TEXT.rateLimited);
    }
    return;
  }

  void markRead(message.id);

  if (message.type !== 'text' || !message.text?.trim()) {
    await sendText(from, TEXT.textOnly);
    return;
  }

  let reply: string;
  try {
    reply = await handleText(from, message.text.trim());
  } catch (error) {
    console.error(
      `[whatsapp] Could not handle a message: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
    reply = TEXT.failed;
  }
  await sendText(from, reply);
  console.log(`[whatsapp] Replied to ...${from.slice(-4)}.`);
}

/** Never rejects. Messages from one number are handled in arrival order. */
export async function handleWhatsAppMessage(message: IncomingMessage): Promise<void> {
  if (!message?.id || !/^\d{6,20}$/.test(message.from ?? '') || isDuplicate(message.id)) return;

  const previous = numberQueues.get(message.from) ?? Promise.resolve();
  const current = previous
    .then(() => processMessage(message))
    .catch((error: unknown) => {
      console.error(
        `[whatsapp] Could not reply: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    });
  numberQueues.set(message.from, current);
  await current;
  if (numberQueues.get(message.from) === current) numberQueues.delete(message.from);
}
