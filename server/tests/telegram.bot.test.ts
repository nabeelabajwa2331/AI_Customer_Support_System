import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { answerMock, sendMock } = vi.hoisted(() => ({
  answerMock: vi.fn(),
  sendMock: vi.fn(async (..._args: unknown[]) => undefined),
}));

// The model and the Telegram API are the only things mocked: linking,
// conversations, logging, escalation and tickets run against the test database.
vi.mock('../src/ai/chat.service.js', () => ({ answerCustomerQuestion: answerMock }));
vi.mock('../src/channels/telegram/telegram.client.js', () => ({
  sendMessage: sendMock,
  sendTyping: vi.fn(async () => undefined),
}));
vi.mock('../src/channels/telegram/telegram.config.js', () => ({
  telegramEnabled: () => true,
  telegramConfig: () => ({ botToken: '1:x', webhookSecret: 's', botUsername: 'demo_bot' }),
}));

import { NO_RELEVANT_EVIDENCE_ANSWER, NOT_SPECIFIED_PHRASE } from '../src/ai/answer-phrases.js';
import {
  LINK_CODE_TTL_MS,
  createLinkCode,
  normalizeLinkCode,
} from '../src/channels/telegram/link.service.js';
import { notifyStaffReply } from '../src/channels/telegram/notify.js';
import {
  TEXT,
  formatTurn,
  handleTelegramUpdate,
  resetTelegramBotState,
} from '../src/channels/telegram/telegram.bot.js';
import { config } from '../src/config/env.js';
import { prisma } from '../src/lib/prisma.js';
import { resetDatabase } from './helpers/db.js';

const CHAT = '555000111';
const DOC_ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
let nextUpdate = 1;

function message(text: string | undefined, chat = CHAT, type = 'private') {
  return {
    update_id: nextUpdate++,
    message: {
      message_id: nextUpdate,
      chat: { id: Number(chat), type },
      from: { id: Number(chat) },
      ...(text === undefined ? {} : { text }),
    },
  };
}

/** Sends a message to the bot and returns its reply text. */
async function say(text: string | undefined, chat = CHAT): Promise<string> {
  sendMock.mockClear();
  await handleTelegramUpdate(message(text, chat));
  expect(sendMock).toHaveBeenCalledTimes(1);
  const [to, reply] = sendMock.mock.calls[0]! as [string, string];
  expect(to).toBe(chat);
  return reply;
}

let alice: { id: string; name: string };

async function linkAlice(chat = CHAT) {
  const { code } = await createLinkCode(alice.id);
  expect(await say(`/link ${code}`, chat)).toBe(TEXT.linked('Alice'));
}

beforeEach(async () => {
  await prisma.ticketMessage.deleteMany();
  await prisma.ticket.deleteMany();
  await prisma.telegramLinkCode.deleteMany();
  await resetDatabase();
  resetTelegramBotState();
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
  await prisma.telegramLinkCode.deleteMany();
  await resetDatabase();
  await prisma.$disconnect();
});

describe('linking a chat to an account', () => {
  it('explains how to link on /start', async () => {
    expect(await say('/start')).toBe(TEXT.welcomeUnlinked);
  });

  it('links with /link CODE, case and dashes ignored', async () => {
    const { code } = await createLinkCode(alice.id);
    const typed = `${code.slice(0, 4).toLowerCase()}-${code.slice(4).toLowerCase()}`;

    expect(await say(`/link ${typed}`)).toBe(TEXT.linked('Alice'));
    expect((await prisma.user.findUnique({ where: { id: alice.id } }))?.telegramChatId).toBe(CHAT);
    expect(await say('/start')).toBe(TEXT.welcomeLinked('Alice'));
  });

  it('links from a deep link (/start CODE)', async () => {
    const { code } = await createLinkCode(alice.id);
    expect(await say(`/start ${code}`)).toBe(TEXT.linked('Alice'));
  });

  it('accepts each code once', async () => {
    const { code } = await createLinkCode(alice.id);
    await say(`/link ${code}`);
    expect(await say(`/link ${code}`, '999')).toBe(TEXT.badCode);
  });

  it('rejects an expired code', async () => {
    const { code } = await createLinkCode(alice.id, new Date(Date.now() - LINK_CODE_TTL_MS - 1000));
    expect(await say(`/link ${code}`)).toBe(TEXT.badCode);
  });

  it('rejects unknown codes and keeps only the newest code per user', async () => {
    const first = await createLinkCode(alice.id);
    await createLinkCode(alice.id);
    expect(await say(`/link ${first.code}`)).toBe(TEXT.badCode);
    expect(await say('/link NOTACODE')).toBe(TEXT.badCode);
    expect(await say('/link')).toBe(TEXT.linkUsage);
  });

  it('moves a chat to the account that redeemed the newest code', async () => {
    const bob = await prisma.user.create({
      data: { name: 'Bob', email: 'bob@example.com', passwordHash: 'x' },
    });
    await linkAlice();
    const { code } = await createLinkCode(bob.id);
    await say(`/link ${code}`);

    const users = await prisma.user.findMany({ where: { telegramChatId: CHAT } });
    expect(users.map((u) => u.name)).toEqual(['Bob']);
  });

  it('/unlink disconnects the chat', async () => {
    await linkAlice();
    expect(await say('/unlink')).toBe(TEXT.unlinked);
    expect(await say('/unlink')).toBe(TEXT.notLinked);
    expect((await prisma.user.findUnique({ where: { id: alice.id } }))?.telegramChatId).toBeNull();
  });

  it('/stop is an opt-out that also disconnects the chat', async () => {
    await linkAlice();
    expect(await say('/stop')).toBe(TEXT.unlinked);
    expect((await prisma.user.findUnique({ where: { id: alice.id } }))?.telegramChatId).toBeNull();
  });

  it('normalizes codes', () => {
    expect(normalizeLinkCode(' ab cd-23 45 ')).toBe('ABCD2345');
  });
});

describe('an unlinked chat', () => {
  it('gets general answers without any account context', async () => {
    const reply = await say('How do refunds work?');

    expect(reply).toContain('Refunds take 5 business days.');
    // No user context: the assistant cannot read account data.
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
    const reply = await say('Someone logged into my account without permission');

    expect(reply).toBe(TEXT.needsLinkForPerson);
    expect(answerMock).not.toHaveBeenCalled();
    expect(await prisma.ticket.count()).toBe(0);
  });

  it('gets the emergency advice for safety issues', async () => {
    expect(await say('The charger caught fire')).toContain(TEXT.safetyFirst);
  });

  it('cannot use /human or /new', async () => {
    expect(await say('/human')).toBe(TEXT.needsLinkForPerson);
    expect(await say('/new')).toBe(TEXT.notLinked);
  });
});

describe('a linked chat', () => {
  beforeEach(() => linkAlice());

  it('uses the shared support turn: account-scoped answer, logged in a Telegram conversation', async () => {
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
    expect(conversation.channel).toBe('TELEGRAM');
    const log = await prisma.chatLog.findFirstOrThrow();
    expect(log).toMatchObject({
      userId: alice.id,
      conversationId: conversation.id,
      outcome: 'ANSWERED',
    });
  });

  it('keeps follow-ups in one conversation, and /new starts another', async () => {
    await say('Where is ORD-10001?');
    await say('Has it shipped?');

    expect(answerMock).toHaveBeenLastCalledWith('Has it shipped?', {
      userId: alice.id,
      history: [{ question: 'Where is ORD-10001?', answer: 'Refunds take 5 business days.' }],
    });

    expect(await say('/new')).toBe(TEXT.newConversation);
    await say('Something else');
    expect(answerMock).toHaveBeenLastCalledWith('Something else', {
      userId: alice.id,
      history: [],
    });
    expect(await prisma.conversation.count({ where: { userId: alice.id } })).toBe(2);
  });

  it('offers /human when the assistant could not answer', async () => {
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

  it('/human opens a request, and later messages go to that request instead of the assistant', async () => {
    await say('How do refunds work?');
    const handover = await say('/human please call me back');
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
    await say('/human');
    await prisma.ticket.updateMany({ data: { status: 'RESOLVED' } });

    await say('New question');
    expect(answerMock).toHaveBeenCalledWith('New question', expect.anything());
  });

  it('sends a staff reply to the linked chat', async () => {
    await say('/human');
    const ticket = await prisma.ticket.findFirstOrThrow();
    sendMock.mockClear();

    await notifyStaffReply(ticket.id, 'We have refunded you.');

    expect(sendMock).toHaveBeenCalledWith(
      CHAT,
      `Support team replied to your request #${ticket.number}:\n\nWe have refunded you.\n\nReply here to answer them.\n\nSend /stop to stop messages from us.`,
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
  it('ignores group chats, bots and duplicate deliveries', async () => {
    await handleTelegramUpdate(message('hi', '-100123', 'group'));
    await handleTelegramUpdate({
      update_id: nextUpdate++,
      message: {
        message_id: 1,
        chat: { id: 7, type: 'private' },
        from: { id: 7, is_bot: true },
        text: 'hi',
      },
    });
    const update = message('How do refunds work?');
    await handleTelegramUpdate(update);
    await handleTelegramUpdate(update);

    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it('asks for text when a message has none, and rejects very long questions', async () => {
    expect(await say(undefined)).toBe(TEXT.textOnly);
    expect(await say('x'.repeat(2_001))).toBe(TEXT.tooLong);
    expect(answerMock).not.toHaveBeenCalled();
  });

  it('rate limits a chat, warning once', async () => {
    const limit = config.chatRateLimitPerMinute;
    for (let i = 0; i < limit + 3; i += 1) await handleTelegramUpdate(message(`/start`));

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
