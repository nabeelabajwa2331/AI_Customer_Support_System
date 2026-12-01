import type { Role } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { answerMock } = vi.hoisted(() => ({ answerMock: vi.fn() }));

// The model is the only thing mocked: conversations, logging, escalation,
// account snapshots and access rules all run against the test database.
vi.mock('../src/ai/chat.service.js', () => ({ answerCustomerQuestion: answerMock }));

import { NOT_SPECIFIED_PHRASE } from '../src/ai/answer-phrases.js';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { resetDatabase } from './helpers/db.js';

const app = createApp();
const PASSWORD = 'CorrectHorse123';

async function account(name: string, role: Role = 'CUSTOMER') {
  const email = `${name.toLowerCase().replace(/\s+/g, '.')}@example.com`;
  await request(app).post('/api/auth/register').send({ name, email, password: PASSWORD, acceptTerms: true, ageConfirmed: true });
  const user = await prisma.user.update({ where: { email }, data: { role } });
  const login = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
  return { id: user.id, token: login.body.accessToken as string };
}

const as = (token: string) => ({ Authorization: `Bearer ${token}` });

async function chat(token: string, question: string, conversationId?: string) {
  const res = await request(app)
    .post('/api/chat')
    .set(as(token))
    .send({ question, ...(conversationId ? { conversationId } : {}) });
  expect(res.status).toBe(200);
  return res.body as {
    answer: string;
    conversationId: string;
    chatLogId: string;
    escalation?: { status: string; reason?: string; ticket?: { id: string; number: number } };
  };
}

let alice: { id: string; token: string };
let bob: { id: string; token: string };
let agent: { id: string; token: string };

beforeEach(async () => {
  await prisma.ticketMessage.deleteMany();
  await prisma.ticket.deleteMany();
  await prisma.conversation.deleteMany();
  await resetDatabase();

  answerMock.mockReset();
  answerMock.mockResolvedValue({
    answer: 'Refunds take 5 business days.',
    sources: [],
    findings: [],
  });

  alice = await account('Alice');
  bob = await account('Bob');
  agent = await account('Agent Smith', 'SUPPORT_AGENT');

  await prisma.order.create({
    data: {
      orderNumber: 'ORD-55501',
      userId: alice.id,
      status: 'DELIVERED',
      items: [{ name: 'Smart Watch', quantity: 1, unitPriceCents: 14900 }],
      totalCents: 14900,
      placedAt: new Date(Date.now() - 20 * 86_400_000),
    },
  });
});

afterAll(async () => {
  await prisma.ticketMessage.deleteMany();
  await prisma.ticket.deleteMany();
  await prisma.conversation.deleteMany();
  await resetDatabase();
  await prisma.$disconnect();
});

describe('conversations', () => {
  it('keeps follow-up questions in one conversation', async () => {
    const first = await chat(alice.token, 'How do refunds work?');
    const second = await chat(alice.token, 'And how long?', first.conversationId);

    expect(second.conversationId).toBe(first.conversationId);
    const logs = await prisma.chatLog.findMany({ where: { conversationId: first.conversationId } });
    expect(logs).toHaveLength(2);
  });

  it('gives the assistant earlier answered turns of the same conversation only', async () => {
    const first = await chat(alice.token, 'Where is ORD-55501?');
    await chat(bob.token, 'Bob asks something else');
    await chat(alice.token, 'Has it been delivered?', first.conversationId);

    expect(answerMock).toHaveBeenLastCalledWith('Has it been delivered?', {
      userId: alice.id,
      history: [{ question: 'Where is ORD-55501?', answer: 'Refunds take 5 business days.' }],
    });
    // The first question of a conversation has no history.
    expect(answerMock.mock.calls[0]?.[1]).toEqual({ userId: alice.id, history: [] });
  });

  it("starts a new conversation instead of joining someone else's", async () => {
    const mine = await chat(alice.token, 'How do refunds work?');
    const theirs = await chat(bob.token, 'Hello', mine.conversationId);

    expect(theirs.conversationId).not.toBe(mine.conversationId);
    expect(await prisma.chatLog.count({ where: { conversationId: mine.conversationId } })).toBe(1);
  });
});

describe('escalation from the assistant', () => {
  it('suggests a person after an unanswered question, then opens one request per conversation', async () => {
    answerMock.mockResolvedValue({
      answer: `${NOT_SPECIFIED_PHRASE} Please contact support.`,
      sources: [{ documentId: '0b7f5c1e-3c1d-4f43-9d0e-6b1f2a3c4d5e', similarity: 0.6 }],
      findings: [],
    });
    const turn = await chat(alice.token, 'Do you price match about ORD-55501?');
    expect(turn.escalation).toEqual({ status: 'suggested' });

    const created = await request(app)
      .post('/api/tickets')
      .set(as(alice.token))
      .send({ conversationId: turn.conversationId, note: 'Please check this for me.' });

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ reason: 'UNRESOLVED', alreadyOpen: false });
    expect(created.body.ticket.number).toBeGreaterThanOrEqual(1001);

    const again = await request(app)
      .post('/api/tickets')
      .set(as(alice.token))
      .send({ conversationId: turn.conversationId });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ alreadyOpen: true, ticket: { id: created.body.ticket.id } });

    const ticket = await prisma.ticket.findUniqueOrThrow({
      where: { id: created.body.ticket.id },
      include: { messages: true },
    });
    expect(ticket.subject).toBe('Do you price match about ORD-55501?');
    expect(ticket.transcript).toEqual([
      expect.objectContaining({
        question: 'Do you price match about ORD-55501?',
        outcome: 'NOT_SPECIFIED',
      }),
    ]);
    expect(ticket.messages.map((m) => m.body)).toEqual(['Please check this for me.']);
  });

  it('escalates a security incident automatically, skipping the model', async () => {
    const turn = await chat(alice.token, 'Someone else logged into my account!');

    expect(answerMock).not.toHaveBeenCalled();
    expect(turn.escalation).toMatchObject({ status: 'created', reason: 'SECURITY' });
    expect(turn.answer).toContain(`request #${turn.escalation!.ticket!.number}`);

    const ticket = await prisma.ticket.findUniqueOrThrow({
      where: { id: turn.escalation!.ticket!.id },
    });
    expect(ticket).toMatchObject({ reason: 'SECURITY', priority: 'URGENT', status: 'OPEN' });
    expect(ticket.transcript).toEqual([
      expect.objectContaining({
        question: 'Someone else logged into my account!',
        outcome: 'ESCALATED',
      }),
    ]);
    const log = await prisma.chatLog.findUniqueOrThrow({ where: { id: turn.chatLogId } });
    expect(log.outcome).toBe('ESCALATED');
  });

  it('adds a later escalation to the open request and raises its priority', async () => {
    const first = await chat(alice.token, 'Can I talk to a person?');
    const second = await chat(alice.token, 'I think I was hacked', first.conversationId);

    expect(second.escalation).toMatchObject({
      status: 'existing',
      ticket: { id: first.escalation!.ticket!.id },
    });
    const ticket = await prisma.ticket.findUniqueOrThrow({
      where: { id: first.escalation!.ticket!.id },
      include: { messages: true },
    });
    expect(ticket.priority).toBe('URGENT');
    expect(ticket.messages.map((m) => m.body)).toEqual(['I think I was hacked']);
    expect(await prisma.ticket.count()).toBe(1);
  });

  it("refuses to escalate another customer's conversation", async () => {
    const mine = await chat(alice.token, 'How do refunds work?');

    const res = await request(app)
      .post('/api/tickets')
      .set(as(bob.token))
      .send({ conversationId: mine.conversationId });

    expect(res.status).toBe(404);
    expect(await prisma.ticket.count()).toBe(0);
  });
});

describe('ticket access and workflow', () => {
  async function aliceTicket() {
    const turn = await chat(alice.token, 'I want to speak to a human about ORD-55501');
    return turn.escalation!.ticket!.id;
  }

  it('lets the customer see their request but not the staff-only context', async () => {
    const id = await aliceTicket();

    const res = await request(app).get(`/api/tickets/${id}`).set(as(alice.token));

    expect(res.status).toBe(200);
    expect(res.body.ticket).toMatchObject({ reason: 'CUSTOMER_REQUEST', status: 'OPEN' });
    expect(res.body.ticket).not.toHaveProperty('context');
    expect(res.body.ticket.customer).not.toHaveProperty('email');
  });

  it("hides one customer's request from another", async () => {
    const id = await aliceTicket();

    const get = await request(app).get(`/api/tickets/${id}`).set(as(bob.token));
    const reply = await request(app)
      .post(`/api/tickets/${id}/messages`)
      .set(as(bob.token))
      .send({ body: 'hi' });
    const list = await request(app).get('/api/tickets').set(as(bob.token));

    expect(get.status).toBe(404);
    expect(reply.status).toBe(404);
    expect(list.body.tickets).toEqual([]);
  });

  it('gives staff the reason and a snapshot of the customer records', async () => {
    const id = await aliceTicket();

    const res = await request(app).get(`/api/tickets/${id}`).set(as(agent.token));

    expect(res.body.ticket.customer).toMatchObject({ name: 'Alice', email: 'alice@example.com' });
    expect(res.body.ticket.context).toMatchObject({
      reasonText: 'The customer asked to talk to a person.',
      trigger: 'automatic',
    });
    expect(res.body.ticket.context.accountSnapshot).toContain('Order ORD-55501');
    expect(res.body.ticket.context.accountSnapshot).toContain('Smart Watch');
  });

  it('moves a ticket through reply, resolve and customer reopen', async () => {
    const id = await aliceTicket();

    const reply = await request(app)
      .post(`/api/tickets/${id}/messages`)
      .set(as(agent.token))
      .send({ body: 'Looking into it now.' });
    expect(reply.status).toBe(201);
    let ticket = await prisma.ticket.findUniqueOrThrow({ where: { id } });
    expect(ticket).toMatchObject({ status: 'IN_PROGRESS', assignedToId: agent.id });

    const customerView = await request(app).get(`/api/tickets/${id}`).set(as(alice.token));
    expect(customerView.body.ticket.messages.at(-1)).toMatchObject({
      body: 'Looking into it now.',
      authorRole: 'SUPPORT_AGENT',
      author: { id: null, name: 'Support team' },
    });

    const resolved = await request(app)
      .patch(`/api/tickets/${id}`)
      .set(as(agent.token))
      .send({ status: 'RESOLVED' });
    expect(resolved.body.ticket.resolvedAt).not.toBeNull();

    await request(app)
      .post(`/api/tickets/${id}/messages`)
      .set(as(alice.token))
      .send({ body: 'It is still broken.' });
    ticket = await prisma.ticket.findUniqueOrThrow({ where: { id } });
    expect(ticket).toMatchObject({ status: 'OPEN', resolvedAt: null });
  });

  it('only lets staff update tickets, and only assign them to staff', async () => {
    const id = await aliceTicket();

    const byCustomer = await request(app)
      .patch(`/api/tickets/${id}`)
      .set(as(alice.token))
      .send({ status: 'RESOLVED' });
    expect(byCustomer.status).toBe(403);

    const toCustomer = await request(app)
      .patch(`/api/tickets/${id}`)
      .set(as(agent.token))
      .send({ assignedToId: bob.id });
    expect(toCustomer.status).toBe(400);

    const toAgent = await request(app)
      .patch(`/api/tickets/${id}`)
      .set(as(agent.token))
      .send({ assignedToId: agent.id, priority: 'HIGH' });
    expect(toAgent.body.ticket).toMatchObject({
      priority: 'HIGH',
      assignedTo: { name: 'Agent Smith' },
    });
  });

  it('lists the most urgent tickets first for staff, with counts', async () => {
    await chat(alice.token, 'Can I talk to a person?');
    await chat(bob.token, 'My account was hacked');

    const res = await request(app).get('/api/tickets').set(as(agent.token));

    expect(res.body.tickets.map((t: { priority: string }) => t.priority)).toEqual([
      'URGENT',
      'NORMAL',
    ]);
    expect(res.body.tickets[0].customer).toMatchObject({ name: 'Bob' });
    expect(res.body.statusCounts).toEqual({ OPEN: 2, IN_PROGRESS: 0, RESOLVED: 0 });

    const mine = await request(app).get('/api/tickets').set(as(alice.token));
    expect(mine.body.tickets).toHaveLength(1);
    expect(mine.body.tickets[0]).not.toHaveProperty('customer');
  });
});
