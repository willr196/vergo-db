/**
 * Editing a worker's details from the admin (PATCH /api/v1/ops/workers/:id),
 * against a real database: name and login email change on the account and the
 * linked applicant record together, an email someone else uses is refused, a
 * login link sent to the old address stops working, and the audit log records
 * that the email changed without keeping the address.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { prisma, resetDatabase, disconnect, csrfHeaders, inject } from './helpers';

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

test('name and email change on the account and the applicant record, and the profile shows them', async () => {
  const w = ok(await admin('POST', '/workers', { firstName: 'Jon', lastName: 'Smyth', email: 'jon@example.com', phone: '07700900000' }), 201);
  // A date of birth makes the linked applicant record.
  ok(await admin('PATCH', `/workers/${w.id}`, { dateOfBirth: '1995-06-01' }));
  await prisma.user.update({ where: { id: w.id }, data: { loginLinkHash: 'abc', loginLinkExp: new Date(Date.now() + 86_400_000) } });

  const out = ok(await admin('PATCH', `/workers/${w.id}`, { firstName: 'John', lastName: 'Smith', email: '  John.Smith@Example.com ', phone: '07700900111', defaultPayRate: 14.5 }));
  assert.equal(out.name, 'John Smith');
  assert.equal(out.email, 'john.smith@example.com');
  assert.equal(out.phone, '07700900111');
  assert.equal(out.defaultPayRate, 14.5);

  const user = await prisma.user.findUniqueOrThrow({ where: { id: w.id }, include: { applicant: true } });
  assert.equal(user.applicant?.firstName, 'John');
  assert.equal(user.applicant?.lastName, 'Smith');
  assert.equal(user.applicant?.email, 'john.smith@example.com');
  assert.equal(user.loginLinkHash, null, 'a login link sent to the old address stops working');

  const profile = ok(await admin('GET', `/staff-pay/${w.id}`));
  assert.equal(profile.name, 'John Smith');
  assert.equal(profile.email, 'john.smith@example.com');

  const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: w.id, action: 'WORKER_UPDATED' }, orderBy: { at: 'desc' } });
  assert.deepEqual((audit.newValue as any).firstName, 'John');
  assert.equal((audit.newValue as any).email, '(recorded)', 'the address itself stays out of the audit log');
  assert.equal((audit.oldValue as any).email, '(recorded)');
});

test('an email address another account uses is refused, and nothing changes', async () => {
  const a = ok(await admin('POST', '/workers', { firstName: 'Ann', lastName: 'Lee', email: 'ann@example.com', phone: '07700900000' }), 201);
  ok(await admin('POST', '/workers', { firstName: 'Bea', lastName: 'Lee', email: 'bea@example.com', phone: '07700900000' }), 201);
  await prisma.applicant.create({ data: { firstName: 'Cat', lastName: 'Applicant', email: 'cat@example.com' } });

  for (const email of ['bea@example.com', 'BEA@example.com', 'cat@example.com']) {
    const res = await admin('PATCH', `/workers/${a.id}`, { email, firstName: 'Annie' });
    assert.equal(res.statusCode, 409, email);
    assert.match(res.body.error, /already uses that email/);
  }
  assert.equal((await admin('PATCH', `/workers/${a.id}`, { email: 'not-an-email' })).statusCode, 400);
  assert.equal((await admin('PATCH', `/workers/${a.id}`, { firstName: '  ' })).statusCode, 400);

  const user = await prisma.user.findUniqueOrThrow({ where: { id: a.id } });
  assert.equal(user.email, 'ann@example.com');
  assert.equal(user.firstName, 'Ann');

  // Saving their own address back (in another case) is not a clash.
  ok(await admin('PATCH', `/workers/${a.id}`, { email: 'ANN@example.com' }));
});
