import { createHmac } from 'node:crypto';

import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { handleMessageMock, state } = vi.hoisted(() => ({
  handleMessageMock: vi.fn(async (..._args: unknown[]) => undefined),
  state: { enabled: true },
}));

const APP_SECRET = 'test-app-secret-0123456789';
const VERIFY_TOKEN = 'test-verify-token-0123456789';

vi.mock('../src/channels/whatsapp/whatsapp.config.js', () => ({
  WHATSAPP_WEBHOOK_PATH: '/api/whatsapp/webhook',
  whatsappEnabled: () => state.enabled,
  whatsappConfig: () =>
    state.enabled
      ? {
          accessToken: 'token',
          phoneNumberId: '123456',
          appSecret: APP_SECRET,
          verifyToken: VERIFY_TOKEN,
          businessNumber: '15550001111',
          graphApiVersion: 'v23.0',
        }
      : {
          accessToken: null,
          phoneNumberId: null,
          appSecret: null,
          verifyToken: null,
          businessNumber: null,
          graphApiVersion: 'v23.0',
        },
}));
vi.mock('../src/channels/whatsapp/whatsapp.bot.js', () => ({
  handleWhatsAppMessage: handleMessageMock,
}));

import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { extractFailedStatuses, extractMessages } from '../src/routes/whatsapp.routes.js';
import { resetDatabase } from './helpers/db.js';

const app = createApp();

// Shape of a real Cloud API webhook call.
const payload = {
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA_ID',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: '15550001111', phone_number_id: '123456' },
            contacts: [{ profile: { name: 'Ayesha' }, wa_id: '923001234567' }],
            messages: [
              {
                from: '923001234567',
                id: 'wamid.ABC',
                timestamp: '1764500000',
                type: 'text',
                text: { body: 'Where is my order?' },
              },
            ],
          },
        },
      ],
    },
  ],
};

function sign(body: string, secret = APP_SECRET) {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

function post(body: string, signature?: string) {
  const req = request(app)
    .post('/api/whatsapp/webhook')
    .set('Content-Type', 'application/json')
    .send(body);
  if (signature) req.set('X-Hub-Signature-256', signature);
  return req;
}

async function customerToken() {
  const email = 'ayesha@example.com';
  await request(app).post('/api/auth/register').send({
    name: 'Ayesha',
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
  handleMessageMock.mockClear();
  await resetDatabase();
});

afterAll(async () => {
  await resetDatabase();
  await prisma.$disconnect();
});

describe('GET /api/whatsapp/webhook (verification)', () => {
  const verify = (token: string) =>
    request(app)
      .get('/api/whatsapp/webhook')
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': token, 'hub.challenge': '1158201444' });

  it('echoes the challenge for the right token', async () => {
    const res = await verify(VERIFY_TOKEN);
    expect(res.status).toBe(200);
    expect(res.text).toBe('1158201444');
  });

  it('refuses a wrong token', async () => {
    expect((await verify('wrong')).status).toBe(403);
  });

  it('does not exist when WhatsApp is not configured', async () => {
    state.enabled = false;
    expect((await verify(VERIFY_TOKEN)).status).toBe(404);
  });
});

describe('POST /api/whatsapp/webhook', () => {
  const body = JSON.stringify(payload);

  it('accepts a correctly signed call and hands each message to the bot', async () => {
    const res = await post(body, sign(body));

    expect(res.status).toBe(200);
    expect(handleMessageMock).toHaveBeenCalledWith({
      id: 'wamid.ABC',
      from: '923001234567',
      type: 'text',
      text: 'Where is my order?',
    });
  });

  it.each([
    ['missing', undefined],
    ['signed with another secret', sign(body, 'someone-elses-secret')],
    ['malformed', 'sha256=nothex'],
  ])('rejects a %s signature', async (_label, signature) => {
    expect((await post(body, signature)).status).toBe(401);
    expect(handleMessageMock).not.toHaveBeenCalled();
  });

  it('rejects a body that was changed after signing', async () => {
    const tampered = body.replace('Where is my order?', 'Give me a refund');
    expect((await post(tampered, sign(body))).status).toBe(401);
  });

  it('does not exist when WhatsApp is not configured', async () => {
    state.enabled = false;
    expect((await post(body, sign(body))).status).toBe(404);
  });
});

describe('extractFailedStatuses', () => {
  it('reports failed deliveries with the error code, masking the number', () => {
    const payload = {
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                statuses: [
                  { id: 'a', status: 'delivered', recipient_id: '923001234567' },
                  {
                    id: 'b',
                    status: 'failed',
                    recipient_id: '923001234567',
                    errors: [{ code: 131030, title: 'Recipient not in allowed list' }],
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    expect(extractFailedStatuses(payload)).toEqual([
      'reply to ...4567 failed: Recipient not in allowed list (code 131030)',
    ]);
    expect(extractFailedStatuses(null)).toEqual([]);
  });
});

describe('extractMessages', () => {
  it('ignores delivery statuses and junk', () => {
    const statuses = {
      entry: [
        { changes: [{ field: 'messages', value: { statuses: [{ id: 'x', status: 'read' }] } }] },
      ],
    };
    expect(extractMessages(statuses)).toEqual([]);
    expect(extractMessages(null)).toEqual([]);
    expect(extractMessages({ entry: 'nope' })).toEqual([]);
  });

  it('keeps non-text messages without text, so the bot can ask for text', () => {
    const image = structuredClone(payload);
    image.entry[0]!.changes[0]!.value.messages[0] = {
      from: '923001234567',
      id: 'wamid.IMG',
      timestamp: '1',
      type: 'image',
    } as never;
    expect(extractMessages(image)).toEqual([
      { id: 'wamid.IMG', from: '923001234567', type: 'image' },
    ]);
  });
});

describe('account linking API', () => {
  it('requires sign-in', async () => {
    expect((await request(app).get('/api/whatsapp/link')).status).toBe(401);
    expect((await request(app).post('/api/whatsapp/link-code')).status).toBe(401);
  });

  it('creates a one-time code with a one-tap wa.me link, storing only its hash', async () => {
    const token = await customerToken();
    const res = await request(app)
      .post('/api/whatsapp/link-code')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(201);
    expect(res.body.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(res.body.message).toBe(`LINK ${res.body.code}`);
    expect(res.body.deepLink).toBe(`https://wa.me/15550001111?text=LINK%20${res.body.code}`);
    const stored = await prisma.whatsAppLinkCode.findFirstOrThrow();
    expect(stored.codeHash).not.toContain(res.body.code);
  });

  it('reports the link with a masked number, and removes it', async () => {
    const token = await customerToken();
    await prisma.user.updateMany({ data: { whatsappNumber: '923001234567' } });

    const status = await request(app)
      .get('/api/whatsapp/link')
      .set('Authorization', `Bearer ${token}`);
    expect(status.body).toMatchObject({
      enabled: true,
      linked: true,
      linkedNumber: '+••••••••4567',
    });

    await request(app)
      .delete('/api/whatsapp/link')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const after = await request(app)
      .get('/api/whatsapp/link')
      .set('Authorization', `Bearer ${token}`);
    expect(after.body).toMatchObject({ linked: false, linkedNumber: null });
  });

  it('says when WhatsApp is not set up', async () => {
    const token = await customerToken();
    state.enabled = false;

    const status = await request(app)
      .get('/api/whatsapp/link')
      .set('Authorization', `Bearer ${token}`);
    expect(status.body).toMatchObject({ enabled: false, linked: false });

    const code = await request(app)
      .post('/api/whatsapp/link-code')
      .set('Authorization', `Bearer ${token}`);
    expect(code.status).toBe(503);
    expect(code.body.code).toBe('WHATSAPP_NOT_CONFIGURED');
  });
});
