// Creates demo orders and refunds for one existing account, so the assistant's
// account investigation can be tried end to end.
//
//   npm run seed-demo-orders -- customer@example.com
//   npm run seed-demo-orders -- customer@example.com --replace   (delete that user's orders first)
//
// Dates are relative to now, so the refund-window scenarios stay meaningful.
// Refuses to run with NODE_ENV=production unless --allow-production is passed.
import 'dotenv/config';
import { randomInt } from 'node:crypto';

import type { OrderStatus, RefundStatus } from '@prisma/client';

import { prisma } from '../lib/prisma.js';

const DAY_MS = 24 * 60 * 60 * 1000;

interface DemoRefund {
  status: RefundStatus;
  reason: string;
  decisionNote?: string;
  requestedDaysAgo: number;
  decidedDaysAgo?: number;
  paidDaysAgo?: number;
}

interface DemoOrder {
  status: OrderStatus;
  items: Array<{ name: string; quantity: number; unitPriceCents: number }>;
  placedDaysAgo: number;
  shippedDaysAgo?: number;
  deliveredDaysAgo?: number;
  cancelledDaysAgo?: number;
  tracking?: boolean;
  refund?: DemoRefund;
}

const DEMO_ORDERS: DemoOrder[] = [
  {
    // Recently delivered, inside a typical 14-day refund window.
    status: 'DELIVERED',
    items: [{ name: 'Wireless Headphones', quantity: 1, unitPriceCents: 5999 }],
    placedDaysAgo: 9,
    shippedDaysAgo: 8,
    deliveredDaysAgo: 5,
    tracking: true,
  },
  {
    // In transit.
    status: 'SHIPPED',
    items: [
      { name: 'USB-C Charging Cable', quantity: 2, unitPriceCents: 1299 },
      { name: 'Phone Stand', quantity: 1, unitPriceCents: 1850 },
    ],
    placedDaysAgo: 3,
    shippedDaysAgo: 2,
    tracking: true,
  },
  {
    // Refund approved long ago but never paid: a case that should go to a human.
    status: 'DELIVERED',
    items: [{ name: 'Smart Watch', quantity: 1, unitPriceCents: 14900 }],
    placedDaysAgo: 30,
    shippedDaysAgo: 29,
    deliveredDaysAgo: 26,
    tracking: true,
    refund: {
      status: 'APPROVED',
      reason: 'Screen arrived cracked',
      requestedDaysAgo: 24,
      decidedDaysAgo: 22,
    },
  },
  {
    // Refund requested outside the window and rejected.
    status: 'DELIVERED',
    items: [{ name: 'Running Shoes', quantity: 1, unitPriceCents: 8900 }],
    placedDaysAgo: 45,
    shippedDaysAgo: 44,
    deliveredDaysAgo: 41,
    tracking: true,
    refund: {
      status: 'REJECTED',
      reason: 'Changed my mind',
      decisionNote: 'Requested after the 14-day refund window.',
      requestedDaysAgo: 20,
      decidedDaysAgo: 19,
    },
  },
  {
    // Cancelled before shipping, refunded in full.
    status: 'CANCELLED',
    items: [{ name: 'Bluetooth Speaker', quantity: 1, unitPriceCents: 4500 }],
    placedDaysAgo: 60,
    cancelledDaysAgo: 59,
    refund: {
      status: 'PAID',
      reason: 'Order cancelled',
      requestedDaysAgo: 59,
      decidedDaysAgo: 59,
      paidDaysAgo: 56,
    },
  },
];

function daysAgo(days: number | undefined, now: Date): Date | null {
  return days === undefined ? null : new Date(now.getTime() - days * DAY_MS);
}

async function uniqueOrderNumber(): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = `ORD-${randomInt(100_000, 1_000_000)}`;
    const taken = await prisma.order.findUnique({ where: { orderNumber: candidate } });
    if (!taken) return candidate;
  }
  throw new Error('Could not find a free order number.');
}

async function main() {
  const args = process.argv.slice(2);
  const email = args
    .find((arg) => !arg.startsWith('--'))
    ?.trim()
    .toLowerCase();
  const replace = args.includes('--replace');

  if (!email) {
    throw new Error('Usage: npm run seed-demo-orders -- <account email> [--replace]');
  }
  if (process.env.NODE_ENV === 'production' && !args.includes('--allow-production')) {
    throw new Error('NODE_ENV is production. Pass --allow-production to seed demo data anyway.');
  }

  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, name: true, email: true },
  });
  if (!user) throw new Error(`No account with email ${email}. Register it first.`);

  if (replace) {
    const { count } = await prisma.order.deleteMany({ where: { userId: user.id } });
    console.log(`Deleted ${count} existing order(s).`);
  }

  const now = new Date();
  const created: string[] = [];

  for (const demo of DEMO_ORDERS) {
    const orderNumber = await uniqueOrderNumber();
    const totalCents = demo.items.reduce(
      (sum, item) => sum + item.quantity * item.unitPriceCents,
      0,
    );

    await prisma.order.create({
      data: {
        orderNumber,
        userId: user.id,
        customerEmail: user.email,
        status: demo.status,
        items: demo.items,
        totalCents,
        trackingNumber: demo.tracking ? `1Z${randomInt(10 ** 9, 10 ** 10)}` : null,
        placedAt: daysAgo(demo.placedDaysAgo, now)!,
        shippedAt: daysAgo(demo.shippedDaysAgo, now),
        deliveredAt: daysAgo(demo.deliveredDaysAgo, now),
        cancelledAt: daysAgo(demo.cancelledDaysAgo, now),
        ...(demo.refund
          ? {
              refunds: {
                create: {
                  userId: user.id,
                  status: demo.refund.status,
                  amountCents: totalCents,
                  reason: demo.refund.reason,
                  decisionNote: demo.refund.decisionNote ?? null,
                  requestedAt: daysAgo(demo.refund.requestedDaysAgo, now)!,
                  decidedAt: daysAgo(demo.refund.decidedDaysAgo, now),
                  paidAt: daysAgo(demo.refund.paidDaysAgo, now),
                },
              },
            }
          : {}),
      },
    });

    created.push(
      `  ${orderNumber}  ${demo.status.padEnd(9)}  ${demo.items[0]!.name}${demo.refund ? `  (refund ${demo.refund.status})` : ''}`,
    );
  }

  console.log(`Created ${created.length} demo orders for ${user.name} <${email}>:`);
  console.log(created.join('\n'));
}

main()
  .catch((error: unknown) => {
    console.error('\nSeeding failed:', error instanceof Error ? error.message : 'Unknown error');
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
