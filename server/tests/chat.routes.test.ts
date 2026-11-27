import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const { answerCustomerQuestionMock, verifyAccessTokenMock, findUniqueMock } = vi.hoisted(() => {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
  process.env.AUTH_SECRET = 'test-only-auth-secret-do-not-use-in-production-0123456789';

  return {
    answerCustomerQuestionMock: vi.fn(
      async (
        ..._args: unknown[]
      ): Promise<{ answer: string; sources: unknown[]; findings?: unknown[] }> => ({
        answer: '',
        sources: [],
      }),
    ),
    verifyAccessTokenMock: vi.fn(async (..._args: unknown[]) => ({
      sub: 'user-1',
      email: 'customer@example.com',
      role: 'CUSTOMER',
    })),
    findUniqueMock: vi.fn(async (..._args: unknown[]) => ({
      id: 'user-1',
      email: 'customer@example.com',
      role: 'CUSTOMER',
    })),
  };
});

vi.mock('../src/ai/chat.service.js', () => ({
  answerCustomerQuestion: answerCustomerQuestionMock,
}));

// These modules are not exercised here, but mocking them avoids constructing
// real services while loading the shared application.
vi.mock('../src/knowledge/retrieval.js', () => ({
  retrieveKnowledge: vi.fn(),
}));

vi.mock('../src/knowledge/knowledge.repository.js', () => ({
  saveKnowledgeDocument: vi.fn(),
}));

const { chatLogCreateMock, resolveConversationMock, escalateConversationMock } = vi.hoisted(() => ({
  chatLogCreateMock: vi.fn(async (..._args: unknown[]) => ({ id: 'log-1' })),
  resolveConversationMock: vi.fn(async (..._args: unknown[]) => 'conv-1'),
  escalateConversationMock: vi.fn(async (..._args: unknown[]) => ({
    ticket: { id: 'ticket-1', number: 1001, status: 'OPEN' },
    reason: 'SECURITY',
    alreadyOpen: false,
  })),
}));

vi.mock('../src/services/conversation.service.js', () => ({
  resolveConversation: resolveConversationMock,
  ownsConversation: vi.fn(),
  loadConversationHistory: vi.fn(async () => []),
}));

vi.mock('../src/services/tickets.service.js', () => ({
  escalateConversation: escalateConversationMock,
}));

vi.mock('../src/lib/prisma.js', () => ({
  prisma: {
    user: {
      findUnique: findUniqueMock,
    },
    chatLog: {
      create: chatLogCreateMock,
    },
  },
}));

vi.mock('../src/lib/jwt.js', () => ({
  verifyAccessToken: verifyAccessTokenMock,
  signAccessToken: vi.fn(),
}));

import { createApp } from '../src/app.js';
import { AppError } from '../src/lib/errors.js';

const app = createApp();

const answer = 'Refunds are available within 30 days.';

const sources = [
  {
    chunkId: 'chunk-1',
    documentId: 'document-1',
    chunkIndex: 0,
    tokenCount: 7,
    distance: 0.25,
    similarity: 0.75,
    document: {
      id: 'document-1',
      title: 'Refund policy',
      source: 'refund-policy.md',
      sourceType: 'FILE',
      mimeType: 'text/markdown',
    },
  },
];

function ask(body: Record<string, unknown>, token: string | null = 'valid-token') {
  const req = request(app).post('/api/chat').send(body);

  if (token) {
    req.set('Authorization', `Bearer ${token}`);
  }

  return req;
}

beforeEach(() => {
  answerCustomerQuestionMock.mockReset();
  verifyAccessTokenMock.mockReset();
  findUniqueMock.mockReset();
  chatLogCreateMock.mockReset();
  chatLogCreateMock.mockResolvedValue({ id: 'log-1' });
  resolveConversationMock.mockClear();
  escalateConversationMock.mockClear();

  answerCustomerQuestionMock.mockResolvedValue({ answer, sources });
  verifyAccessTokenMock.mockResolvedValue({
    sub: 'user-1',
    email: 'customer@example.com',
    role: 'CUSTOMER',
  });
  findUniqueMock.mockResolvedValue({
    id: 'user-1',
    email: 'customer@example.com',
    role: 'CUSTOMER',
  });
});

describe('POST /api/chat', () => {
  it.each(['CUSTOMER', 'SUPPORT_AGENT', 'ADMIN'])(
    'returns an answer and sources for an authenticated %s',
    async (role) => {
      findUniqueMock.mockResolvedValue({
        id: 'user-1',
        email: 'customer@example.com',
        role,
      });

      const res = await ask({ question: '  How do refunds work?  ' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        answer,
        sources,
        conversationId: 'conv-1',
        chatLogId: 'log-1',
      });
      expect(answerCustomerQuestionMock).toHaveBeenCalledWith('How do refunds work?', {
        userId: 'user-1',
        history: [],
      });
      expect(JSON.stringify(res.body)).not.toContain('embedding');
    },
  );

  it('scopes account lookups to the token user, ignoring any user id in the body', async () => {
    const res = await ask({ question: 'Where is my order?', userId: 'someone-else' });

    expect(res.status).toBe(200);
    expect(answerCustomerQuestionMock).toHaveBeenCalledWith('Where is my order?', {
      userId: 'user-1',
      history: [],
    });
  });

  it('returns investigation findings to the client', async () => {
    const findings = [
      { step: 'recent_orders', status: 'found', label: 'Checked your most recent order' },
    ];
    answerCustomerQuestionMock.mockResolvedValue({ answer: 'It shipped.', sources: [], findings });

    const res = await ask({ question: 'Where is my order?' });

    expect(res.body).toMatchObject({ success: true, answer: 'It shipped.', sources: [], findings });
    expect(res.body).not.toHaveProperty('escalation');
  });

  it('continues the requested conversation, scoped to the token user', async () => {
    const id = '7f1c1f43-5a43-4f0e-9a51-1c1b0a0e2a11';
    await ask({ question: 'How do refunds work?', conversationId: id });

    expect(resolveConversationMock).toHaveBeenCalledWith('user-1', id);
    const data = (chatLogCreateMock.mock.calls[0]![0] as { data: Record<string, unknown> }).data;
    expect(data.conversationId).toBe('conv-1');
  });

  it('rejects a malformed conversation id', async () => {
    const res = await ask({ question: 'Hi', conversationId: 'not-a-uuid' });
    expect(res.status).toBe(400);
  });

  it('offers a person when the assistant could not answer', async () => {
    answerCustomerQuestionMock.mockResolvedValue({
      answer: 'The available policy does not specify this. Please contact support.',
      sources,
      findings: [],
    });

    const res = await ask({ question: 'Do you price match?' });

    expect(res.body.escalation).toEqual({ status: 'suggested' });
  });

  it('offers a person when part of the account could not be checked', async () => {
    answerCustomerQuestionMock.mockResolvedValue({
      answer: 'I could not check your orders right now.',
      sources: [],
      findings: [
        {
          step: 'recent_orders',
          status: 'unavailable',
          label: "Couldn't check your orders right now",
        },
      ],
    });

    const res = await ask({ question: 'Where is my order?' });

    expect(res.body.escalation).toEqual({ status: 'suggested' });
  });
});

describe('POST /api/chat automatic escalation', () => {
  it('hands a security incident to a person without calling the model', async () => {
    const res = await ask({ question: 'Someone else logged into my account and changed my email' });

    expect(res.status).toBe(200);
    expect(answerCustomerQuestionMock).not.toHaveBeenCalled();
    expect(escalateConversationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: 'user-1',
        conversationId: 'conv-1',
        reason: 'SECURITY',
        priority: 'URGENT',
        trigger: 'automatic',
      }),
    );
    expect(res.body).toMatchObject({
      sources: [],
      findings: [],
      conversationId: 'conv-1',
      escalation: { status: 'created', reason: 'SECURITY', ticket: { number: 1001 } },
    });
    expect(res.body.answer).toContain('request #1001');
    expect(res.body.answer).toContain('change your password in Settings');

    const data = (chatLogCreateMock.mock.calls[0]![0] as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({ outcome: 'ESCALATED', conversationId: 'conv-1' });
  });

  it('adds to an already open request instead of opening another', async () => {
    escalateConversationMock.mockResolvedValueOnce({
      ticket: { id: 'ticket-1', number: 1001, status: 'IN_PROGRESS' },
      reason: 'CUSTOMER_REQUEST',
      alreadyOpen: true,
    });

    const res = await ask({ question: 'Can I talk to a real person please?' });

    expect(res.body.escalation).toMatchObject({ status: 'existing' });
    expect(res.body.answer).toContain('already with our support team');
  });

  it('reports a failed escalation as an error and logs it as FAILED', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    escalateConversationMock.mockRejectedValueOnce(new Error('db down'));

    const res = await ask({ question: 'I want to talk to a human' });

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('ESCALATION_FAILED');
    const data = (chatLogCreateMock.mock.calls[0]![0] as { data: Record<string, unknown> }).data;
    expect(data.outcome).toBe('FAILED');
    errorSpy.mockRestore();
  });

  it('rejects unauthenticated requests', async () => {
    const res = await request(app).post('/api/chat').send({ question: 'How do refunds work?' });

    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({
      success: false,
      code: 'UNAUTHENTICATED',
    });
    expect(answerCustomerQuestionMock).not.toHaveBeenCalled();
  });

  it('rejects an invalid bearer token', async () => {
    verifyAccessTokenMock.mockRejectedValue(new Error('bad token'));

    const res = await ask({ question: 'How do refunds work?' }, 'not-a-valid-token');

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHENTICATED');
    expect(answerCustomerQuestionMock).not.toHaveBeenCalled();
  });

  it.each([
    ['a missing question', {}],
    ['a non-string question', { question: 42 }],
    ['an empty question', { question: '' }],
    ['a whitespace-only question', { question: '   ' }],
  ])('rejects %s', async (_label, body) => {
    const res = await ask(body);

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      success: false,
      code: 'VALIDATION_ERROR',
    });
    expect(answerCustomerQuestionMock).not.toHaveBeenCalled();
  });

  it.each([
    [
      new AppError(500, 'CHAT_RETRIEVAL_FAILED', 'Could not retrieve knowledge for the question.'),
      500,
    ],
    [new AppError(502, 'CHAT_GENERATION_FAILED', 'Could not generate a chat response.'), 502],
  ])('uses the standard error envelope for service failures', async (error, status) => {
    answerCustomerQuestionMock.mockRejectedValue(error);

    const res = await ask({ question: 'How do refunds work?' });

    expect(res.status).toBe(status);
    expect(res.body).toEqual({
      success: false,
      code: error.code,
      message: error.message,
    });
    expect(res.body).not.toHaveProperty('stack');
  });
});

describe('chat logging', () => {
  it('records the question, outcome, cited documents and latency', async () => {
    await ask({ question: 'How do refunds work?' });

    expect(chatLogCreateMock).toHaveBeenCalledTimes(1);
    const data = (chatLogCreateMock.mock.calls[0]![0] as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({
      userId: 'user-1',
      question: 'How do refunds work?',
      answer,
      outcome: 'ANSWERED',
      sourceCount: 1,
      topSimilarity: 0.75,
      documentIds: ['document-1'],
    });
    expect(data.latencyMs).toEqual(expect.any(Number));
  });

  it('records which investigations ran, and an account-only answer as ANSWERED', async () => {
    answerCustomerQuestionMock.mockResolvedValue({
      answer: 'Your order shipped yesterday.',
      sources: [],
      findings: [
        { step: 'order_lookup', status: 'found', label: 'Checked order ORD-1' },
        {
          step: 'order_lookup',
          status: 'not_found',
          label: 'Order ORD-2 not found on your account',
        },
      ],
    });

    await ask({ question: 'Where are ORD-1 and ORD-2?' });

    const data = (chatLogCreateMock.mock.calls[0]![0] as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({
      outcome: 'ANSWERED',
      sourceCount: 0,
      investigations: ['order_lookup'],
    });
  });

  it('records a failed request as FAILED and still returns the error', async () => {
    answerCustomerQuestionMock.mockRejectedValue(
      new AppError(502, 'CHAT_GENERATION_FAILED', 'Could not generate a chat response.'),
    );

    const res = await ask({ question: 'How do refunds work?' });

    expect(res.status).toBe(502);
    const data = (chatLogCreateMock.mock.calls[0]![0] as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({ outcome: 'FAILED', answer: null, sourceCount: 0 });
  });

  it('still answers the customer when logging fails', async () => {
    chatLogCreateMock.mockRejectedValue(new Error('database unavailable'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const res = await ask({ question: 'How do refunds work?' });

    expect(res.status).toBe(200);
    expect(res.body.answer).toBe(answer);
    errorSpy.mockRestore();
  });

  it('does not log rejected (invalid or unauthenticated) requests', async () => {
    await ask({ question: '' });
    await request(app).post('/api/chat').send({ question: 'Hi' });

    expect(chatLogCreateMock).not.toHaveBeenCalled();
  });
});
