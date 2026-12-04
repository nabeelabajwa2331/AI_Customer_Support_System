import { readFile } from 'node:fs/promises';

import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../src/app.js';
import { parseCsv } from '../src/lib/csv.js';
import { prisma } from '../src/lib/prisma.js';
import { resetDatabase } from './helpers/db.js';

const app = createApp();
const PASSWORD = 'CorrectHorse123';

async function account(name: string, role: 'ADMIN' | 'CUSTOMER') {
  const email = `${name.toLowerCase()}@example.com`;
  await request(app)
    .post('/api/auth/register')
    .send({ name, email, password: PASSWORD, acceptTerms: true, ageConfirmed: true });
  await prisma.user.update({ where: { email }, data: { role } });
  const login = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
  return login.body.accessToken as string;
}

let adminToken: string;

function upload(csv: string, token = adminToken, filename = 'orders.csv') {
  return request(app)
    .post('/api/admin/orders/import')
    .set('Authorization', `Bearer ${token}`)
    .attach('file', Buffer.from(csv, 'utf8'), filename);
}

const HEADER = 'order_number,customer_email,status,placed_at,total,item_name,quantity,unit_price';

beforeEach(async () => {
  await resetDatabase();
  adminToken = await account('Admin', 'ADMIN');
});

afterAll(async () => {
  await resetDatabase();
  await prisma.$disconnect();
});

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, CRLF, a BOM and semicolons', () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n\r\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
    ]);
    expect(parseCsv('a;b\n1;2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });
});

describe('POST /api/admin/orders/import', () => {
  it('imports the sample file: rows with the same number become one order', async () => {
    const csv = await readFile(new URL('../../docs/sample-orders.csv', import.meta.url), 'utf8');

    const res = await upload(csv);

    expect(res.status).toBe(200);
    expect(res.body.results).toHaveLength(3);
    expect(res.body.results.every((r: { status: string }) => r.status === 'created')).toBe(true);
    const lamp = await prisma.order.findUniqueOrThrow({ where: { orderNumber: 'ORD-20001' } });
    expect(lamp).toMatchObject({ totalCents: 650_000, currency: 'PKR', status: 'SHIPPED' });
    expect(lamp.items).toEqual([
      { name: 'Desk Lamp', quantity: 1, unitPriceCents: 450_000 },
      { name: 'USB Cable', quantity: 2, unitPriceCents: 100_000 },
    ]);
    const mouse = await prisma.order.findUniqueOrThrow({
      where: { orderNumber: 'ORD-20002' },
      include: { refunds: true },
    });
    expect(mouse.refunds).toEqual([
      expect.objectContaining({
        status: 'REQUESTED',
        amountCents: 320_000,
        reason: 'Stopped working after two days',
      }),
    ]);
  });

  it('accepts headers with spaces and any case, and lower-case statuses', async () => {
    const res = await upload(
      'Order Number,Customer Email,Status,Placed At,Total\nORD-1001,a@example.com,shipped,2026-12-01,10\n',
    );
    expect(res.status).toBe(200);
    expect((await prisma.order.findFirstOrThrow()).status).toBe('SHIPPED');
  });

  it('imports nothing when any row is wrong, and names the rows', async () => {
    const res = await upload(
      `${HEADER}\nORD-1001,a@example.com,SHIPPED,2026-12-01,10.00,Lamp,1,10.00\nORD-1002,not-an-email,LOST,2026-12-01,ten,Lamp,1,10\n`,
    );

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CSV_INVALID');
    expect(res.body.details.map((d: { row: number }) => d.row)).toEqual([3, 3, 3]);
    expect(JSON.stringify(res.body.details)).toMatch(/total must be an amount/);
    expect(await prisma.order.count()).toBe(0);
  });

  it('reports missing columns and empty files', async () => {
    const missing = await upload('order_number,status\nORD-1,SHIPPED\n');
    expect(missing.status).toBe(400);
    expect(missing.body.message).toMatch(/customer_email, placed_at, total/);

    expect((await upload(`${HEADER}\n`)).body.code).toBe('CSV_EMPTY');
  });

  it('accepts only .csv files, from administrators', async () => {
    expect((await upload(`${HEADER}\n`, adminToken, 'orders.xlsx')).status).toBe(400);
    const customer = await account('Cara', 'CUSTOMER');
    expect((await upload(`${HEADER}\n`, customer)).status).toBe(403);
  });
});
