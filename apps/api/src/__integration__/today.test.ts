/**
 * Admin > Today (ops/today.ts) against a real database: what it lists and
 * in what order, from bookings, shifts and enquiries made through the real
 * Ops routes.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { prisma, resetDatabase, disconnect, csrfHeaders, inject, truncate, ensureAdminAccount } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ADMIN_TEST_SESSION_ID } = require('../testing/csrf');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { londonDateKey, addDays } = require('../ops/time');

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
const daysFromToday = (n: number): string => addDays(today, n);
let keyNo = 0;
const key = () => `test-key-${Date.now()}-${++keyNo}`;

test.beforeEach(async () => {
  await ensureAdminAccount();
  await resetDatabase();
  await truncate('TRUNCATE TABLE "DocumentLink", "ClientDocument", "WorkerDocument", "DocumentTemplate", "OpsSetting", "AuditLog", "HistoricPayment", "DirectHireTracking", "OpsBookingCost", "OpsBookingSeries", "OpsBooking", "OpsRequirement", "WorkerProfile", "Applicant", "RightToWorkCheck", "DocumentRequest", "Contact", "QuoteRequest", "AdminTodo", "Client" RESTART IDENTITY CASCADE');
});

test.after(async () => {
  await ensureAdminAccount();
  await disconnect();
});

// ── Fixtures, through the API ─────────────────────────────────────────────

let n = 0;
async function readyWorker(first: string, rate: number) {
  n += 1;
  const w = ok(await admin('POST', '/workers', { firstName: first, lastName: 'Test', email: `${first.toLowerCase()}${n}@example.com`, phone: '07700900000' }), 201);
  ok(await admin('POST', `/workers/${w.id}/rtw-checks`, {
    method: 'SHARE_CODE', performedOn: daysFromToday(-30), performedBy: 'Will', outcome: 'PASS', prescribedCheckConfirmed: true,
    validUntil: daysFromToday(200), followUpDue: daysFromToday(170), evidenceReference: 'Profile PDF',
  }), 201);
  ok(await admin('PATCH', `/workers/${w.id}`, { emergencyContactName: 'Sam', emergencyContactPhone: '07700900001', payrollStatus: 'ACTIVE', roles: ['Waiting staff'], defaultPayRate: rate }));
  ok(await admin('POST', `/workers/${w.id}/documents/pack`, {}), 201);
  const agreement = await prisma.workerDocument.findFirstOrThrow({ where: { userId: w.id, type: 'ZERO_HOURS_AGREEMENT', status: 'ISSUED' } });
  ok(await admin('POST', `/documents/${agreement.id}/accept`, { acceptedName: 'Typed Name', method: 'Signed copy emailed back' }));
  return w;
}

async function clientOnTerms() {
  n += 1;
  const c = ok(await admin('POST', '/clients', { companyName: 'Acme Events Ltd', contactName: 'Jo Bloggs', email: `client${n}@example.com`, clientType: 'BUSINESS_HIRER', industry: 'Corporate events' }), 201);
  ok(await admin('POST', '/commercial-terms/review', { confirm: true }));
  const issued = ok(await admin('POST', `/clients/${c.id}/terms/issue`, {}), 201);
  ok(await admin('POST', `/client-terms/${issued.document.id}/accept`, {
    legalBusinessName: 'Acme Events Ltd', acceptedByName: 'Jo Bloggs', typedName: 'Jo Bloggs', method: 'Signed PDF by email', authorityConfirmed: true,
  }));
  return c;
}

/** A day's job: waiting staff charged at 21.00/h, paid 13.00/h, four-hour minimum. */
async function job(clientId: string, date: string) {
  const b = ok(await admin('POST', '/bookings', {
    clientId, status: 'CONFIRMED', eventType: 'Gala dinner', venue: 'The Hall', address: '1 Hall St, London',
    eventDate: date, startTime: '12:00', expectedFinish: '18:00',
    requirement: { role: 'Waiting staff', quantity: 3, clientChargeRate: 21, workerPayRate: 13, minimumHours: 4 },
  }), 201);
  return { bookingId: b.id as string, requirementId: b.requirements[0].id as string };
}

async function workedShift(j: { bookingId: string; requirementId: string }, staffId: string, hours: number) {
  const out = ok(await admin('POST', '/shifts', { ...j, staffIds: [staffId], hours }), 201);
  const id = out.results[0].shiftId as string;
  ok(await admin('PATCH', `/shifts/${id}`, { status: 'WORKED' }));
  return id;
}


// eslint-disable-next-line @typescript-eslint/no-var-requires
const { loadToday } = require('../ops/today');

test('Today: cover for the next 48 hours, one item per booking with gaps, times to confirm, pay owed and a waiting enquiry, most urgent first', async () => {
  const ana = await readyWorker('Ana', 13);
  const ben = await readyWorker('Ben', 13);
  const client = await clientOnTerms();

  // Tomorrow, 3 places, Ana on it but not confirmed.
  const soon = await job(client.id, daysFromToday(1));
  const put = ok(await admin('POST', '/shifts', { ...soon, staffIds: [ana.id], hours: 6 }), 201);
  await prisma.booking.update({ where: { id: put.results[0].shiftId }, data: { status: 'PENDING' } });

  // Two days ago: Ben's shift happened, times not confirmed.
  const past = await job(client.id, daysFromToday(-2));
  const benShift = ok(await admin('POST', '/shifts', { ...past, staffIds: [ben.id], hours: 6 }), 201).results[0].shiftId;
  await prisma.booking.update({ where: { id: benShift }, data: { status: 'CONFIRMED' } });

  // Last week: Ana worked, not paid.
  const done = await job(client.id, daysFromToday(-7));
  await workedShift(done, ana.id, 5);

  // A client who signed up in the app and verified their email, waiting for approval.
  await prisma.client.create({ data: { companyName: 'Bloom Weddings', contactName: 'Sam Bloom', email: 'sam@bloom.example', passwordHash: 'x', status: 'PENDING', emailVerified: true } as any });

  // A website enquiry two days old with no reply.
  await prisma.contact.create({ data: { name: 'Priya Shah', email: 'priya@example.com', type: 'STAFF_REQUEST', message: 'Staff for a launch?', createdAt: new Date(Date.now() - 2 * 86400_000) } as any });

  const t = await loadToday();
  assert.ok(t.checks.every((c: any) => c.ok), JSON.stringify(t.checks));
  assert.deepEqual(t.cover, { bookings: 1, positions: 3, filled: 1, open: 2, unconfirmed: 1 });

  const open = t.items.find((i: any) => i.key === `open:${soon.bookingId}`);
  assert.ok(open, 'the short booking is listed');
  assert.match(open.reason, /2 places still open \(Waiting staff 2\)\. 1 person not yet confirmed\./);
  assert.equal(open.href, `/ops#/booking/${soon.bookingId}`);
  assert.equal(t.items.filter((i: any) => i.key.endsWith(soon.bookingId)).length, 1, 'one item per booking, not per gap');

  const times = t.items.find((i: any) => i.key === `times:${past.bookingId}`);
  assert.ok(times, 'times to confirm');
  assert.match(times.reason, /1 shift worked, times not confirmed/);
  assert.equal(times.href, `/admin-hours?from=${daysFromToday(-2)}&to=${today}`);

  const owed = t.items.find((i: any) => i.key === 'pay:owed');
  assert.ok(owed);
  assert.equal(owed.title, '1 person owed for 1 shift');
  const lastWeek = new Date(`${daysFromToday(-7)}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  assert.match(owed.reason, new RegExp(lastWeek));

  const waiting = t.items.find((i: any) => i.key === 'enquiries:waiting');
  assert.ok(waiting);
  assert.match(waiting.reason, /Priya Shah/);
  // Same urgency: the empty places before the unanswered enquiry.
  if (open.level === 'soon') assert.ok(t.items.indexOf(open) < t.items.indexOf(waiting), 'staffing before enquiries');

  const signUp = t.items.find((i: any) => i.key === 'enquiries:sign-ups');
  assert.ok(signUp, 'sign-ups to approve');
  assert.match(signUp.reason, /Bloom Weddings/);
  assert.equal(signUp.href, '/admin-clients?status=PENDING');

  // Urgent first: now before soon before later.
  const order = { now: 0, soon: 1, later: 2 } as Record<string, number>;
  const levels = t.items.map((i: any) => order[i.level]);
  assert.deepEqual(levels, [...levels].sort((a, b) => a - b));
  assert.ok(['now', 'soon'].includes(open.level));
  assert.equal(owed.level, 'later');
});

test('Today: a quiet day says so, with nothing invented', async () => {
  const t = await loadToday();
  assert.ok(t.checks.every((c: any) => c.ok));
  assert.deepEqual(t.cover, { bookings: 0, positions: 0, filled: 0, open: 0, unconfirmed: 0 });
  assert.equal(t.items.filter((i: any) => i.kind !== 'Admin').length, 0, JSON.stringify(t.items));
});
