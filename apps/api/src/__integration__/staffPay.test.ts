/**
 * Staff shifts and pay (routes/ops/pay.ts) against a real database, through
 * the real Ops routes: shifts added with the person's own rate, that rate
 * frozen on the shift, the three totals, marking paid (worked shifts only),
 * the weekly pay run, and the routes refusing anyone without an admin session.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { prisma, resetDatabase, disconnect, csrfHeaders, inject, workerToken, truncate, ensureAdminAccount } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ADMIN_TEST_SESSION_ID } = require('../testing/csrf');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { londonDateKey, addDays, weekStartKey } = require('../ops/time');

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

test.beforeEach(async () => {
  await ensureAdminAccount();
  await resetDatabase();
  await truncate('TRUNCATE TABLE "DocumentLink", "ClientDocument", "WorkerDocument", "DocumentTemplate", "OpsSetting", "AuditLog", "HistoricPayment", "DirectHireTracking", "OpsBookingCost", "OpsBookingSeries", "OpsBooking", "OpsRequirement", "WorkerProfile", "Applicant", "RightToWorkCheck", "DocumentRequest" RESTART IDENTITY CASCADE');
});

test.after(async () => {
  await disconnect();
});

// ── Fixtures, through the API ─────────────────────────────────────────────

let n = 0;
async function readyWorker(first: string, rate: number | null) {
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

/** A one-day job with one role line paying 13.00/h, four-hour minimum. */
async function job(clientId: string, date: string, quantity = 3) {
  const b = ok(await admin('POST', '/bookings', {
    clientId, status: 'CONFIRMED', eventType: 'Gala dinner', venue: 'The Hall', address: '1 Hall St, London',
    eventDate: date, startTime: '12:00', expectedFinish: '18:00',
    requirement: { role: 'Waiting staff', quantity, clientChargeRate: 20, workerPayRate: 13, minimumHours: 4 },
  }), 201);
  return { bookingId: b.id as string, requirementId: b.requirements[0].id as string };
}

async function addShift(j: { bookingId: string; requirementId: string }, staffId: string, extra: Record<string, unknown> = {}) {
  const out = ok(await admin('POST', '/shifts', { ...j, staffIds: [staffId], ...extra }), 201);
  assert.equal(out.created, 1, JSON.stringify(out.results));
  return out.results[0].shiftId as string;
}

const worked = async (shiftId: string) => ok(await admin('PATCH', `/shifts/${shiftId}`, { status: 'WORKED' }));
const profile = async (staffId: string) => ok(await admin('GET', `/staff-pay/${staffId}`));
const findShift = (p: any, id: string) => [...p.upcoming, ...p.history].find((s: any) => s.id === id);

// ── Tests ─────────────────────────────────────────────────────────────────

test('the pay rate is copied onto the shift when it is made, and a later rate change leaves it alone', async () => {
  const ana = await readyWorker('Ana', 14.5);
  const client = await clientOnTerms();
  const first = await addShift(await job(client.id, daysFromToday(-3)), ana.id, { hours: 6 });

  let p = await profile(ana.id);
  assert.equal(p.payRate, '14.50');
  assert.equal(findShift(p, first).payRate, '14.50', 'the person\'s rate, not the role\'s 13.00');

  ok(await admin('PATCH', `/workers/${ana.id}`, { defaultPayRate: 16 }));
  const second = await addShift(await job(client.id, daysFromToday(5)), ana.id);

  p = await profile(ana.id);
  assert.equal(p.payRate, '16.00');
  assert.equal(findShift(p, first).payRate, '14.50', 'an old shift keeps the rate it was made with');
  assert.equal(findShift(p, second).payRate, '16.00', 'a new shift takes the new rate');
  assert.equal(Number((await prisma.booking.findUniqueOrThrow({ where: { id: first } })).staffPayRate), 14.5);

  // Worked and approved after the change, it still pays the old rate: 6h x 14.50.
  const w = await worked(first);
  assert.equal(w.state, 'WORKED');
  assert.equal(w.pay, '87.00');
  assert.equal((await profile(ana.id)).totals.owedNow, '87.00');

  // An explicit rate on the form wins over the usual rate.
  const third = await addShift(await job(client.id, daysFromToday(6)), ana.id, { payRate: 18.25 });
  assert.equal(findShift(await profile(ana.id), third).payRate, '18.25');
});

test('totals: owed now, paid this month and paid to date; cancelled shifts count for nothing', async () => {
  const ben = await readyWorker('Ben', 14.5);
  const client = await clientOnTerms();
  const a = await addShift(await job(client.id, daysFromToday(-6)), ben.id, { hours: 6 }); // 87.00
  const b = await addShift(await job(client.id, daysFromToday(-5)), ben.id, { hours: 3 }); // 58.00 on the 4h minimum
  const c = await addShift(await job(client.id, daysFromToday(-4)), ben.id, { hours: 8 }); // 116.00
  const d = await addShift(await job(client.id, daysFromToday(-3)), ben.id, { hours: 5 }); // cancelled
  const upcoming = await addShift(await job(client.id, daysFromToday(4)), ben.id, { hours: 5 });
  for (const id of [a, b, c]) await worked(id);
  const cancelled = ok(await admin('PATCH', `/shifts/${d}`, { status: 'CANCELLED', reason: 'Client cut numbers' }));
  assert.equal(cancelled.state, 'CANCELLED');
  assert.equal(cancelled.pay, '0.00');

  let p = await profile(ben.id);
  assert.deepEqual(p.totals, { owedNow: '261.00', paidThisMonth: '0.00', paidToDate: '0.00' });
  assert.equal(findShift(p, b).paidHours, 4);
  assert.deepEqual(p.upcoming.map((s: any) => s.id), [upcoming]);

  // a paid today; c paid on a day last month.
  ok(await admin('POST', '/shifts/mark-paid', { ids: [a], reference: 'BACS 0423' }));
  const [y, m] = today.split('-').map(Number);
  const lastMonth = `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, '0')}-15`;
  ok(await admin('POST', '/shifts/mark-paid', { ids: [c], paidAt: lastMonth }));

  p = await profile(ben.id);
  assert.deepEqual(p.totals, { owedNow: '58.00', paidThisMonth: '87.00', paidToDate: '203.00' });
  assert.equal(findShift(p, a).payReference, 'BACS 0423');
  assert.equal(londonDateKey(new Date(findShift(p, c).paidAt)), lastMonth);

  // The list agrees with the profile.
  const list = ok(await admin('GET', '/staff-pay?search=ben'));
  assert.equal(list.staff.length, 1);
  assert.equal(list.staff[0].owedNow, '58.00');
  assert.equal(list.staff[0].payRate, '14.50');
  assert.equal(list.staff[0].nextShift, daysFromToday(4));
  assert.equal(ok(await admin('GET', '/staff-pay?search=nobody')).staff.length, 0);

  // The roster's filters work on the one Staff list (Ops > Workers links land here).
  assert.equal(ok(await admin('GET', '/staff-pay?search=ben&rtw=valid')).staff.length, 1);
  assert.equal(ok(await admin('GET', '/staff-pay?search=ben&rtw=expired')).staff.length, 0);
  assert.equal(ok(await admin('GET', '/staff-pay?search=ben&role=waiting%20staff')).staff.length, 1);
  assert.equal((await admin('GET', '/staff-pay?rtw=nonsense')).statusCode, 400);
});

test('mark paid only touches worked shifts, and a paid shift is locked', async () => {
  const cat = await readyWorker('Cat', 13.5);
  const client = await clientOnTerms();
  const w = await addShift(await job(client.id, daysFromToday(-5)), cat.id, { hours: 5 });
  const booked = await addShift(await job(client.id, daysFromToday(-4)), cat.id, { hours: 5 }); // timesheet not approved
  const cancelled = await addShift(await job(client.id, daysFromToday(-3)), cat.id, { hours: 5 });
  const paid = await addShift(await job(client.id, daysFromToday(-2)), cat.id, { hours: 5 });
  await worked(w);
  await worked(paid);
  ok(await admin('PATCH', `/shifts/${cancelled}`, { status: 'CANCELLED' }));
  ok(await admin('POST', '/shifts/mark-paid', { ids: [paid] }));
  const paidAtBefore = (await prisma.booking.findUniqueOrThrow({ where: { id: paid } })).staffPaidAt;

  const res = ok(await admin('POST', '/shifts/mark-paid', { ids: [w, booked, cancelled, paid, 'no-such-shift'], reference: 'Week 48' }));
  assert.equal(res.paid, 1);
  assert.equal(res.total, '67.50');
  assert.deepEqual(
    Object.fromEntries(res.skipped.map((s: any) => [s.id, s.reason])),
    { [booked]: 'Not worked yet', [cancelled]: 'Cancelled', [paid]: 'Already paid', 'no-such-shift': 'Not found' },
  );

  const rows = await prisma.booking.findMany({ where: { id: { in: [w, booked, cancelled, paid] } } });
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.ok(byId[w].staffPaidAt);
  assert.equal(byId[w].staffPayReference, 'Week 48');
  assert.equal(byId[booked].staffPaidAt, null);
  assert.equal(byId[booked].status, 'CONFIRMED');
  assert.equal(byId[cancelled].staffPaidAt, null);
  assert.deepEqual(byId[paid].staffPaidAt, paidAtBefore, 'an already-paid shift keeps its first payment date');
  assert.equal(byId[paid].staffPayReference, null);

  assert.equal((await admin('POST', '/shifts/mark-paid', { ids: [booked, cancelled] })).statusCode, 409);
  assert.equal((await admin('POST', '/shifts/mark-paid', { ids: [w], paidAt: daysFromToday(2) })).statusCode, 400, 'no future payment dates');
  assert.equal((await admin('PATCH', `/shifts/${w}`, { hours: 9 })).statusCode, 409, 'paid hours are locked');
  assert.equal((await admin('PATCH', `/shifts/${w}`, { status: 'CANCELLED' })).statusCode, 409);
  ok(await admin('PATCH', `/shifts/${w}`, { notes: 'Paid with the Friday run' }));

  const audit = await prisma.auditLog.findMany({ where: { action: 'STAFF_PAID', entityId: cat.id } });
  assert.equal(audit.length, 2);
});

test('several people onto one job at once; a blocked person does not stop the rest', async () => {
  const dan = await readyWorker('Dan', 14);
  const eve = await readyWorker('Eve', null); // no usual rate: takes the role's 13.00
  n += 1;
  const nobody = ok(await admin('POST', '/workers', { firstName: 'Fin', lastName: 'Test', email: `fin${n}@example.com`, phone: '07700900000' }), 201); // no right to work
  const client = await clientOnTerms();
  const j = await job(client.id, daysFromToday(3));

  const res = await admin('POST', '/shifts', { ...j, staffIds: [dan.id, eve.id, nobody.id, dan.id] });
  const out = ok(res, 201);
  assert.equal(out.created, 2);
  assert.equal(out.failed, 1);
  const fin = out.results.find((x: any) => x.staffId === nobody.id);
  assert.equal(fin.ok, false);
  assert.equal(fin.status, 409);
  assert.ok(fin.warnings.some((w: any) => w.blocking));

  const shifts = await prisma.booking.findMany({ where: { opsBookingId: j.bookingId }, orderBy: { staffPayRate: 'desc' } });
  assert.deepEqual(shifts.map((s) => [s.staffId, Number(s.staffPayRate), s.status]), [[dan.id, 14, 'CONFIRMED'], [eve.id, 13, 'CONFIRMED']]);

  // Everyone blocked: the request fails as a whole.
  assert.equal((await admin('POST', '/shifts', { ...j, staffIds: [nobody.id] })).statusCode, 409);
  // A future shift cannot be marked worked.
  assert.equal((await admin('PATCH', `/shifts/${shifts[0].id}`, { status: 'WORKED' })).statusCode, 409);
});

test('the pay run groups a week of worked, unpaid shifts by person', async () => {
  const gus = await readyWorker('Gus', 15);
  const hal = await readyWorker('Hal', 13);
  const client = await clientOnTerms();
  const monday = weekStartKey(daysFromToday(-7));
  const inWeek = [addDays(monday, 0), addDays(monday, 2), addDays(monday, 6)];
  const g1 = await addShift(await job(client.id, inWeek[0]), gus.id, { hours: 6 }); // 90.00
  const g2 = await addShift(await job(client.id, inWeek[1]), gus.id, { hours: 2 }); // 60.00 on the minimum
  const h1 = await addShift(await job(client.id, inWeek[2]), hal.id, { hours: 5 }); // 65.00
  const hWaiting = await addShift(await job(client.id, inWeek[1]), hal.id, { hours: 5 }); // timesheet not approved
  const hPaid = await addShift(await job(client.id, inWeek[0]), hal.id, { hours: 5 });
  const gEarlier = await addShift(await job(client.id, addDays(monday, -3)), gus.id, { hours: 4 }); // week before: 60.00
  const nextWeek = await addShift(await job(client.id, addDays(monday, 7)), gus.id, { hours: 4 });
  for (const id of [g1, g2, h1, hPaid, gEarlier]) await worked(id);
  if (addDays(monday, 7) <= today) await worked(nextWeek);
  ok(await admin('POST', '/shifts/mark-paid', { ids: [hPaid] }));
  void hWaiting;

  const run = ok(await admin('GET', `/pay-run?weekStart=${monday}`));
  assert.equal(run.weekEnd, addDays(monday, 6));
  assert.deepEqual(run.people.map((p: any) => [p.staff.name, p.shifts.map((s: any) => s.id), p.total]), [
    ['Gus Test', [g1, g2], '150.00'],
    ['Hal Test', [h1], '65.00'],
  ]);
  assert.equal(run.people[0].hours, 10, '6 + the 4-hour minimum');
  assert.equal(run.total, '215.00');
  assert.equal(run.shiftCount, 3);
  assert.deepEqual(run.awaitingTimesheet.map((w: any) => [w.name, w.count]), [['Hal Test', 1]]);
  assert.equal(run.earlierUnpaid.count, 1);
  assert.equal(run.earlierUnpaid.total, '60.00');
  assert.deepEqual(run.earlierUnpaid.weeks, [addDays(monday, -7)]);

  assert.equal((await admin('GET', `/pay-run?weekStart=${addDays(monday, 1)}`)).statusCode, 400, 'weeks start on a Monday');
  assert.equal((await admin('GET', '/pay-run?weekStart=26-11-2026')).statusCode, 400);

  // Paying the run from it empties it.
  ok(await admin('POST', '/shifts/mark-paid', { ids: run.people.flatMap((p: any) => p.shifts.map((s: any) => s.id)), reference: `Pay run ${monday}` }));
  const after = ok(await admin('GET', `/pay-run?weekStart=${monday}`));
  assert.equal(after.people.length, 0);
  assert.equal(after.total, '0.00');
});

test('every staff pay route refuses a request without an admin session, a worker\'s app token included', async () => {
  const worker = await readyWorker('Ivy', 13);
  const routes: Array<[string, string, unknown?]> = [
    ['GET', '/staff-pay'],
    ['GET', `/staff-pay/${worker.id}`],
    ['POST', '/shifts', { bookingId: 'x', requirementId: 'x', staffIds: [worker.id] }],
    ['PATCH', '/shifts/x', { notes: 'x' }],
    ['POST', '/shifts/mark-paid', { ids: ['x'] }],
    ['GET', `/pay-run?weekStart=${weekStartKey(today)}`],
  ];
  for (const [method, url, body] of routes) {
    const anon = await inject(app, { method, url: `/api/v1/ops${url}`, headers: csrfHeaders(), body });
    assert.equal(anon.statusCode, 401, `${method} ${url} without a session`);
    const bearer = await inject(app, { method, url: `/api/v1/ops${url}`, headers: { ...csrfHeaders(), authorization: `Bearer ${workerToken(worker.id)}` }, body });
    assert.equal(bearer.statusCode, 401, `${method} ${url} with a worker's app token`);
  }
  // Signed in, a write without the CSRF token is refused too.
  const noCsrf = await inject(app, { method: 'POST', url: '/api/v1/ops/shifts/mark-paid', headers: { 'x-test-as': 'admin' }, body: { ids: ['x'] } });
  assert.equal(noCsrf.statusCode, 403);
});

test('starting afresh: shifts before the pay tracking start are left out of pay, and kept', async () => {
  const jo = await readyWorker('Jo', 14);
  const client = await clientOnTerms();
  // Entered with the wrong wage, before the restart.
  const wrong = await addShift(await job(client.id, daysFromToday(-10)), jo.id, { hours: 5, payRate: 19.5 });
  const right = await addShift(await job(client.id, daysFromToday(-2)), jo.id, { hours: 5 });
  await worked(wrong);
  await worked(right);
  assert.equal((await profile(jo.id)).totals.owedNow, '167.50', '97.50 wrong + 70.00 right');

  const start = daysFromToday(-5);
  ok(await admin('PUT', '/settings/payTrackingStartsOn', { value: start }));

  const p = await profile(jo.id);
  assert.equal(p.trackingStartsOn, start);
  assert.deepEqual(p.totals, { owedNow: '70.00', paidThisMonth: '0.00', paidToDate: '0.00' });
  assert.deepEqual([...p.upcoming, ...p.history].map((s: any) => s.id), [right]);
  assert.ok(p.jobs.every((j: any) => j.date >= start), 'no adding shifts before the start either');

  const list = ok(await admin('GET', '/staff-pay?search=jo'));
  assert.equal(list.staff[0].owedNow, '70.00');
  assert.equal(list.trackingStartsOn, start);

  const run = ok(await admin('GET', `/pay-run?weekStart=${weekStartKey(daysFromToday(-10))}`));
  assert.ok(!run.people.some((x: any) => x.shifts.some((s: any) => s.id === wrong)));
  assert.equal(run.earlierUnpaid.count, 0);

  const paid = ok(await admin('POST', '/shifts/mark-paid', { ids: [wrong, right] }));
  assert.equal(paid.paid, 1);
  assert.deepEqual(paid.skipped, [{ id: wrong, reason: 'Before pay tracking start' }]);

  // Nothing about the old shift changed: it is still the record, wrong rate and all.
  const old = await prisma.booking.findUniqueOrThrow({ where: { id: wrong } });
  assert.equal(old.status, 'COMPLETED');
  assert.equal(Number(old.staffPayRate), 19.5);
  assert.equal(old.staffPaidAt, null);

  // Clearing the date brings it back.
  ok(await admin('PUT', '/settings/payTrackingStartsOn', { value: null }));
  assert.equal((await profile(jo.id)).totals.owedNow, '97.50');
  assert.equal((await admin('PUT', '/settings/payTrackingStartsOn', { value: '26/11/2026' })).statusCode, 400);
});

test('the staff list says who can be booked and why not, counts documents to check, and lists hires with no login yet', async () => {
  const ready = await readyWorker('Ada', 13);
  n += 1;
  const fresh = ok(await admin('POST', '/workers', { firstName: 'Bo', lastName: 'Test', email: `bo${n}@example.com`, phone: '07700900000' }), 201);
  await prisma.documentRequest.create({ data: { userId: fresh.id, kind: 'OTHER', label: 'A P45', requestedBy: 'will', status: 'SUBMITTED' } });
  await prisma.documentRequest.create({ data: { userId: fresh.id, kind: 'RIGHT_TO_WORK', label: 'Proof', requestedBy: 'will' } });
  // Hired in the pipeline, never sent a login: not on the roster.
  const applicant = await prisma.applicant.create({ data: { firstName: 'Cy', lastName: 'Hired', email: `cy${n}@example.com` } });
  const application = await prisma.application.create({ data: { applicantId: applicant.id, status: 'HIRED', cvKey: 'cv/none' } });

  const list = ok(await admin('GET', '/staff-pay'));
  const a = list.staff.find((s: any) => s.id === ready.id);
  const b = list.staff.find((s: any) => s.id === fresh.id);
  assert.equal(a.ready, true);
  assert.deepEqual(a.missing, []);
  assert.deepEqual(a.roles, ['Waiting staff']);
  assert.equal(b.ready, false);
  assert.ok(b.missing.includes('No right-to-work check recorded'), JSON.stringify(b.missing));
  assert.equal(b.docsToCheck, 1);
  assert.equal(b.docsWaiting, 1);
  assert.equal(a.docsToCheck, 0);
  assert.deepEqual(list.notOnRoster.map((h: any) => [h.applicationId, h.name]), [[application.id, 'Cy Hired']]);
  assert.equal(list.staff.some((s: any) => s.email === `cy${n}@example.com`), false);
});

test('People > Hours: confirming times approves a shift or sets its hours; paid hours are locked; a payment can be undone', async () => {
  const ana = await readyWorker('Ana', 14);
  const client = await clientOnTerms();
  const date = daysFromToday(-2);
  const j = await job(client.id, date);
  const waiting = await addShift(j, ana.id);
  const bo = await readyWorker('Bo', 14);
  const done = await addShift(j, bo.id);
  await worked(done);

  // Waiting on its timesheet: confirming the times approves it with the hours they make, net of the break.
  const t = ok(await admin('POST', `/shifts/${waiting}/times`, { start: '11:45', finish: '18:15', breakMins: 30 }));
  assert.equal(t.hours, 6);
  let row = await prisma.booking.findUniqueOrThrow({ where: { id: waiting } });
  assert.equal(row.status, 'COMPLETED');
  assert.equal(Number(row.hoursEstimated), 6);
  assert.equal(Number(row.hoursWorked), 6.5, 'the timesheet keeps the gross time; the break comes off for pay');
  assert.ok(row.timesheetAdminApprovedAt);

  // Worked and unpaid: new times change its hours.
  ok(await admin('POST', `/shifts/${done}/times`, { start: '12:00', finish: '17:00' }));
  assert.equal(Number((await prisma.booking.findUniqueOrThrow({ where: { id: done } })).hoursEstimated), 5);

  const hours = ok(await admin('GET', `/hours?from=${date}&to=${date}`));
  const anaShift = hours.shifts.find((s: any) => s.id === waiting);
  assert.deepEqual(anaShift.times, { start: '11:45', finish: '18:15', breakMins: 30 });
  assert.equal(anaShift.state, 'WORKED');
  assert.equal(anaShift.paidOn, null);

  // Paid: times that make other hours are refused; the same hours are recorded.
  ok(await admin('POST', '/shifts/mark-paid', { ids: [waiting], paidAt: date, reference: 'Bank 123' }));
  const locked = await admin('POST', `/shifts/${waiting}/times`, { start: '12:00', finish: '19:00', breakMins: 0 });
  assert.equal(locked.statusCode, 409);
  assert.match(locked.body.error, /paid for 6h.*locked/);
  ok(await admin('POST', `/shifts/${waiting}/times`, { start: '12:00', finish: '18:00', breakMins: 0 }));
  row = await prisma.booking.findUniqueOrThrow({ where: { id: waiting } });
  assert.equal(Number(row.hoursEstimated), 6);
  assert.ok(row.staffPaidAt);

  const paidView = ok(await admin('GET', `/hours?from=${date}&to=${date}`)).shifts.find((s: any) => s.id === waiting);
  assert.equal(paidView.paidOn, date);
  assert.equal(paidView.payReference, 'Bank 123');

  // Timesheet actions folded in from Ops: a dispute and a client's approval show on Hours.
  ok(await admin('POST', `/assignments/${done}/timesheet/dispute`, { reason: 'Client says 16:00' }));
  ok(await admin('POST', `/assignments/${done}/timesheet/client-approval`, { approvedBy: 'Jo Bloggs' }));
  let doneView = ok(await admin('GET', `/hours?from=${date}&to=${date}`)).shifts.find((s: any) => s.id === done);
  assert.equal(doneView.disputed, true);
  assert.equal(doneView.disputeReason, 'Client says 16:00');
  assert.equal(doneView.clientApprovedBy, 'Jo Bloggs');
  ok(await admin('POST', `/assignments/${done}/timesheet/dispute`, { resolve: true }));
  doneView = ok(await admin('GET', `/hours?from=${date}&to=${date}`)).shifts.find((s: any) => s.id === done);
  assert.equal(doneView.disputed, false);
  assert.equal(doneView.disputeReason, null);

  // Undo: back to owed, the audit log keeps the date.
  const undone = ok(await admin('POST', '/shifts/mark-unpaid', { ids: [waiting] }));
  assert.equal(undone.unpaid, 1);
  row = await prisma.booking.findUniqueOrThrow({ where: { id: waiting } });
  assert.equal(row.staffPaidAt, null);
  assert.equal(row.staffPayReference, null);
  assert.equal((await profile(ana.id)).totals.owedNow, '84.00');
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'STAFF_PAYMENT_UNDONE' } });
  assert.equal((audit.oldValue as any).paidAt, date);
  assert.equal((await admin('POST', '/shifts/mark-unpaid', { ids: [waiting] })).statusCode, 409);

  // A shift still to come has no times to confirm.
  const later = await addShift(await job(client.id, daysFromToday(5)), ana.id);
  assert.equal((await admin('POST', `/shifts/${later}/times`, { start: '12:00', finish: '18:00' })).statusCode, 409);
  assert.equal((await admin('POST', `/shifts/${later}/times`, { start: '25:00', finish: '18:00' })).statusCode, 400);
});
