import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { handleUpdateMock, state } = vi.hoisted(() => ({
  handleUpdateMock: vi.fn(async (..._args: unknown[]) => undefined),
  state: { enabled: true },
}));

const SECRET = 'test-webhook-secret-0123456789abcdef';

vi.mock('../src/channels/telegram/telegram.config.js', () => ({
  telegramEnabled: () => state.enabled,
  telegramConfig: () =>
    state.enabled
      ? { botToken: '1:x', webhookSecret: SECRET, botUsername: 'demo_bot' }
      : { botToken: null, webhookSecret: null, botUsername: null },
}));
vi.mock('../src/channels/telegram/telegram.bot.js', () => ({
  handleTelegramUpdate: handleUpdateMock,
}));

import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { resetDatabase } from './helpers/db.js';

const app = createApp();

async function customerToken() {
  const email = 'carol@example.com';
  await request(app)
    .post('/api/auth/register')
    .send({
      name: 'Carol',
      email,
      password: 'CorrectHorse123',
      acceptTerms: true,
      ageConfirmed: true,
    });
  const login = await request(app)
    .post('/api/auth/login')
    .send({ email, password: 'CorrectHorse123' });
  return login.body.accessToken as string;
}

beforeEach(async () => {
  state.enabled = true;
  handleUpdateMock.mockClear();
  await prisma.telegramLinkCode.deleteMany();
  await resetDatabase();
});

afterAll(async () => {
  await prisma.telegramLinkCode.deleteMany();
  await resetDatabase();
  await prisma.$disconnect();
});

describe('POST /api/telegram/webhook', () => {
  const update = {
    update_id: 1,
    message: { message_id: 1, chat: { id: 5, type: 'private' }, text: 'hi' },
  };

  it('accepts an update carrying the secret and hands it to the bot', async () => {
    const res = await request(app)
      .post('/api/telegram/webhook')
      .set('X-Telegram-Bot-Api-Secret-Token', SECRET)
      .send(update);

    expect(res.status).toBe(200);
    expect(handleUpdateMock).toHaveBeenCalledWith(update);
  });

  it.each([undefined, 'wrong', `${SECRET}x`])(
    'rejects a missing or wrong secret: %s',
    async (secret) => {
      const req = request(app).post('/api/telegram/webhook').send(update);
      if (secret) req.set('X-Telegram-Bot-Api-Secret-Token', secret);

      expect((await req).status).toBe(401);
      expect(handleUpdateMock).not.toHaveBeenCalled();
    },
  );

  it('does not exist when Telegram is not configured', async () => {
    state.enabled = false;
    const res = await request(app)
      .post('/api/telegram/webhook')
      .set('X-Telegram-Bot-Api-Secret-Token', SECRET)
      .send(update);

    expect(res.status).toBe(404);
    expect(handleUpdateMock).not.toHaveBeenCalled();
  });
});

describe('account linking API', () => {
  it('requires sign-in', async () => {
    expect((await request(app).get('/api/telegram/link')).status).toBe(401);
    expect((await request(app).post('/api/telegram/link-code')).status).toBe(401);
  });

  it('creates a one-time code with a one-tap link, storing only its hash', async () => {
    const token = await customerToken();
    const res = await request(app)
      .post('/api/telegram/link-code')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(201);
    expect(res.body.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(res.body.deepLink).toBe(`https://t.me/demo_bot?start=${res.body.code}`);
    const stored = await prisma.telegramLinkCode.findFirstOrThrow();
    expect(stored.codeHash).not.toContain(res.body.code);
  });

  it('reports and removes the link', async () => {
    const token = await customerToken();
    await prisma.user.updateMany({ data: { telegramChatId: '42' } });

    const status = await request(app)
      .get('/api/telegram/link')
      .set('Authorization', `Bearer ${token}`);
    expect(status.body).toMatchObject({ enabled: true, botUsername: 'demo_bot', linked: true });

    await request(app)
      .delete('/api/telegram/link')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const after = await request(app)
      .get('/api/telegram/link')
      .set('Authorization', `Bearer ${token}`);
    expect(after.body.linked).toBe(false);
  });

  it('says when Telegram is not set up', async () => {
    const token = await customerToken();
    state.enabled = false;

    const status = await request(app)
      .get('/api/telegram/link')
      .set('Authorization', `Bearer ${token}`);
    expect(status.body).toMatchObject({ enabled: false, linked: false });

    const code = await request(app)
      .post('/api/telegram/link-code')
      .set('Authorization', `Bearer ${token}`);
    expect(code.status).toBe(503);
    expect(code.body.code).toBe('TELEGRAM_NOT_CONFIGURED');
  });
});
