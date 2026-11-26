// Read-only, permission-scoped access to a customer's own records.
//
// Security rule for this module: every query takes the authenticated user's id
// as its first argument and includes it in the WHERE clause. Nothing here ever
// accepts a user id from the model or from request text, and a record owned by
// someone else is reported exactly like a record that does not exist, so the
// assistant cannot be used to probe other customers' order numbers.
import type { OrderStatus, RefundStatus } from '@prisma/client';

import { prisma } from '../lib/prisma.js';

export interface OrderItem {
  name: string;
  quantity: number;
  unitPriceCents: number;
}

export interface RefundRecord {
  status: RefundStatus;
  amountCents: number;
  reason: string | null;
  decisionNote: string | null;
  requestedAt: Date;
  decidedAt: Date | null;
  paidAt: Date | null;
}

export interface OrderRecord {
  orderNumber: string;
  status: OrderStatus;
  items: OrderItem[];
  totalCents: number;
  currency: string;
  trackingNumber: string | null;
  placedAt: Date;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  refunds: RefundRecord[];
}

export interface AccountSummary {
  name: string;
  email: string;
  memberSince: Date;
  orderCount: number;
}

const ORDER_SELECT = {
  orderNumber: true,
  status: true,
  items: true,
  totalCents: true,
  currency: true,
  trackingNumber: true,
  placedAt: true,
  shippedAt: true,
  deliveredAt: true,
  cancelledAt: true,
  refunds: {
    orderBy: { requestedAt: 'asc' },
    select: {
      status: true,
      amountCents: true,
      reason: true,
      decisionNote: true,
      requestedAt: true,
      decidedAt: true,
      paidAt: true,
    },
  },
} as const;

/** Most orders the assistant will read for one question. */
export const MAX_RECENT_ORDERS = 5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** `items` is JSON in the database; anything malformed is dropped, not guessed. */
function parseItems(raw: unknown): OrderItem[] {
  if (!Array.isArray(raw)) return [];

  return raw.flatMap((item) =>
    isRecord(item) &&
    typeof item.name === 'string' &&
    Number.isInteger(item.quantity) &&
    Number.isInteger(item.unitPriceCents)
      ? [
          {
            name: item.name,
            quantity: item.quantity as number,
            unitPriceCents: item.unitPriceCents as number,
          },
        ]
      : [],
  );
}

type SelectedOrder = Omit<OrderRecord, 'items'> & { items: unknown };

function toOrderRecord(order: SelectedOrder): OrderRecord {
  return { ...order, items: parseItems(order.items) };
}

/** One order by its customer-facing number, only if it belongs to `userId`. */
export async function findOwnOrder(
  userId: string,
  orderNumber: string,
): Promise<OrderRecord | null> {
  const order = await prisma.order.findFirst({
    where: { userId, orderNumber },
    select: ORDER_SELECT,
  });

  return order ? toOrderRecord(order) : null;
}

/** The customer's most recent orders, newest first. */
export async function listOwnRecentOrders(
  userId: string,
  limit = MAX_RECENT_ORDERS,
): Promise<OrderRecord[]> {
  const orders = await prisma.order.findMany({
    where: { userId },
    orderBy: { placedAt: 'desc' },
    take: Math.min(Math.max(1, limit), MAX_RECENT_ORDERS),
    select: ORDER_SELECT,
  });

  return orders.map(toOrderRecord);
}

/** Basic, non-sensitive account facts. Never includes credentials or tokens. */
export async function getOwnAccountSummary(userId: string): Promise<AccountSummary | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { name: true, email: true, createdAt: true, _count: { select: { orders: true } } },
  });

  if (!user) return null;

  return {
    name: user.name,
    email: user.email,
    memberSince: user.createdAt,
    orderCount: user._count.orders,
  };
}
