import type { Prisma } from '@prisma/client';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  findOwnOrder,
  getOwnAccountSummary,
  listOwnRecentOrders,
} from '../src/investigation/account.tools.js';
import { investigateAccount } from '../src/investigation/investigate.js';
import { prisma } from '../src/lib/prisma.js';
import { resetDatabase } from './helpers/db.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-11-27T12:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

async function createUser(name: string) {
  return prisma.user.create({
    data: {
      name,
      email: `${name.toLowerCase()}@example.com`,
      passwordHash: 'not-a-real-hash',
      createdAt: ago(100),
    },
  });
}

async function createOrder(
  userId: string,
  orderNumber: string,
  extra: Partial<Prisma.OrderUncheckedCreateInput> = {},
) {
  return prisma.order.create({
    data: {
      orderNumber,
      userId,
      status: 'DELIVERED',
      items: [{ name: 'Wireless Headphones', quantity: 1, unitPriceCents: 5999 }],
      totalCents: 5999,
      placedAt: ago(9),
      shippedAt: ago(8),
      deliveredAt: ago(5),
      trackingNumber: '1Z999',
      ...extra,
    },
  });
}

let alice: { id: string };
let bob: { id: string };

beforeEach(async () => {
  await resetDatabase();
  alice = await createUser('Alice');
  bob = await createUser('Bob');
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await resetDatabase();
  await prisma.$disconnect();
});

describe('account tools: cross-customer isolation', () => {
  it("never returns another customer's order, even by its exact number", async () => {
    await createOrder(bob.id, 'ORD-20001');

    expect(await findOwnOrder(alice.id, 'ORD-20001')).toBeNull();
    expect(await findOwnOrder(bob.id, 'ORD-20001')).toMatchObject({ orderNumber: 'ORD-20001' });
  });

  it("lists only the customer's own orders, newest first, capped at 5", async () => {
    for (let i = 0; i < 7; i += 1) {
      await createOrder(alice.id, `ORD-1000${i}`, { placedAt: ago(10 + i) });
    }
    await createOrder(bob.id, 'ORD-20001', { placedAt: ago(1) });

    const orders = await listOwnRecentOrders(alice.id);

    expect(orders.map((o) => o.orderNumber)).toEqual([
      'ORD-10000',
      'ORD-10001',
      'ORD-10002',
      'ORD-10003',
      'ORD-10004',
    ]);
  });

  it('returns refunds with their order and drops malformed item data', async () => {
    const order = await createOrder(alice.id, 'ORD-10001', {
      items: [{ name: 'Smart Watch', quantity: 1, unitPriceCents: 14900 }, { bogus: true }],
    });
    await prisma.refund.create({
      data: {
        orderId: order.id,
        userId: alice.id,
        status: 'APPROVED',
        amountCents: 14900,
        requestedAt: ago(4),
        decidedAt: ago(3),
      },
    });

    const found = await findOwnOrder(alice.id, 'ORD-10001');

    expect(found?.items).toEqual([{ name: 'Smart Watch', quantity: 1, unitPriceCents: 14900 }]);
    expect(found?.refunds).toEqual([
      expect.objectContaining({ status: 'APPROVED', amountCents: 14900 }),
    ]);
  });

  it('account summary contains no credentials', async () => {
    await createOrder(alice.id, 'ORD-10001');

    const summary = await getOwnAccountSummary(alice.id);

    expect(summary).toEqual({
      name: 'Alice',
      email: 'alice@example.com',
      memberSince: ago(100),
      orderCount: 1,
    });
    expect(JSON.stringify(summary)).not.toContain('hash');
  });
});

describe('investigateAccount', () => {
  it('does nothing for a general policy question', async () => {
    await createOrder(alice.id, 'ORD-10001');

    const result = await investigateAccount(alice.id, 'What is your refund policy?', NOW);

    expect(result).toEqual({ findings: [], evidence: null, statusEvidence: null, elapsed: [] });
  });

  it('describes a named order with dates, status, tracking and refunds', async () => {
    await createOrder(alice.id, 'ORD-10001');

    const result = await investigateAccount(alice.id, 'Where is order ORD-10001?', NOW);

    expect(result.findings).toEqual([
      { step: 'order_lookup', status: 'found', label: 'Checked order ORD-10001' },
    ]);
    expect(result.evidence).toContain("Today's date: Nov 27, 2026.");
    expect(result.evidence).toContain('Order ORD-10001');
    expect(result.evidence).toContain('- Status: Delivered');
    expect(result.evidence).toContain('- Placed: Nov 18, 2026 (9 days ago)');
    expect(result.evidence).toContain('- Delivered: Nov 22, 2026 (5 days ago)');
    expect(result.evidence).toContain('- Tracking number: 1Z999');
    expect(result.evidence).toContain('- Items: 1 x Wireless Headphones ($59.99 each)');
    expect(result.evidence).toContain('- Refunds: none requested');
    expect(result.elapsed).toEqual([
      { label: 'Order ORD-10001 was placed', days: 9 },
      { label: 'Order ORD-10001 was delivered', days: 5 },
    ]);
  });

  it("reports another customer's order exactly like a missing one", async () => {
    await createOrder(bob.id, 'ORD-20001');

    const owned = await investigateAccount(alice.id, 'Where is ORD-20001?', NOW);
    const missing = await investigateAccount(alice.id, 'Where is ORD-99999?', NOW);

    expect(owned.findings).toEqual([
      {
        step: 'order_lookup',
        status: 'not_found',
        label: 'Order ORD-20001 not found on your account',
      },
    ]);
    expect(owned.evidence?.replace('20001', 'X')).toBe(missing.evidence?.replace('99999', 'X'));
    expect(owned.evidence).not.toContain('Headphones');
  });

  it('lists recent orders for "my order" and says so when there are none', async () => {
    const empty = await investigateAccount(alice.id, 'Where is my order?', NOW);
    expect(empty.findings).toEqual([
      { step: 'recent_orders', status: 'not_found', label: 'Checked your orders (none found)' },
    ]);
    expect(empty.evidence).toContain('This customer has no orders on their account.');

    await createOrder(alice.id, 'ORD-10001');
    await createOrder(alice.id, 'ORD-10002', {
      status: 'SHIPPED',
      deliveredAt: null,
      placedAt: ago(2),
    });

    const two = await investigateAccount(alice.id, 'Where is my order?', NOW);
    expect(two.findings[0]?.label).toBe('Checked your 2 most recent orders');
    expect(two.evidence!.indexOf('ORD-10002')).toBeLessThan(two.evidence!.indexOf('ORD-10001'));
  });

  it('does not report elapsed days for cancelled orders', async () => {
    await createOrder(alice.id, 'ORD-10001', { status: 'CANCELLED', cancelledAt: ago(8) });

    const result = await investigateAccount(alice.id, 'What happened to ORD-10001?', NOW);

    expect(result.evidence).toContain('- Status: Cancelled');
    expect(result.elapsed).toEqual([]);
  });

  it('reports known service problems when the customer describes one', async () => {
    await prisma.serviceIncident.create({
      data: {
        title: 'Card payments failing',
        message: 'Some card payments fail at checkout. PayPal still works.',
        component: 'Checkout',
        impact: 'PARTIAL_OUTAGE',
        status: 'IDENTIFIED',
        startedAt: ago(0),
      },
    });
    await prisma.serviceIncident.create({
      data: { title: 'Old problem', message: 'Fixed.', status: 'RESOLVED', resolvedAt: ago(1) },
    });

    const result = await investigateAccount(alice.id, 'Checkout keeps giving me an error', NOW);

    expect(result.findings).toEqual([
      {
        step: 'service_status',
        status: 'found',
        label: 'Checked service status (1 known problem)',
      },
    ]);
    // No account records were read, so there is no account section.
    expect(result.evidence).toBeNull();
    expect(result.statusEvidence).toContain('Known problem: Card payments failing');
    expect(result.statusEvidence).toContain('- Impact: Partial outage');
    expect(result.statusEvidence).toContain('- Status: Cause identified, fix in progress');
    expect(result.statusEvidence).toContain('- Affected area: Checkout');
    expect(result.statusEvidence).toContain('PayPal still works.');
    expect(result.statusEvidence).not.toContain('Old problem');
  });

  it('says no problems are reported without claiming the service works', async () => {
    const result = await investigateAccount(alice.id, 'The app is not working', NOW);

    expect(result.findings).toEqual([
      {
        step: 'service_status',
        status: 'not_found',
        label: 'Checked service status (no known problems)',
      },
    ]);
    expect(result.statusEvidence).toContain('No service problems are currently reported.');
    expect(result.statusEvidence).toContain('does not prove the service is working');
  });

  it('reports an unreachable status system as unknown', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(prisma.serviceIncident, 'findMany').mockRejectedValue(new Error('down'));

    const result = await investigateAccount(alice.id, 'Is the site down?', NOW);

    expect(result.findings).toEqual([
      {
        step: 'service_status',
        status: 'unavailable',
        label: "Couldn't check service status right now",
      },
    ]);
    expect(result.statusEvidence).toContain('could not be reached');
  });

  it('reports an unreachable database as unknown instead of "no orders"', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(prisma.order, 'findMany').mockRejectedValue(
      Object.assign(new Error('connection refused, password=secret'), { code: 'P1001' }),
    );

    const result = await investigateAccount(alice.id, 'Where is my order?', NOW);

    expect(result.findings).toEqual([
      {
        step: 'recent_orders',
        status: 'unavailable',
        label: "Couldn't check your orders right now",
      },
    ]);
    expect(result.evidence).toContain('could not be reached');
    expect(result.evidence).not.toContain('no orders');
    expect(consoleError).toHaveBeenCalledWith('[investigation] recent_orders failed (P1001).');
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain('secret');
  });
});
