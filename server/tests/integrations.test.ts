import type { Role } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { linkOrdersForVerifiedEmail } from '../src/services/integrations.service.js';
import { resetDatabase } from './helpers/db.js';

const app = createApp();
const PASSWORD = 'CorrectHorse123';

async function account(name: string, role: Role = 'CUSTOMER') {
  const email = `${name.toLowerCase().replace(/\s+/g, '.')}@example.com`;
  await request(app)
    .post('/api/auth/register')
    .send({ name, email, password: PASSWORD, acceptTerms: true, ageConfirmed: true });
  const user = await prisma.user.update({ where: { email }, data: { role } });
  const login = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
  return { id: user.id, email, token: login.body.accessToken as string };
}

const as = (token: string) => ({ Authorization: `Bearer ${token}` });

function order(overrides: Record<string, unknown> = {}) {
  return {
    orderNumber: 'ORD-90001',
    customerEmail: 'Cara@Example.com',
    status: 'SHIPPED',
    items: [{ name: 'Desk Lamp', quantity: 1, unitPriceCents: 4500 }],
    totalCents: 4500,
    currency: 'pkr',
    trackingNumber: 'TRK-1',
    placedAt: '2026-11-28T10:00:00Z',
    shippedAt: '2026-11-29T10:00:00Z',
    ...overrides,
  };
}

let admin: { id: string; token: string };
let apiKey: string;

async function send(orders: unknown[], key = apiKey) {
  return request(app).post('/api/integrations/orders').set(as(key)).send({ orders });
}

beforeEach(async () => {
  await resetDatabase();
  admin = await account('Admin Ann', 'ADMIN');
  const created = await request(app)
    .post('/api/admin/api-keys')
    .set(as(admin.token))
    .send({ name: 'Main store' });
  apiKey = created.body.apiKey.key;
});

afterAll(async () => {
  await resetDatabase();
  await prisma.$disconnect();
});

describe('API keys', () => {
  it('shows the full key once and stores only its hash', async () => {
    expect(apiKey).toMatch(/^sdk_/);
    const list = await request(app).get('/api/admin/api-keys').set(as(admin.token));
    expect(list.body.keys).toEqual([
      expect.objectContaining({ name: 'Main store', prefix: apiKey.slice(0, 12), revokedAt: null }),
    ]);
    expect(JSON.stringify(list.body)).not.toContain(apiKey);
    const stored = await prisma.apiKey.findFirstOrThrow();
    expect(stored.keyHash).not.toContain(apiKey);
  });

  it('is managed by administrators only', async () => {
    const agent = await account('Agent Al', 'SUPPORT_AGENT');
    expect((await request(app).get('/api/admin/api-keys').set(as(agent.token))).status).toBe(403);
    expect(
      (await request(app).post('/api/admin/api-keys').set(as(agent.token)).send({ name: 'x' }))
        .status,
    ).toBe(403);
  });

  it('stops working once revoked', async () => {
    const key = await prisma.apiKey.findFirstOrThrow();
    await request(app).delete(`/api/admin/api-keys/${key.id}`).set(as(admin.token)).expect(200);

    expect((await send([order()])).status).toBe(401);
  });
});

describe('POST /api/integrations/orders', () => {
  it('rejects a missing or wrong key, and a user session token', async () => {
    expect(
      (
        await request(app)
          .post('/api/integrations/orders')
          .send({ orders: [order()] })
      ).status,
    ).toBe(401);
    expect((await send([order()], 'sdk_wrong')).status).toBe(401);
    expect((await send([order()], admin.token)).status).toBe(401);
  });

  it('creates an order, normalizing email and currency, and returns a claim link', async () => {
    const res = await send([order()]);

    expect(res.status).toBe(200);
    expect(res.body.results).toEqual([
      expect.objectContaining({ orderNumber: 'ORD-90001', status: 'created', linked: false }),
    ]);
    expect(res.body.results[0].claimUrl).toMatch(/\/claim-order\?token=/);
    const stored = await prisma.order.findUniqueOrThrow({ where: { orderNumber: 'ORD-90001' } });
    expect(stored).toMatchObject({
      customerEmail: 'cara@example.com',
      currency: 'PKR',
      userId: null,
    });
    expect(stored.claimTokenHash).toHaveLength(64);
  });

  it('updates the same order by number, replacing refunds only when sent', async () => {
    await send([
      order({
        refunds: [{ status: 'REQUESTED', amountCents: 4500, requestedAt: '2026-12-01T00:00:00Z' }],
      }),
    ]);
    const res = await send([order({ status: 'DELIVERED', deliveredAt: '2026-12-02T00:00:00Z' })]);

    expect(res.body.results[0]).toEqual({
      orderNumber: 'ORD-90001',
      status: 'updated',
      linked: false,
    });
    const stored = await prisma.order.findUniqueOrThrow({
      where: { orderNumber: 'ORD-90001' },
      include: { refunds: true },
    });
    expect(stored.status).toBe('DELIVERED');
    expect(stored.refunds).toHaveLength(1);

    await send([order({ refunds: [] })]);
    expect(await prisma.refund.count()).toBe(0);
  });

  it('does NOT attach an order to an unverified account with the same email', async () => {
    const cara = await account('Cara');

    const res = await send([order()]);

    expect(res.body.results[0].linked).toBe(false);
    const stored = await prisma.order.findUniqueOrThrow({ where: { orderNumber: 'ORD-90001' } });
    expect(stored.userId).toBeNull();
    expect(cara.id).toBeTruthy();
  });

  it('attaches the order automatically to a verified account', async () => {
    const cara = await account('Cara');
    await prisma.user.update({ where: { id: cara.id }, data: { emailVerifiedAt: new Date() } });

    const res = await send([order()]);

    expect(res.body.results[0]).toEqual({
      orderNumber: 'ORD-90001',
      status: 'created',
      linked: true,
    });
    const stored = await prisma.order.findUniqueOrThrow({ where: { orderNumber: 'ORD-90001' } });
    expect(stored.userId).toBe(cara.id);
    expect(stored.claimTokenHash).toBeNull();
  });

  it('validates every order and rejects too many at once', async () => {
    expect((await send([order({ customerEmail: 'not-an-email' })])).status).toBe(400);
    expect((await send([order({ status: 'LOST' })])).status).toBe(400);
    expect((await send([order({ orderNumber: 'bad number!' })])).status).toBe(400);
    expect((await send([])).status).toBe(400);
    const tooMany = Array.from({ length: 101 }, (_, i) =>
      order({ orderNumber: `ORD-${10000 + i}` }),
    );
    expect((await send(tooMany)).status).toBe(400);
  });
});

describe('claiming an order', () => {
  async function claimToken() {
    const res = await send([
      order({
        refunds: [{ status: 'APPROVED', amountCents: 4500, requestedAt: '2026-12-01T00:00:00Z' }],
      }),
    ]);
    return new URL(res.body.results[0].claimUrl, 'http://x').searchParams.get('token')!;
  }

  it('attaches the order and its refunds to the signed-in customer, once', async () => {
    const cara = await account('Cara');
    const token = await claimToken();

    const res = await request(app).post('/api/orders/claim').set(as(cara.token)).send({ token });

    expect(res.status).toBe(200);
    expect(res.body.orderNumber).toBe('ORD-90001');
    const stored = await prisma.order.findUniqueOrThrow({
      where: { orderNumber: 'ORD-90001' },
      include: { refunds: true },
    });
    expect(stored.userId).toBe(cara.id);
    expect(stored.refunds.every((r) => r.userId === cara.id)).toBe(true);

    const again = await request(app).post('/api/orders/claim').set(as(cara.token)).send({ token });
    expect(again.status).toBe(404);
  });

  it('keeps a claimed order with its owner when the store updates it', async () => {
    const cara = await account('Cara');
    const token = await claimToken();
    await request(app).post('/api/orders/claim').set(as(cara.token)).send({ token });

    const res = await send([order({ status: 'DELIVERED' })]);

    expect(res.body.results[0].linked).toBe(true);
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { orderNumber: 'ORD-90001' } })).userId,
    ).toBe(cara.id);
  });

  it('requires sign-in and a real token', async () => {
    const cara = await account('Cara');
    expect(
      (
        await request(app)
          .post('/api/orders/claim')
          .send({ token: 'x'.repeat(43) })
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post('/api/orders/claim')
          .set(as(cara.token))
          .send({ token: 'x'.repeat(43) })
      ).status,
    ).toBe(404);
  });

  it('links waiting orders when an account email becomes verified', async () => {
    const cara = await account('Cara');
    await send([order()]);

    expect(await linkOrdersForVerifiedEmail(cara.id, cara.email)).toBe(1);
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { orderNumber: 'ORD-90001' } })).userId,
    ).toBe(cara.id);
  });
});
