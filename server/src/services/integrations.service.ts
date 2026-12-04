// Orders sent by a store's own system, authenticated with an API key.
//
// Linking rule: an order is attached to an account automatically only when the
// account's email is verified (Google sign-in). Anyone can register with any
// email address here, so an unverified match would let a stranger read
// someone else's orders. Other customers attach an order with the one-time
// claim link returned when the order is created.
import type { Prisma } from '@prisma/client';

import { config } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { generateOpaqueToken, hashToken } from '../lib/tokens.js';
import type { IntegrationOrderInput } from '../schemas/integrations.schemas.js';

const KEY_PREFIX = 'sdk_';

export interface ApiKeySummary {
  id: string;
  name: string;
  prefix: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

const keySelect = {
  id: true,
  name: true,
  prefix: true,
  createdAt: true,
  lastUsedAt: true,
  revokedAt: true,
} as const;

export function listApiKeys(): Promise<ApiKeySummary[]> {
  return prisma.apiKey.findMany({ orderBy: { createdAt: 'desc' }, select: keySelect });
}

/** The full key is returned only here; only its hash is stored. */
export async function createApiKey(
  name: string,
  createdById: string,
): Promise<ApiKeySummary & { key: string }> {
  const key = `${KEY_PREFIX}${generateOpaqueToken()}`;
  const created = await prisma.apiKey.create({
    data: { name, keyHash: hashToken(key), prefix: key.slice(0, 12), createdById },
    select: keySelect,
  });
  return { ...created, key };
}

export async function revokeApiKey(id: string): Promise<void> {
  const { count } = await prisma.apiKey.updateMany({
    where: { id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count === 0) throw new AppError(404, 'API_KEY_NOT_FOUND', 'API key not found');
}

/** Returns the key's id, or null for an unknown or revoked key. */
export async function authenticateApiKey(key: string): Promise<string | null> {
  if (!key.startsWith(KEY_PREFIX)) return null;
  const found = await prisma.apiKey.findUnique({
    where: { keyHash: hashToken(key) },
    select: { id: true, revokedAt: true },
  });
  if (!found || found.revokedAt) return null;
  await prisma.apiKey.update({ where: { id: found.id }, data: { lastUsedAt: new Date() } });
  return found.id;
}

function claimUrl(token: string): string {
  const base = config.appBaseUrl ?? config.corsOrigins[0] ?? '';
  return `${base}/claim-order?token=${encodeURIComponent(token)}`;
}

export interface OrderSyncResult {
  orderNumber: string;
  status: 'created' | 'updated';
  linked: boolean;
  /** Only for orders not yet linked when created; give it to the customer. */
  claimUrl?: string;
}

async function syncOne(order: IntegrationOrderInput): Promise<OrderSyncResult> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.order.findUnique({
      where: { orderNumber: order.orderNumber },
      select: { id: true, userId: true, customerEmail: true },
    });

    const verifiedOwner = await tx.user.findFirst({
      where: { email: order.customerEmail, emailVerifiedAt: { not: null } },
      select: { id: true },
    });
    // A claimed order stays with its owner while the email is unchanged.
    const keepOwner = existing?.userId && existing.customerEmail === order.customerEmail;
    const userId = verifiedOwner?.id ?? (keepOwner ? existing.userId : null);

    const fields = {
      customerEmail: order.customerEmail,
      status: order.status,
      items: order.items as unknown as Prisma.InputJsonValue,
      totalCents: order.totalCents,
      currency: order.currency,
      trackingNumber: order.trackingNumber ?? null,
      placedAt: order.placedAt,
      shippedAt: order.shippedAt ?? null,
      deliveredAt: order.deliveredAt ?? null,
      cancelledAt: order.cancelledAt ?? null,
      userId,
    };

    let token: string | null = null;
    let orderId: string;
    if (existing) {
      await tx.order.update({ where: { id: existing.id }, data: fields });
      orderId = existing.id;
    } else {
      token = userId ? null : generateOpaqueToken();
      const created = await tx.order.create({
        data: {
          orderNumber: order.orderNumber,
          ...fields,
          ...(token ? { claimTokenHash: hashToken(token) } : {}),
        },
        select: { id: true },
      });
      orderId = created.id;
    }

    if (order.refunds) {
      await tx.refund.deleteMany({ where: { orderId } });
      if (order.refunds.length > 0) {
        await tx.refund.createMany({
          data: order.refunds.map((refund) => ({
            orderId,
            userId,
            status: refund.status,
            amountCents: refund.amountCents,
            reason: refund.reason ?? null,
            decisionNote: refund.decisionNote ?? null,
            requestedAt: refund.requestedAt,
            decidedAt: refund.decidedAt ?? null,
            paidAt: refund.paidAt ?? null,
          })),
        });
      }
    } else {
      await tx.refund.updateMany({ where: { orderId }, data: { userId } });
    }

    return {
      orderNumber: order.orderNumber,
      status: existing ? 'updated' : 'created',
      linked: userId !== null,
      ...(token ? { claimUrl: claimUrl(token) } : {}),
    };
  });
}

export async function syncOrders(orders: IntegrationOrderInput[]): Promise<OrderSyncResult[]> {
  const results: OrderSyncResult[] = [];
  for (const order of orders) results.push(await syncOne(order));
  return results;
}

/** Attaches the order behind a claim link to `userId`. Each link works once. */
export async function claimOrder(userId: string, token: string): Promise<{ orderNumber: string }> {
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { claimTokenHash: hashToken(token) },
      select: { id: true, orderNumber: true, userId: true },
    });
    if (!order) {
      throw new AppError(
        404,
        'CLAIM_LINK_INVALID',
        'This link is not valid or has already been used.',
      );
    }
    if (order.userId && order.userId !== userId) {
      throw new AppError(
        409,
        'ORDER_ALREADY_LINKED',
        'This order is already linked to another account.',
      );
    }
    await tx.order.update({
      where: { id: order.id },
      data: { userId, claimTokenHash: null },
    });
    await tx.refund.updateMany({ where: { orderId: order.id }, data: { userId } });
    return { orderNumber: order.orderNumber };
  });
}

/** Links unclaimed orders to an account whose email was just verified. */
export async function linkOrdersForVerifiedEmail(userId: string, email: string): Promise<number> {
  const { count } = await prisma.order.updateMany({
    where: { customerEmail: email, userId: null },
    data: { userId },
  });
  if (count > 0) {
    await prisma.refund.updateMany({
      where: { userId: null, order: { customerEmail: email, userId } },
      data: { userId },
    });
  }
  return count;
}
