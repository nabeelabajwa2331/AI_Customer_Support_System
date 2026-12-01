import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { answerMock, sendMock } = vi.hoisted(() => ({
  answerMock: vi.fn(),
  sendMock: vi.fn(async (..._args: unknown[]) => undefined),
}));

// Only the model and Meta's API are mocked: linking, conversations, logging,
// escalation and tickets run against the test database.
vi.mock('../src/ai/chat.service.js', () => ({ answerCustomerQuestion: answerMock }));
vi.mock('../src/channels/whatsapp/whatsapp.client.js', () => ({
  sendText: sendMock,
  markRead: vi.fn(async () => undefined),
}));
vi.mock('../src/channels/whatsapp/whatsapp.config.js', () => ({
  WHATSAPP_WEBHOOK_PATH: '/api/whatsapp/webhook',
  whatsappEnabled: () => true,
  whatsappConfig: () => ({ businessNumber: '15550001111' }),
}));

import { NO_RELEVANT_EVIDENCE_ANSWER, NOT_SPECIFIED_PHRASE } from '../src/ai/answer-phrases.js';
import {
  LINK_CODE_TTL_MS,
  createLinkCode,
  normalizeLinkCode,
} from '../src/channels/whatsapp/link.service.js';
import { notifyStaffReply } from '../src/channels/whatsapp/notify.js';
import {
  TEXT,
  formatTurn,
  handleWhatsAppMessage,
  parseCommand,
  resetWhatsAppBotState,
} from '../src/channels/whatsapp/whatsapp.bot.js';
import { config } from '../src/config/env.js';
import { prisma } from '../src/lib/prisma.js';
import { resetDatabase } from './helpers/db.js';

const NUMBER = '923001234567';
const DOC_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
let nextId = 1;

function message(text: string | undefined, from = NUMBER, type = 'text') {
  return { id: `wamid.${nextId++}`, from, type, ...(text === undefined ? {} : { text }) };
}

/** Sends a message to the bot and returns its reply. */
async function say(text: string | undefined, from = NUMBER, type = 'text'): Promise<string> {
  sendMock.mockClear();
  await handleWhatsAppMessage(message(text, from, type));
  expect(sendMock).toHaveBeenCalledTimes(1);
  const [to, reply] = sendMock.mock.calls[0]! as [string, string];
  expect(to).toBe(from);
  return reply;
}

let alice: { id: string; name: string };

async function linkAlice(from = NUMBER) {
  const { code } = await createLinkCode(alice.id);
  expect(await say(`LINK ${code}`, from)).toBe(TEXT.linked('Alice'));
}

beforeEach(async () => {
  await prisma.ticketMessage.deleteMany();
  await prisma.ticket.deleteMany();
  await resetDatabase();
  resetWhatsAppBotState();
  answerMock.mockReset();
  answerMock.mockResolvedValue({
    answer: 'Refunds take 5 business days.',
    sources: [],
    findings: [],
  });
  sendMock.mockClear();

  alice = await prisma.user.create({
    data: { name: 'Alice', email: 'alice@example.com', passwordHash: 'x' },
    select: { id: true, name: true },
  });
});

afterAll(async () => {
  await prisma.ticketMessage.deleteMany();
  await prisma.ticket.deleteMany();
  await resetDatabase();
  await prisma.$disconnect();
});

describe('parseCommand', () => {
  it.each([
    ['LINK ABCD2345', { kind: 'link', code: 'ABCD2345' }],
    ['link abcd-2345', { kind: 'link', code: 'abcd-2345' }],
    ['/link ABCD2345', { kind: 'link', code: 'ABCD2345' }],
    ['Hi', { kind: 'help' }],
    ['help!', { kind: 'help' }],
    ['NEW', { kind: 'new' }],
    ['unlink', { kind: 'unlink' }],
    ['STOP', { kind: 'unlink' }],
    ['unsubscribe', { kind: 'unlink' }],
    ['human', { kind: 'human', note: '' }],
    ['Agent: please call me', { kind: 'human', note: 'please call me' }],
  ])('%s', (text, expected) => {
    expect(parseCommand(text)).toEqual(expected);
  });

  it.each([
    'Link to the refund policy please',
    'Is there a new returns policy?',
    'Hi, where is my order?',
    'Can a human check my refund?',
  ])('leaves ordinary questions alone: %s', (text) => {
    expect(parseCommand(text)).toBeNull();
  });
});

describe('linking a number to an account', () => {
  it('explains how to link', async () => {
    expect(await say('hi')).toBe(TEXT.welcomeUnlinked);
  });

  it('links with LINK CODE, case and dashes ignored', async () => {
    const { code } = await createLinkCode(alice.id);
    const typed = `${code.slice(0, 4).toLowerCase()}-${code.slice(4).toLowerCase()}`;

    expect(await say(`link ${typed}`)).toBe(TEXT.linked('Alice'));
    expect((await prisma.user.findUnique({ where: { id: alice.id } }))?.whatsappNumber).toBe(
      NUMBER,
    );
    expect(await say('help')).toBe(TEXT.welcomeLinked('Alice'));
  });

  it('accepts each code once', async () => {
    const { code } = await createLinkCode(alice.id);
    await say(`LINK ${code}`);
    expect(await say(`LINK ${code}`, '923339998877')).toBe(TEXT.badCode);
  });

  it('rejects an expired code', async () => {
    const { code } = await createLinkCode(alice.id, new Date(Date.now() - LINK_CODE_TTL_MS - 1000));
    expect(await say(`LINK ${code}`)).toBe(TEXT.badCode);
  });

  it('keeps only the newest code per user', async () => {
    const first = await createLinkCode(alice.id);
    await createLinkCode(alice.id);
    expect(await say(`LINK ${first.code}`)).toBe(TEXT.badCode);
  });

  it('moves a number to the account that redeemed the newest code', async () => {
    const bob = await prisma.user.create({
      data: { name: 'Bob', email: 'bob@example.com', passwordHash: 'x' },
    });
    await linkAlice();
    const { code } = await createLinkCode(bob.id);
    await say(`LINK ${code}`);

    const users = await prisma.user.findMany({ where: { whatsappNumber: NUMBER } });
    expect(users.map((u) => u.name)).toEqual(['Bob']);
  });

  it('UNLINK disconnects the number', async () => {
    await linkAlice();
    expect(await say('UNLINK')).toBe(TEXT.unlinked);
    expect(await say('UNLINK')).toBe(TEXT.notLinked);
    expect((await prisma.user.findUnique({ where: { id: alice.id } }))?.whatsappNumber).toBeNull();
  });

  it('normalizes codes', () => {
    expect(normalizeLinkCode(' ab cd-23 45 ')).toBe('ABCD2345');
  });
});

describe('an unlinked number', () => {
  it('gets general answers without any account context', async () => {
    const reply = await say('How do refunds work?');

    expect(reply).toContain('Refunds take 5 business days.');
    expect(answerMock).toHaveBeenCalledWith('How do refunds work?');
    expect(await prisma.chatLog.count()).toBe(0);
    expect(await prisma.conversation.count()).toBe(0);
  });

  it('is told how to link when nothing relevant is found', async () => {
    answerMock.mockResolvedValue({
      answer: NO_RELEVANT_EVIDENCE_ANSWER,
      sources: [],
      findings: [],
    });
    expect(await say('Where is my order?')).toContain(TEXT.generalOnly);
  });

  it('is not handed over, and the model is not called, for sensitive messages', async () => {
    expect(await say('Someone logged into my account without permission')).toBe(
      TEXT.needsLinkForPerson,
    );
    expect(answerMock).not.toHaveBeenCalled();
    expect(await prisma.ticket.count()).toBe(0);
  });

  it('gets the emergency advice for safety issues', async () => {
    expect(await say('The charger caught fire')).toContain(TEXT.safetyFirst);
  });

  it('cannot use HUMAN or NEW', async () => {
    expect(await say('human')).toBe(TEXT.needsLinkForPerson);
    expect(await say('new')).toBe(TEXT.notLinked);
  });
});

describe('a linked number', () => {
  beforeEach(() => linkAlice());

  it('uses the shared support turn: account-scoped answer, logged in a WhatsApp conversation', async () => {
    answerMock.mockResolvedValue({
      answer: 'Your order ORD-1 was delivered.',
      sources: [
        { documentId: DOC_ID, similarity: 0.7, document: { title: 'Returns policy' } },
        { documentId: DOC_ID, similarity: 0.6, document: { title: 'Returns policy' } },
      ],
      findings: [{ step: 'order_lookup', status: 'found', label: 'Checked order ORD-1' }],
    });

    const reply = await say('Where is ORD-10001?');

    expect(reply).toBe(
      'Your order ORD-1 was delivered.\n\nWhat I checked:\n• Checked order ORD-1\n\nBased on: Returns policy',
    );
    expect(answerMock).toHaveBeenCalledWith('Where is ORD-10001?', {
      userId: alice.id,
      history: [],
    });
    const conversation = await prisma.conversation.findFirstOrThrow({
      where: { userId: alice.id },
    });
    expect(conversation.channel).toBe('WHATSAPP');
    expect(await prisma.chatLog.findFirstOrThrow()).toMatchObject({
      userId: alice.id,
      conversationId: conversation.id,
      outcome: 'ANSWERED',
    });
  });

  it('keeps follow-ups in one conversation, and NEW starts another', async () => {
    await say('Where is ORD-10001?');
    await say('Has it shipped?');
    expect(answerMock).toHaveBeenLastCalledWith('Has it shipped?', {
      userId: alice.id,
      history: [{ question: 'Where is ORD-10001?', answer: 'Refunds take 5 business days.' }],
    });

    expect(await say('NEW')).toBe(TEXT.newConversation);
    await say('Something else');
    expect(answerMock).toHaveBeenLastCalledWith('Something else', {
      userId: alice.id,
      history: [],
    });
    expect(await prisma.conversation.count({ where: { userId: alice.id } })).toBe(2);
  });

  it('offers HUMAN when the assistant could not answer', async () => {
    answerMock.mockResolvedValue({
      answer: `${NOT_SPECIFIED_PHRASE} Please contact support.`,
      sources: [{ documentId: DOC_ID, similarity: 0.6, document: { title: 'Policy' } }],
      findings: [],
    });
    expect(await say('Are gift cards refundable?')).toContain(TEXT.suggestHuman);
  });

  it('hands sensitive messages to a person without calling the model', async () => {
    const reply = await say('I was charged twice for my order');

    expect(answerMock).not.toHaveBeenCalled();
    const ticket = await prisma.ticket.findFirstOrThrow({ where: { customerId: alice.id } });
    expect(ticket.reason).toBe('PAYMENT_DISPUTE');
    expect(reply).toContain(`#${ticket.number}`);
    expect(reply).toContain(TEXT.repliesHere);
  });

  it('HUMAN opens a request, and later messages go to that request', async () => {
    await say('How do refunds work?');
    const handover = await say('human: please call me back');
    const ticket = await prisma.ticket.findFirstOrThrow({ where: { customerId: alice.id } });
    expect(handover).toBe(TEXT.handedOver(ticket.number, false));

    answerMock.mockClear();
    expect(await say('Any update?')).toBe(TEXT.addedToRequest(ticket.number));
    expect(answerMock).not.toHaveBeenCalled();

    const messages = await prisma.ticketMessage.findMany({
      where: { ticketId: ticket.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(messages.map((m) => [m.authorRole, m.body])).toEqual([
      ['CUSTOMER', 'please call me back'],
      ['CUSTOMER', 'Any update?'],
    ]);
  });

  it('goes back to the assistant after the request is resolved', async () => {
    await say('human');
    await prisma.ticket.updateMany({ data: { status: 'RESOLVED' } });

    await say('New question');
    expect(answerMock).toHaveBeenCalledWith('New question', expect.anything());
  });

  it('sends a staff reply to the linked number', async () => {
    await say('human');
    const ticket = await prisma.ticket.findFirstOrThrow();
    sendMock.mockClear();

    await notifyStaffReply(ticket.id, 'We have refunded you.');

    expect(sendMock).toHaveBeenCalledWith(
      NUMBER,
      `Support team replied to your request #${ticket.number}:\n\nWe have refunded you.\n\nReply here to answer them.\n\nReply STOP to stop messages from us.`,
    );
  });

  it('replies with a generic message when answering fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    answerMock.mockRejectedValue(new Error('model down, key=secret'));

    const reply = await say('How do refunds work?');

    expect(reply).toBe(TEXT.failed);
    expect(reply).not.toContain('secret');
    expect((await prisma.chatLog.findFirstOrThrow()).outcome).toBe('FAILED');
  });
});

describe('message handling', () => {
  it('ignores duplicate deliveries and malformed senders', async () => {
    const delivered = message('How do refunds work?');
    await handleWhatsAppMessage(delivered);
    await handleWhatsAppMessage(delivered);
    await handleWhatsAppMessage({ ...message('hi'), from: 'not-a-number' });

    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it('asks for text for images and voice notes, and rejects very long questions', async () => {
    expect(await say(undefined, NUMBER, 'image')).toBe(TEXT.textOnly);
    expect(await say(undefined, NUMBER, 'audio')).toBe(TEXT.textOnly);
    expect(await say('x'.repeat(2_001))).toBe(TEXT.tooLong);
    expect(answerMock).not.toHaveBeenCalled();
  });

  it('rate limits a number, warning once', async () => {
    const limit = config.chatRateLimitPerMinute;
    for (let i = 0; i < limit + 3; i += 1) await handleWhatsAppMessage(message('hi'));

    const replies = sendMock.mock.calls.map((call) => call[1]);
    expect(replies.filter((r) => r === TEXT.rateLimited)).toHaveLength(1);
    expect(replies.filter((r) => r === TEXT.welcomeUnlinked)).toHaveLength(limit);
  });

  it('formats escalation and suggestion footers', () => {
    const base = { answer: 'A', sources: [], findings: [], chatLogId: null };
    expect(formatTurn(base)).toBe('A');
    expect(formatTurn({ ...base, escalation: { status: 'suggested' } })).toBe(
      `A\n\n${TEXT.suggestHuman}`,
    );
  });
});
