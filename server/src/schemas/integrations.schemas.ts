import { z } from 'zod';

export const MAX_ORDERS_PER_REQUEST = 100;

const dateTime = z.coerce.date();

const refundSchema = z.object({
  status: z.enum(['REQUESTED', 'APPROVED', 'REJECTED', 'PAID']),
  amountCents: z.number().int().min(0),
  reason: z.string().trim().max(500).optional(),
  decisionNote: z.string().trim().max(500).optional(),
  requestedAt: dateTime,
  decidedAt: dateTime.optional(),
  paidAt: dateTime.optional(),
});

export const integrationOrderSchema = z.object({
  orderNumber: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{3,40}$/, 'orderNumber must be 3-40 letters, digits, "-" or "_"'),
  customerEmail: z
    .string()
    .trim()
    .max(255)
    .refine((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), 'customerEmail must be an email')
    .transform((value) => value.toLowerCase()),
  status: z.enum(['PENDING', 'PAID', 'SHIPPED', 'DELIVERED', 'CANCELLED']),
  items: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        quantity: z.number().int().min(1).max(10_000),
        unitPriceCents: z.number().int().min(0),
      }),
    )
    .max(50)
    .default([]),
  totalCents: z.number().int().min(0),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, 'currency must be a 3-letter code')
    .transform((value) => value.toUpperCase())
    .default('USD'),
  trackingNumber: z.string().trim().max(80).optional(),
  placedAt: dateTime,
  shippedAt: dateTime.optional(),
  deliveredAt: dateTime.optional(),
  cancelledAt: dateTime.optional(),
  /** When present, replaces the order's refunds. Omit to leave them unchanged. */
  refunds: z.array(refundSchema).max(20).optional(),
});

export const integrationOrdersSchema = z.object({
  orders: z.array(integrationOrderSchema).min(1).max(MAX_ORDERS_PER_REQUEST),
});

export const createApiKeySchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
});

export const apiKeyIdParamsSchema = z.object({ id: z.string().uuid('Invalid key id') });

export const claimOrderSchema = z.object({
  token: z.string().trim().min(20).max(200),
});

export type IntegrationOrderInput = z.infer<typeof integrationOrderSchema>;
