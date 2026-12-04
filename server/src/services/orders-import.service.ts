// Orders uploaded by an admin as a CSV file: one row per item, rows with the
// same order number form one order. Same rules as the Orders API: the file is
// checked in full first, and nothing is saved if any row has a problem.
import { AppError } from '../lib/errors.js';
import { parseCsv } from '../lib/csv.js';
import {
  integrationOrderSchema,
  type IntegrationOrderInput,
} from '../schemas/integrations.schemas.js';
import { syncOrders, type OrderSyncResult } from './integrations.service.js';

export const MAX_IMPORT_ORDERS = 500;
const MAX_IMPORT_ROWS = 5000;
const MAX_REPORTED_ERRORS = 50;

export const CSV_COLUMNS = [
  'order_number',
  'customer_email',
  'status',
  'placed_at',
  'total',
  'currency',
  'tracking_number',
  'shipped_at',
  'delivered_at',
  'cancelled_at',
  'item_name',
  'quantity',
  'unit_price',
  'refund_status',
  'refund_amount',
  'refund_reason',
  'refund_requested_at',
] as const;

const REQUIRED = ['order_number', 'customer_email', 'status', 'placed_at', 'total'] as const;

type Column = (typeof CSV_COLUMNS)[number];
type Row = Partial<Record<Column, string>> & { line: number };

export interface ImportError {
  row: number;
  message: string;
}

const normalizeHeader = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

/** "45", "45.5", "1,250.00" -> cents. Returns NaN when not a plain amount. */
function toCents(value: string): number {
  const cleaned = value.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return Number.NaN;
  return Math.round(Number(cleaned) * 100);
}

function readRows(text: string): Row[] {
  const [header, ...body] = parseCsv(text);
  if (!header) throw new AppError(400, 'CSV_EMPTY', 'The file is empty.');

  const columns = header.map(normalizeHeader);
  const missing = REQUIRED.filter((name) => !columns.includes(name));
  if (missing.length > 0) {
    throw new AppError(400, 'CSV_MISSING_COLUMNS', `Missing column(s): ${missing.join(', ')}.`);
  }
  if (body.length === 0) throw new AppError(400, 'CSV_EMPTY', 'The file has no order rows.');
  if (body.length > MAX_IMPORT_ROWS) {
    throw new AppError(400, 'CSV_TOO_LARGE', `Use at most ${MAX_IMPORT_ROWS} rows per file.`);
  }

  return body.map((cells, index) => {
    const row: Row = { line: index + 2 };
    columns.forEach((name, i) => {
      const value = cells[i]?.trim();
      if (value && (CSV_COLUMNS as readonly string[]).includes(name)) row[name as Column] = value;
    });
    return row;
  });
}

function buildOrder(rows: Row[], errors: ImportError[]): unknown {
  const first = rows[0]!;
  const money = (row: Row, column: Column): number | undefined => {
    const value = row[column];
    if (value === undefined) return undefined;
    const cents = toCents(value);
    if (Number.isNaN(cents)) {
      errors.push({ row: row.line, message: `${column} must be an amount like 45.00` });
      return 0; // already reported; keeps the schema check from repeating it
    }
    return cents;
  };

  const items = rows
    .filter((row) => row.item_name)
    .map((row) => {
      const quantity = row.quantity === undefined ? 1 : Number(row.quantity);
      return { name: row.item_name, quantity, unitPriceCents: money(row, 'unit_price') ?? 0 };
    });

  const refundRow = rows.find((row) => row.refund_status);
  const totalCents = money(first, 'total');

  return {
    orderNumber: first.order_number,
    customerEmail: first.customer_email,
    status: first.status?.toUpperCase(),
    placedAt: first.placed_at,
    totalCents,
    currency: first.currency,
    trackingNumber: first.tracking_number,
    shippedAt: first.shipped_at,
    deliveredAt: first.delivered_at,
    cancelledAt: first.cancelled_at,
    items,
    ...(refundRow
      ? {
          refunds: [
            {
              status: refundRow.refund_status?.toUpperCase(),
              amountCents: money(refundRow, 'refund_amount') ?? totalCents,
              reason: refundRow.refund_reason,
              requestedAt: refundRow.refund_requested_at ?? new Date().toISOString(),
            },
          ],
        }
      : {}),
  };
}

/** Parses and checks the whole file. Throws a 400 listing problems by row. */
export function parseOrdersCsv(text: string): IntegrationOrderInput[] {
  const rows = readRows(text);
  const errors: ImportError[] = [];

  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    if (!row.order_number) {
      errors.push({ row: row.line, message: 'order_number is empty' });
      continue;
    }
    const key = row.order_number.toUpperCase();
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  if (groups.size > MAX_IMPORT_ORDERS) {
    throw new AppError(400, 'CSV_TOO_LARGE', `Use at most ${MAX_IMPORT_ORDERS} orders per file.`);
  }

  const orders: IntegrationOrderInput[] = [];
  for (const group of groups.values()) {
    const parsed = integrationOrderSchema.safeParse(buildOrder(group, errors));
    if (parsed.success) {
      orders.push(parsed.data);
    } else {
      for (const issue of parsed.error.issues) {
        const field = issue.path.join('.') || 'order';
        errors.push({ row: group[0]!.line, message: `${field}: ${issue.message}` });
      }
    }
  }

  if (errors.length > 0) {
    errors.sort((a, b) => a.row - b.row);
    throw new AppError(
      400,
      'CSV_INVALID',
      `The file has ${errors.length} problem(s). Nothing was imported.`,
      errors.slice(0, MAX_REPORTED_ERRORS),
    );
  }
  return orders;
}

export async function importOrdersCsv(text: string): Promise<OrderSyncResult[]> {
  return syncOrders(parseOrdersCsv(text));
}
