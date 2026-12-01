import type { Role } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { resetDatabase } from './helpers/db.js';

const app = createApp();
const PASSWORD = 'CorrectHorse123';

async function account(name: string, role: Role = 'CUSTOMER') {
  const email = `${name.toLowerCase().replace(/\s+/g, '.')}@example.com`;
  await request(app).post('/api/auth/register').send({ name, email, password: PASSWORD, acceptTerms: true, ageConfirmed: true });
  await prisma.user.update({ where: { email }, data: { role } });
  const login = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
  return login.body.accessToken as string;
}

const as = (token: string) => ({ Authorization: `Bearer ${token}` });

let customer: string;
let agent: string;

beforeEach(async () => {
  await resetDatabase();
  customer = await account('Carol');
  agent = await account('Agent Ann', 'SUPPORT_AGENT');
});

afterAll(async () => {
  await resetDatabase();
  await prisma.$disconnect();
});

async function createIncident(body: Record<string, unknown> = {}) {
  const res = await request(app)
    .post('/api/status/incidents')
    .set(as(agent))
    .send({ title: 'Login failures', message: 'Some customers cannot sign in.', ...body });
  expect(res.status).toBe(201);
  return res.body.incident as { id: string; status: string; resolvedAt: string | null };
}

describe('service status API', () => {
  it('requires sign-in', async () => {
    expect((await request(app).get('/api/status')).status).toBe(401);
  });

  it('lets staff record an incident and everyone read active ones', async () => {
    const created = await createIncident({ component: 'Login', impact: 'MAJOR_OUTAGE' });
    expect(created.status).toBe('INVESTIGATING');

    const res = await request(app).get('/api/status').set(as(customer));
    expect(res.status).toBe(200);
    expect(res.body.incidents).toEqual([
      expect.objectContaining({
        title: 'Login failures',
        component: 'Login',
        impact: 'MAJOR_OUTAGE',
        status: 'INVESTIGATING',
      }),
    ]);
    // Customers do not see which staff member recorded it.
    expect(res.body.incidents[0]).not.toHaveProperty('createdBy');
  });

  it('forbids customers from recording or changing incidents', async () => {
    const created = await createIncident();

    const post = await request(app)
      .post('/api/status/incidents')
      .set(as(customer))
      .send({ title: 'Fake', message: 'Fake outage' });
    const patch = await request(app)
      .patch(`/api/status/incidents/${created.id}`)
      .set(as(customer))
      .send({ status: 'RESOLVED' });

    expect(post.status).toBe(403);
    expect(patch.status).toBe(403);
  });

  it('hides resolved incidents from customers and stamps the resolution time', async () => {
    const created = await createIncident();

    const resolved = await request(app)
      .patch(`/api/status/incidents/${created.id}`)
      .set(as(agent))
      .send({ status: 'RESOLVED' });
    expect(resolved.status).toBe(200);
    expect(resolved.body.incident.resolvedAt).not.toBeNull();

    const forCustomer = await request(app).get('/api/status').set(as(customer));
    expect(forCustomer.body.incidents).toEqual([]);

    // Customers cannot widen the listing.
    const widened = await request(app).get('/api/status?include=resolved').set(as(customer));
    expect(widened.body.incidents).toEqual([]);

    const forStaff = await request(app).get('/api/status?include=resolved').set(as(agent));
    expect(forStaff.body.incidents).toHaveLength(1);

    const reopened = await request(app)
      .patch(`/api/status/incidents/${created.id}`)
      .set(as(agent))
      .send({ status: 'MONITORING' });
    expect(reopened.body.incident.resolvedAt).toBeNull();
  });

  it('validates input', async () => {
    const empty = await request(app).post('/api/status/incidents').set(as(agent)).send({});
    expect(empty.status).toBe(400);

    const createdResolved = await request(app)
      .post('/api/status/incidents')
      .set(as(agent))
      .send({ title: 'Already over', message: 'Nothing to see', status: 'RESOLVED' });
    expect(createdResolved.status).toBe(400);

    const nothing = await request(app)
      .patch('/api/status/incidents/00000000-0000-4000-8000-000000000000')
      .set(as(agent))
      .send({});
    expect(nothing.status).toBe(400);

    const missing = await request(app)
      .patch('/api/status/incidents/00000000-0000-4000-8000-000000000000')
      .set(as(agent))
      .send({ status: 'RESOLVED' });
    expect(missing.status).toBe(404);
  });
});
