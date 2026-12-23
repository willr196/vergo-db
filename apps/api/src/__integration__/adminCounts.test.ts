/**
 * The counts the admin pages open with, against a real database: the two in the
 * sidebar on every page, and the totals over Client sign-ups.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { prisma, resetDatabase, truncate, disconnect, inject, createClient } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ADMIN_TEST_SESSION_ID } = require('../testing/csrf');

function createApp(isAdmin: boolean) {
  const app = express();
  app.use((req: any, _res: any, next: any) => {
    req.session = { id: ADMIN_TEST_SESSION_ID, isAdmin, username: isAdmin ? 'will' : undefined, loginTime: Date.now(), lastActivity: Date.now(), destroy: (cb: () => void) => cb() };
    next();
  });
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  app.use('/api/v1/admin/stats', require('../routes/adminStats').default);
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  app.use('/api/v1/admin/clients', require('../routes/adminClients').default);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ ok: false, error: String(err?.message ?? err) }));
  return app;
}

const admin = createApp(true);
const get = async (url: string) => {
  const res = await inject(admin, { method: 'GET', url });
  assert.equal(res.statusCode, 200, res.raw);
  return res.body.data;
};

test.beforeEach(async () => {
  await resetDatabase();
  await truncate('TRUNCATE TABLE "AdminTodo", "Contact" RESTART IDENTITY CASCADE');
});

test.after(async () => {
  await disconnect();
});

test('the sidebar counts open to-dos and enquiries left a day without a reply', async () => {
  assert.deepEqual(await get('/api/v1/admin/stats/sidebar'), { openTodos: 0, waiting: 0 });

  await prisma.adminTodo.createMany({ data: [{ title: 'Open' }, { title: 'Also open' }, { title: 'Done', done: true }] });
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000);
  const enquiry = { name: 'A Client', email: 'a@example.com', type: 'GENERAL' as const, message: 'Hello' };
  await prisma.contact.createMany({
    data: [
      { ...enquiry, createdAt: hoursAgo(30) }, // waiting
      { ...enquiry, createdAt: hoursAgo(2) }, // too soon
      { ...enquiry, createdAt: hoursAgo(30), status: 'CONTACTED' }, // answered
      { ...enquiry, createdAt: hoursAgo(30), adminNotes: 'Added to the board as VJ-0001' }, // on the board
      { ...enquiry, createdAt: hoursAgo(24 * 40) }, // too old to chase
    ],
  });
  assert.deepEqual(await get('/api/v1/admin/stats/sidebar'), { openTodos: 2, waiting: 1 });
});

test('client totals add up, whatever statuses are missing', async () => {
  await createClient({ status: 'PENDING' });
  await createClient({ status: 'PENDING', createdAt: new Date(Date.now() - 30 * 86400_000) });
  await createClient({ status: 'APPROVED' });
  await createClient({ status: 'SUSPENDED' });
  assert.deepEqual(await get('/api/v1/admin/clients/stats'), {
    pending: 2, approved: 1, rejected: 0, suspended: 1, total: 4, recentRegistrations: 3,
  });
});

test('Ops > Clients: one list with the client type, terms position and Ops bookings, filtered by type', async () => {
  await createClient({ status: 'PENDING', clientType: 'PRIVATE_CONSUMER', companyName: 'Bloom Weddings' } as any);
  await createClient({ status: 'APPROVED', clientType: 'VENUE', companyName: 'Oak Venue' } as any);
  const all = await get('/api/v1/admin/clients');
  assert.equal(all.clients.length, 2);
  const oak = all.clients.find((c: any) => c.companyName === 'Oak Venue');
  assert.equal(oak.clientType, 'VENUE');
  assert.equal(oak._count.opsBookings, 0);
  assert.ok('terms' in oak, 'every row says where it stands on the Terms');
  const venues = await get('/api/v1/admin/clients?type=VENUE');
  assert.deepEqual(venues.clients.map((c: any) => c.companyName), ['Oak Venue']);
  assert.equal((await inject(admin, { method: 'GET', url: '/api/v1/admin/clients?type=NONSENSE' })).statusCode, 400);
});

test('neither answers without an admin session', async () => {
  const visitor = createApp(false);
  for (const url of ['/api/v1/admin/stats/sidebar', '/api/v1/admin/stats', '/api/v1/admin/clients/stats']) {
    assert.equal((await inject(visitor, { method: 'GET', url })).statusCode, 401, url);
  }
});
