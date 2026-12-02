/**
 * Worker numbers and removing from Ops, against a real database: every worker
 * gets a permanent VW- number in the order they joined, never reused; a worker
 * with shifts to come can't be removed; a removed worker leaves the Ops and
 * Staff lists but keeps their records, and adding them back keeps the number.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { prisma, resetDatabase, disconnect, csrfHeaders, inject, createWorker, createClient, createBooking } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ADMIN_TEST_SESSION_ID } = require('../testing/csrf');

function createApp() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const opsApi = require('../routes/ops').default;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const cookieParser = require('cookie-parser');
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use((req: any, _res: any, next: any) => {
    req.session = req.headers['x-test-as'] === 'admin' ? { id: ADMIN_TEST_SESSION_ID, username: 'will', isAdmin: true } : undefined;
    next();
  });
  app.use('/api/v1/ops', opsApi);
  return app;
}

const app = createApp();
const admin = (method: string, url: string, body?: unknown) =>
  inject(app, { method, url: `/api/v1/ops${url}`, headers: { ...csrfHeaders(), 'x-test-as': 'admin' }, body });
const ok = (res: { statusCode: number; body: any }, status = 200) => {
  assert.equal(res.statusCode, status, JSON.stringify(res.body).slice(0, 800));
  return res.body.data;
};

test.beforeEach(async () => {
  await resetDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "AuditLog", "WorkerProfile", "Applicant" RESTART IDENTITY CASCADE');
});

test.after(async () => {
  await disconnect();
});

const add = (firstName: string) =>
  admin('POST', '/workers', { firstName, lastName: 'Test', email: `${firstName.toLowerCase()}@example.com` });

test('every worker gets a permanent number, findable by search, one on the roster by tier alone too', async () => {
  const ann = ok(await add('Ann'), 201);
  const bea = ok(await add('Bea'), 201);
  assert.equal(ann.workerRef, 'VW-0001');
  assert.equal(bea.workerRef, 'VW-0002');

  // On the roster by staff tier with no profile: given a number when Ops loads.
  const tierOnly = await createWorker({ firstName: 'Cal' });
  const list = ok(await admin('GET', '/workers'));
  assert.equal(list.find((w: any) => w.id === tierOnly.id)?.workerRef, 'VW-0003');

  // Edits, overrides and blocks don't use up numbers (no gaps from upserts).
  ok(await admin('PATCH', `/workers/${bea.id}`, { internalNotes: 'Great on bars' }));
  ok(await admin('POST', `/workers/${bea.id}/rtw-block`, { blocked: true, reason: 'Checking a document' }));
  ok(await admin('POST', `/workers/${bea.id}/ready-override`, { active: true, reason: 'Cleared by phone today' }));
  assert.equal(ok(await add('Dee'), 201).workerRef, 'VW-0004');

  const found = ok(await admin('GET', '/workers?search=vw-0002'));
  assert.deepEqual(found.map((w: any) => w.id), [bea.id]);
  const staff = ok(await admin('GET', '/staff-pay?search=VW-0002&show=all')).staff;
  assert.deepEqual(staff.map((s: any) => s.workerRef), ['VW-0002']);
});

test('remove is refused with shifts to come, then takes them off every list and back on with the same number', async () => {
  const ann = ok(await add('Ann'), 201);
  ok(await add('Bea'), 201);
  const client = await createClient();
  const shift = await createBooking({ clientId: client.id, staffId: ann.id, status: 'CONFIRMED', eventDate: new Date(Date.now() + 7 * 86_400_000) });

  const refused = await admin('POST', `/workers/${ann.id}/remove`);
  assert.equal(refused.statusCode, 409);
  assert.match(refused.body.error, /1 shift still to come/);

  await prisma.booking.update({ where: { id: shift.id }, data: { status: 'CANCELLED' } });
  assert.equal(ok(await admin('POST', `/workers/${ann.id}/remove`)).workerRef, 'VW-0001');

  assert.ok(!ok(await admin('GET', '/workers')).some((w: any) => w.id === ann.id), 'off the Ops list');
  assert.ok(!ok(await admin('GET', '/staff-pay?show=all')).staff.some((s: any) => s.id === ann.id), 'off People > Staff');
  assert.equal((await admin('GET', `/workers/${ann.id}`)).statusCode, 404);
  assert.equal(await prisma.booking.count({ where: { staffId: ann.id } }), 1, 'their shifts are kept');

  // A new worker never takes the removed number.
  assert.equal(ok(await add('Cal'), 201).workerRef, 'VW-0003');

  const candidates = ok(await admin('GET', '/workers/candidates?search=ann'));
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].workerRef, 'VW-0001');
  assert.ok(candidates[0].removedAt, 'Add worker shows they were removed');

  const back = ok(await admin('POST', '/workers', { userId: ann.id }), 201);
  assert.equal(back.workerRef, 'VW-0001', 'same number when added back');
  assert.ok(ok(await admin('GET', '/workers')).some((w: any) => w.id === ann.id));

  const actions = (await prisma.auditLog.findMany({ where: { entityId: ann.id }, orderBy: { at: 'asc' } })).map((a) => a.action);
  assert.deepEqual(actions.filter((a) => a.startsWith('WORKER_') && a !== 'WORKER_UPDATED'), ['WORKER_ADDED', 'WORKER_REMOVED', 'WORKER_RESTORED']);
});
