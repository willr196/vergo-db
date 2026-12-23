/**
 * Quote versions on an Ops booking (ops/quotes.ts) against a real database,
 * through the real Ops routes: an issued version never changes when the
 * booking does, approval is recorded against one exact version, a replaced,
 * withdrawn or expired version can't be accepted, a double click records one
 * approval, and the client's copy carries no pay, cost or notes.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { prisma, resetDatabase, disconnect, csrfHeaders, inject, ensureAdminAccount } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ADMIN_TEST_SESSION_ID } = require('../testing/csrf');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { londonDateKey, addDays } = require('../ops/time');

function createApp() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const opsApi = require('../routes/ops').default;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const opsPrint = require('../routes/ops/print').default;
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
  app.use('/ops/print', opsPrint);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ ok: false, error: String(err?.message ?? err) }));
  return app;
}

const app = createApp();
const admin = (method: string, url: string, body?: unknown) =>
  inject(app, { method, url: `/api/v1/ops${url}`, headers: { ...csrfHeaders(), 'x-test-as': 'admin' }, body });
const ok = (res: { statusCode: number; body: any }, status = 200) => {
  assert.equal(res.statusCode, status, JSON.stringify(res.body).slice(0, 800));
  return res.body.data;
};
const today: string = londonDateKey(new Date());
const inDays = (n: number): string => addDays(today, n);

test.beforeEach(async () => {
  await ensureAdminAccount();
  await resetDatabase();
});

test.after(async () => {
  await disconnect();
});

/** The brief's section 10 job: three waiters 20:00 to 01:00 at £21, paid £16. */
async function nightJob() {
  const c = ok(await admin('POST', '/clients', { companyName: 'Acme Events Ltd', contactName: 'Jo Bloggs', email: `quote${Date.now()}@example.com`, clientType: 'BUSINESS_HIRER' }), 201);
  const b = ok(await admin('POST', '/bookings', {
    clientId: c.id, status: 'DRAFT', eventType: 'Winter dinner', venue: 'The Hall', address: '1 Hall St, London',
    eventDate: inDays(20), startTime: '20:00', expectedFinish: '01:00',
    requirement: { role: 'Waiting staff', quantity: 3, clientChargeRate: 21, workerPayRate: 16, minimumHours: 4, afterMidnightMultiplier: 1.25 },
  }), 201);
  ok(await admin('POST', `/bookings/${b.id}/costs`, { kind: 'COST', category: 'supplier', description: 'Secret van hire', amount: 30 }), 201);
  return { bookingId: b.id as string, requirementId: b.requirements[0].id as string };
}

const issue = (bookingId: string, body: Record<string, unknown> = {}) =>
  admin('POST', `/bookings/${bookingId}/quotes`, { issuedTo: 'Jo Bloggs, jo@example.com', expiresOn: inDays(14), ...body });
const accept = (quoteId: string) =>
  admin('POST', `/quotes/${quoteId}/accept`, { acceptedByName: 'Jo Bloggs', method: 'Email', evidence: 'Email from Jo, 23 Dec 14:05', confirmed: true });

test('an issued version is frozen: a later rate edit makes v2, v1 is untouched and can no longer be accepted', async () => {
  const j = await nightJob();
  const first = ok(await issue(j.bookingId), 201);
  const v1 = first.versions[0];
  assert.equal(v1.version, 1);
  assert.equal(v1.totalPence, 33075);
  assert.equal(v1.depositPence, 8269);
  assert.equal(v1.clientView.quoteRef.endsWith('-Q1'), true);
  assert.equal((await prisma.opsBooking.findUniqueOrThrow({ where: { id: j.bookingId } })).status, 'QUOTED', 'a draft booking becomes Quoted');

  // Issuing again with nothing changed is refused (and so is a double click).
  assert.equal((await issue(j.bookingId)).statusCode, 409);

  // The rate goes up; v1 keeps what the client was shown.
  ok(await admin('PATCH', `/requirements/${j.requirementId}`, { clientChargeRate: 22 }));
  const now = ok(await admin('GET', `/bookings/${j.bookingId}/quotes`));
  assert.equal(now.versions[0].totalPence, 33075);
  assert.equal(now.versions[0].clientView.lines[0].ratePence, 2100);
  assert.equal(now.draft.totalPence, 3 * (4 * 2200 + 2750));
  assert.ok(now.changes.includes('Waiting staff rate: £21.00 → £22.00 an hour.'), now.changes.join(' | '));

  // v2 needs a reason; it replaces the unanswered v1.
  assert.equal((await issue(j.bookingId)).statusCode, 400);
  const second = ok(await issue(j.bookingId, { changeReason: 'Rate agreed on the phone' }), 201);
  const [v2, old] = second.versions;
  assert.equal(v2.version, 2);
  assert.equal(old.status, 'SUPERSEDED');
  assert.equal(old.totalPence, 33075);

  const stale = await accept(old.id);
  assert.equal(stale.statusCode, 409);
  assert.match(stale.body.error, /replaced/);

  // v2 accepted once, however many clicks.
  const [a, b] = await Promise.all([accept(v2.id), accept(v2.id)]);
  assert.deepEqual([a.statusCode, b.statusCode], [200, 200]);
  const rows = await prisma.opsQuote.findMany({ where: { opsBookingId: j.bookingId }, orderBy: { version: 'asc' } });
  assert.deepEqual(rows.map((r) => r.status), ['SUPERSEDED', 'ACCEPTED']);
  assert.equal(rows[1].acceptedByName, 'Jo Bloggs');
  assert.equal(rows[1].acceptedRecordedBy, 'will');
  assert.equal(await prisma.auditLog.count({ where: { entityId: j.bookingId, action: 'QUOTE_ACCEPTED' } }), 1);
  // Recording approval doesn't confirm the booking: availability is a separate check.
  assert.equal((await prisma.opsBooking.findUniqueOrThrow({ where: { id: j.bookingId } })).status, 'QUOTED');
});

test('an accepted version stays in force until a newer one is accepted', async () => {
  const j = await nightJob();
  const v1 = ok(await issue(j.bookingId), 201).versions[0];
  ok(await accept(v1.id));
  ok(await admin('PATCH', `/bookings/${j.bookingId}`, { expectedFinish: '02:00' }));
  const out = ok(await issue(j.bookingId, { changeReason: 'Finish moved to 02:00' }), 201);
  assert.deepEqual(out.versions.map((v: any) => v.status), ['ISSUED', 'ACCEPTED']);
  ok(await accept(out.versions[0].id));
  const rows = await prisma.opsQuote.findMany({ where: { opsBookingId: j.bookingId }, orderBy: { version: 'asc' } });
  assert.deepEqual(rows.map((r) => r.status), ['SUPERSEDED', 'ACCEPTED']);
  assert.match(rows[0].closedReason ?? '', /Replaced by v2/);
});

test('a withdrawn or expired version cannot be accepted', async () => {
  const j = await nightJob();
  const v1 = ok(await issue(j.bookingId), 201).versions[0];
  ok(await admin('POST', `/quotes/${v1.id}/withdraw`, { reason: 'Client went elsewhere' }));
  assert.equal((await accept(v1.id)).statusCode, 409);

  ok(await admin('PATCH', `/requirements/${j.requirementId}`, { quantity: 2 }));
  const v2 = ok(await issue(j.bookingId, { changeReason: 'Two waiters' }), 201).versions[0];
  await prisma.opsQuote.update({ where: { id: v2.id }, data: { expiresOn: new Date(`${inDays(-1)}T00:00:00.000Z`) } });
  const late = await accept(v2.id);
  assert.equal(late.statusCode, 409);
  assert.match(late.body.error, /expired/);
  assert.equal((await issue(j.bookingId, { expiresOn: inDays(-1), changeReason: 'x' })).statusCode, 400, 'an expiry in the past is refused');
});

test("the client's copy shows the total, deposit and balance, and nothing about pay, cost or notes", async () => {
  const j = await nightJob();
  await prisma.opsBooking.update({ where: { id: j.bookingId }, data: { notes: 'Internal: client is slow to pay' } });
  const v1 = ok(await issue(j.bookingId), 201).versions[0];
  const client = ok(await admin('GET', `/quotes/${v1.id}/client`));
  const json = JSON.stringify(client);
  assert.ok(!/costing|wage|contribution|margin|Secret van|slow to pay|workerPayRate|1600/.test(json), json);

  const html = await inject(app, { method: 'GET', url: `/ops/print/quote/${v1.id}` });
  assert.equal(html.statusCode, 200);
  const page = String(html.raw ?? html.body).replace(/<style>[\s\S]*?<\/style>/, '');
  assert.match(page, /£330\.75/);
  assert.match(page, /25% deposit/);
  assert.match(page, /£82\.69/);
  assert.match(page, /£248\.06/);
  assert.match(page, /Your deposit goes towards the total/);
  assert.ok(!/£16|Secret van|slow to pay|contribution|margin/i.test(page), 'no pay, cost or notes on the client copy');

  // The private costing is on the admin view, with night pay counted once.
  const admin1 = ok(await admin('GET', `/bookings/${j.bookingId}/quotes`));
  assert.equal(admin1.versions[0].costing.nightPayPence, 1200);
  assert.equal(admin1.versions[0].costing.otherCostsPence, 3000);
});

test('a quote with no answer shows on Today as it nears expiry, and leaves once answered', async () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { loadToday } = require('../ops/today');
  const j = await nightJob();
  const v1 = ok(await issue(j.bookingId, { expiresOn: inDays(1) }), 201).versions[0];
  let t = await loadToday(new Date());
  const item = t.items.find((i: any) => i.key === `enquiries:quote:${j.bookingId}`);
  assert.ok(item, 'on Today');
  assert.match(item.title, /-Q1 for Acme Events Ltd: no answer/);
  assert.equal(item.href, `/ops#/booking/${j.bookingId}`);
  ok(await accept(v1.id));
  t = await loadToday(new Date());
  assert.ok(!t.items.some((i: any) => i.key === `enquiries:quote:${j.bookingId}`), 'gone once accepted');
});
