/**
 * Payments in and out (ops/payments.ts) against a real database, through the
 * real Ops routes. The two records are independent: a client's deposit, its
 * settlement and its refund leave every worker's pay status alone; paying a
 * worker leaves the invoice and the other workers alone. Repeats record once,
 * a stale screen is refused, a mistake is a linked reversal, and each record
 * needs its own permission on the admin's account.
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
  await truncate('TRUNCATE TABLE "DocumentLink", "ClientDocument", "WorkerDocument", "DocumentTemplate", "OpsSetting", "AuditLog", "HistoricPayment", "DirectHireTracking", "OpsBookingCost", "OpsBookingSeries", "OpsBooking", "OpsRequirement", "WorkerProfile", "Applicant", "RightToWorkCheck", "DocumentRequest" RESTART IDENTITY CASCADE');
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
async function job(clientId: string, date: string, times = { startTime: '12:00', expectedFinish: '18:00' }) {
  const b = ok(await admin('POST', '/bookings', {
    clientId, status: 'CONFIRMED', eventType: 'Gala dinner', venue: 'The Hall', address: '1 Hall St, London',
    eventDate: date, ...times,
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

const booking = async (id: string) => ok(await admin('GET', `/bookings/${id}`));
const shiftRow = (id: string) => prisma.booking.findUniqueOrThrow({ where: { id }, select: { status: true, staffPaidAt: true, staffPayReference: true, clientPaidAt: true } });
const payClient = (bookingId: string, body: Record<string, unknown>) =>
  admin('POST', `/bookings/${bookingId}/client-payments`, { receivedOn: today, method: 'Bank transfer', purpose: 'PART', confirmed: true, requestKey: key(), ...body });
const payStaff = (body: Record<string, unknown>) =>
  admin('POST', '/staff-payments', { paidOn: today, method: 'Bank transfer', confirmed: true, requestKey: key(), ...body });

// ── People > Payments ─────────────────────────────────────────────────────

test('everyone\'s recorded payments between two dates, named, for People > Payments', async () => {
  const ana = await readyWorker('Ana', 13);
  const client = await clientOnTerms();
  const j = await job(client.id, daysFromToday(-3));
  const shift = await workedShift(j, ana.id, 5);
  ok(await payStaff({ staffId: ana.id, shiftIds: [shift], amountPence: 6500, expectedOwedPence: 6500, reference: 'BACS 1' }), 201);
  const list = ok(await admin('GET', `/staff-payments?from=${daysFromToday(-7)}&to=${today}`));
  assert.equal(list.length, 1);
  assert.equal(list[0].staffName, 'Ana Test');
  assert.equal(list[0].staffId, ana.id);
  assert.equal(list[0].amountPence, 6500);
  assert.equal(ok(await admin('GET', `/staff-payments?from=${daysFromToday(1)}`)).length, 0, 'none after today');
  assert.equal((await admin('GET', '/staff-payments')).statusCode, 400, 'a person or a start date');
});

// ── Client payments ───────────────────────────────────────────────────────

test('record client payment: a 25% deposit, then the balance; paid in full only once settled, and no worker status moves', async () => {
  const ana = await readyWorker('Ana', 13);
  const client = await clientOnTerms();
  // Inside the booking's times and before midnight, so hours x rate is the whole charge.
  const j = await job(client.id, daysFromToday(-3), { startTime: '06:00', expectedFinish: '22:00' });
  const shift = await workedShift(j, ana.id, 15.75); // 15.75h x 21.00 = 330.75

  let m = (await booking(j.bookingId)).clientMoney;
  assert.equal(m.totalPence, 33075);
  assert.equal(m.basis, 'charges');
  assert.equal(m.suggestedDepositPence, 8269, '25% of 330.75, half up to the penny');
  assert.equal(m.outstandingPence, 33075, 'a suggested deposit is not money received');
  assert.equal(m.paidInFull, false);
  const before = await shiftRow(shift);

  // The deposit.
  const dKey = key();
  const first = await payClient(j.bookingId, { amountPence: 8269, purpose: 'DEPOSIT', expectedOutstandingPence: 33075, requestKey: dKey, reference: 'ACME DEP' });
  m = ok(first, 201).clientMoney;
  assert.equal(m.receivedPence, 8269);
  assert.equal(m.outstandingPence, 24806);
  assert.equal(m.paidInFull, false);
  assert.equal(m.history[0].label, 'Deposit');
  assert.equal(m.history[0].recordedBy, 'will');

  // The same submission again (a double click, a resend): one payment.
  const again = await payClient(j.bookingId, { amountPence: 8269, purpose: 'DEPOSIT', expectedOutstandingPence: 33075, requestKey: dKey });
  assert.equal(again.statusCode, 200);
  assert.equal(again.body.repeated, true);
  assert.equal(await prisma.clientPayment.count(), 1);

  // A screen opened before the deposit, sent now: refused, nothing recorded.
  const stale = await payClient(j.bookingId, { amountPence: 1000, expectedOutstandingPence: 33075 });
  assert.equal(stale.statusCode, 409);
  assert.equal(stale.body.outstandingPence, 24806);
  assert.equal(await prisma.clientPayment.count(), 1);

  // Not confirmed: refused.
  assert.equal((await payClient(j.bookingId, { amountPence: 1000, expectedOutstandingPence: 24806, confirmed: false })).statusCode, 400);
  // A future date: refused.
  assert.equal((await payClient(j.bookingId, { amountPence: 1000, expectedOutstandingPence: 24806, receivedOn: daysFromToday(2) })).statusCode, 400);

  // Invoiced: the total is fixed, and the balance is still owed.
  const invoiced = ok(await admin('POST', `/bookings/${j.bookingId}/invoice`, { invoiceRef: 'INV-77' }));
  assert.equal(invoiced.status, 'INVOICED');
  assert.equal(invoiced.invoiceTotalPence, 33075);
  assert.equal(invoiced.clientMoney.basis, 'invoice');
  assert.equal(invoiced.clientMoney.paidInFull, false);

  // The balance settles it.
  m = ok(await payClient(j.bookingId, { amountPence: 24806, purpose: 'BALANCE', expectedOutstandingPence: 24806 }), 201).clientMoney;
  assert.equal(m.paidInFull, true);
  assert.equal(m.outstandingPence, 0);
  const settled = await booking(j.bookingId);
  assert.equal(settled.status, 'PAID');
  assert.ok(settled.paidAt);

  const after = await shiftRow(shift);
  assert.equal(after.status, before.status, 'the worker\'s shift status is unchanged');
  assert.equal(after.staffPaidAt, null, 'a client paying never marks the worker paid');
  assert.ok(after.clientPaidAt, 'the shift notes the client has paid (the float view)');
  assert.equal(await prisma.staffPayment.count(), 0);
});

test('a client refund is a linked reversal with a reason, and never reverses wages', async () => {
  const ana = await readyWorker('Ana', 13);
  const client = await clientOnTerms();
  const j = await job(client.id, daysFromToday(-3));
  const shift = await workedShift(j, ana.id, 4); // 84.00 charged, 52.00 pay
  ok(await admin('POST', `/bookings/${j.bookingId}/invoice`, { invoiceRef: 'INV-78' }));
  const paid = ok(await payClient(j.bookingId, { amountPence: 8400, purpose: 'BALANCE', expectedOutstandingPence: 8400 }), 201);
  assert.equal(paid.status, 'PAID');

  // The worker is paid in full.
  ok(await payStaff({ staffId: ana.id, shiftIds: [shift], amountPence: 5200, expectedOwedPence: 5200 }), 201);
  assert.ok((await shiftRow(shift)).staffPaidAt);

  // The client's payment is refunded: the invoice is owed again; the wages stand.
  const paymentId = paid.clientMoney.history[0].id;
  assert.equal((await admin('POST', `/client-payments/${paymentId}/reverse`, { reason: 'x', requestKey: key() })).statusCode, 400, 'a reason is needed');
  const rKey = key();
  const reversed = ok(await admin('POST', `/client-payments/${paymentId}/reverse`, { reason: 'Refunded: event moved', requestKey: rKey }));
  assert.equal(reversed.status, 'INVOICED');
  assert.equal(reversed.paidAt, null);
  assert.equal(reversed.clientMoney.outstandingPence, 8400);
  assert.equal(reversed.clientMoney.history.length, 2);
  assert.equal(reversed.clientMoney.history[0].reversed, true);
  assert.equal(reversed.clientMoney.history[1].kind, 'REVERSAL');
  assert.equal(reversed.clientMoney.history[1].reason, 'Refunded: event moved');
  assert.ok((await shiftRow(shift)).staffPaidAt, 'the worker stays paid');
  assert.equal(await prisma.staffPayment.count({ where: { kind: 'REVERSAL' } }), 0);

  // Reversing twice: refused (a new key), or the same reversal (the same key).
  assert.equal((await admin('POST', `/client-payments/${paymentId}/reverse`, { reason: 'Again by mistake', requestKey: key() })).statusCode, 409);
  assert.equal((await admin('POST', `/client-payments/${paymentId}/reverse`, { reason: 'Refunded: event moved', requestKey: rKey })).body.repeated, true);
  assert.equal(await prisma.clientPayment.count({ where: { kind: 'REVERSAL' } }), 1);
});

test('a first booking paid upfront is settled the moment it is invoiced; the old Mark paid records the balance', async () => {
  const ana = await readyWorker('Ana', 13);
  const client = await clientOnTerms();
  const j = await job(client.id, daysFromToday(-2));
  await workedShift(j, ana.id, 6); // 126.00
  ok(await payClient(j.bookingId, { amountPence: 12600, purpose: 'PART', expectedOutstandingPence: 12600 }), 201);
  const upfront = await booking(j.bookingId);
  assert.notEqual(upfront.status, 'PAID', 'not paid in full before there is an invoice');
  assert.equal(upfront.paidAt, null);
  assert.equal(upfront.clientMoney.outstandingPence, 0);
  const invoiced = ok(await admin('POST', `/bookings/${j.bookingId}/invoice`, { invoiceRef: 'INV-79' }));
  assert.equal(invoiced.status, 'PAID');

  const j2 = await job(client.id, daysFromToday(-1));
  await workedShift(j2, ana.id, 4);
  ok(await admin('POST', `/bookings/${j2.bookingId}/invoice`, { invoiceRef: 'INV-80' }));
  const old = ok(await admin('POST', `/bookings/${j2.bookingId}/paid`, {}));
  assert.equal(old.status, 'PAID');
  assert.equal(old.clientMoney.receivedPence, 8400);
  assert.equal(old.clientMoney.history[0].method, 'Other');
});

test('a booking marked paid before payments were recorded keeps its mark, shows no amount, and takes no new payment', async () => {
  const ana = await readyWorker('Ana', 13);
  const client = await clientOnTerms();
  const j = await job(client.id, daysFromToday(-2));
  await workedShift(j, ana.id, 4);
  ok(await admin('POST', `/bookings/${j.bookingId}/invoice`, { invoiceRef: 'INV-81' }));
  await prisma.opsBooking.update({ where: { id: j.bookingId }, data: { paidAt: new Date(), status: 'PAID' } });
  const m = (await booking(j.bookingId)).clientMoney;
  assert.equal(m.legacyPaid, true);
  assert.equal(m.paidInFull, true);
  assert.equal(m.receivedPence, 0);
  assert.equal(m.canRecord, false);
  assert.equal((await payClient(j.bookingId, { amountPence: 100, expectedOutstandingPence: 0 })).statusCode, 409);
});

// ── Staff payments ────────────────────────────────────────────────────────

test('mark employee paid: part payments, paying one worker leaves the others and the invoice alone, even while the client owes it all', async () => {
  const ana = await readyWorker('Ana', 13);
  const ben = await readyWorker('Ben', 15);
  const client = await clientOnTerms();
  const j = await job(client.id, daysFromToday(-4));
  const a1 = await workedShift(j, ana.id, 6); // 78.00
  const b1 = await workedShift(j, ben.id, 4); // 60.00
  const j2 = await job(client.id, daysFromToday(-3));
  const a2 = await workedShift(j2, ana.id, 4); // 52.00
  ok(await admin('POST', `/bookings/${j.bookingId}/invoice`, { invoiceRef: 'INV-90' }));
  const invoiceBefore = await booking(j.bookingId);
  assert.equal(invoiceBefore.clientMoney.receivedPence, 0, 'the client has paid nothing');

  // £30 towards Ana's 130.00: the older shift takes it, and stays owed.
  const part = ok(await payStaff({ staffId: ana.id, shiftIds: [a1, a2], amountPence: 3000, expectedOwedPence: 13000, reference: 'BACS 1', periodStart: daysFromToday(-4), periodEnd: daysFromToday(-3) }), 201);
  assert.deepEqual(part.allocations, [{ shiftId: a1, amountPence: 3000 }]);
  assert.deepEqual(part.paidShiftIds, []);
  assert.equal((await shiftRow(a1)).staffPaidAt, null);
  let profile = ok(await admin('GET', `/staff-pay/${ana.id}`));
  const shown = profile.history.find((s: any) => s.id === a1);
  assert.equal(shown.paidSoFar, '30.00');
  assert.equal(shown.owed, '48.00');
  assert.equal(profile.totals.owedNow, '100.00', '130.00 less the 30.00 paid');

  // The same submission again: one record.
  const repeatKey = key();
  ok(await payStaff({ staffId: ana.id, shiftIds: [a1, a2], amountPence: 4800, expectedOwedPence: 10000, requestKey: repeatKey }), 201);
  const repeat = await payStaff({ staffId: ana.id, shiftIds: [a1, a2], amountPence: 4800, expectedOwedPence: 10000, requestKey: repeatKey });
  assert.equal(repeat.statusCode, 200);
  assert.equal(repeat.body.repeated, true);
  assert.equal(await prisma.staffPayment.count({ where: { staffId: ana.id } }), 2);
  assert.ok((await shiftRow(a1)).staffPaidAt, 'covered now');
  assert.equal((await shiftRow(a2)).staffPaidAt, null);

  // Stale screen, and more than is owed: refused.
  assert.equal((await payStaff({ staffId: ana.id, shiftIds: [a2], amountPence: 100, expectedOwedPence: 9999 })).statusCode, 409);
  assert.equal((await payStaff({ staffId: ana.id, shiftIds: [a2], amountPence: 5300, expectedOwedPence: 5200 })).statusCode, 400);
  // Someone else's shift, or one already paid: refused.
  assert.equal((await payStaff({ staffId: ana.id, shiftIds: [b1], amountPence: 100, expectedOwedPence: 6000 })).statusCode, 409);
  assert.equal((await payStaff({ staffId: ana.id, shiftIds: [a1], amountPence: 100, expectedOwedPence: 0 })).statusCode, 409);

  // Ben, the invoice and the client's balance are untouched by all of it.
  assert.equal((await shiftRow(b1)).staffPaidAt, null);
  const invoiceAfter = await booking(j.bookingId);
  assert.equal(invoiceAfter.status, invoiceBefore.status);
  assert.deepEqual(invoiceAfter.clientMoney, invoiceBefore.clientMoney);
  assert.equal(await prisma.clientPayment.count(), 0);

  // The second payment was a mistake: reversed, a1 owes its 48.00 again; the first 30.00 stands.
  const history = ok(await admin('GET', `/staff-payments?staffId=${ana.id}`));
  assert.equal(history.length, 2);
  const mistaken = history.find((p: any) => p.amountPence === 4800);
  ok(await admin('POST', `/staff-payments/${mistaken.id}/reverse`, { reason: 'Recorded against the wrong week', requestKey: key() }));
  assert.equal((await shiftRow(a1)).staffPaidAt, null);
  profile = ok(await admin('GET', `/staff-pay/${ana.id}`));
  assert.equal(profile.history.find((s: any) => s.id === a1).owed, '48.00');
  assert.equal((await booking(j.bookingId)).status, invoiceBefore.status, 'a reversed wage leaves the invoice alone');

  // Mark unpaid on a shift paid by its own payment reverses that payment; one
  // paid together with another shift is refused.
  ok(await payStaff({ staffId: ana.id, shiftIds: [a1], amountPence: 4800, expectedOwedPence: 4800 }), 201);
  ok(await admin('POST', '/shifts/mark-unpaid', { ids: [a1], reason: 'Paid by mistake' }));
  assert.equal((await shiftRow(a1)).staffPaidAt, null);
  assert.equal(await prisma.staffPayment.count({ where: { staffId: ana.id, kind: 'REVERSAL' } }), 3, 'both payments on it, the 30.00 part payment too');
  ok(await payStaff({ staffId: ana.id, shiftIds: [a1, a2], amountPence: 13000, expectedOwedPence: 13000 }), 201);
  assert.equal((await admin('POST', '/shifts/mark-unpaid', { ids: [a1] })).statusCode, 409);
  assert.ok((await shiftRow(a1)).staffPaidAt);
});

test('the pay run shows what is still owed after part payments, and its Mark paid records one payment per person', async () => {
  const ana = await readyWorker('Ana', 13);
  const ben = await readyWorker('Ben', 15);
  const client = await clientOnTerms();
  // Last week, Wednesday.
  const monday = addDays(today, -((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7) - 7);
  const j = await job(client.id, addDays(monday, 2));
  const a1 = await workedShift(j, ana.id, 6); // 78.00
  const b1 = await workedShift(j, ben.id, 4); // 60.00
  ok(await payStaff({ staffId: ana.id, shiftIds: [a1], amountPence: 2000, expectedOwedPence: 7800 }), 201);

  const run = ok(await admin('GET', `/pay-run?weekStart=${monday}`));
  const anaRow = run.people.find((p: any) => p.staff.id === ana.id);
  assert.equal(anaRow.total, '78.00');
  assert.equal(anaRow.paidSoFar, '20.00');
  assert.equal(anaRow.owed, '58.00');
  assert.equal(run.owed, '118.00');

  const done = ok(await admin('POST', '/shifts/mark-paid', { ids: [a1, b1], method: 'Bank transfer', reference: 'Pay run', requestKey: key() }));
  assert.equal(done.paid, 2);
  assert.equal(done.total, '118.00');
  assert.ok((await shiftRow(a1)).staffPaidAt);
  assert.ok((await shiftRow(b1)).staffPaidAt);
  const payments = await prisma.staffPayment.findMany({ orderBy: { createdAt: 'asc' }, include: { allocations: true } });
  assert.deepEqual(payments.map((p) => p.amountPence), [2000, 5800, 6000]);
  assert.equal(payments[2].allocations[0].shiftId, b1);
});

// ── Permissions ───────────────────────────────────────────────────────────

test('only admins allowed to record staff pay can mark staff paid; client payments have their own permission', async () => {
  const ana = await readyWorker('Ana', 13);
  const client = await clientOnTerms();
  const j = await job(client.id, daysFromToday(-2));
  const shift = await workedShift(j, ana.id, 4);

  await ensureAdminAccount('will', { canRecordStaffPay: false });
  assert.equal((await payStaff({ staffId: ana.id, shiftIds: [shift], amountPence: 5200, expectedOwedPence: 5200 })).statusCode, 403);
  assert.equal((await admin('POST', '/shifts/mark-paid', { ids: [shift] })).statusCode, 403);
  ok(await payClient(j.bookingId, { amountPence: 2100, purpose: 'DEPOSIT', expectedOutstandingPence: 8400 }), 201);

  await ensureAdminAccount('will', { canRecordClientPayments: false });
  assert.equal((await payClient(j.bookingId, { amountPence: 100, expectedOutstandingPence: 6300 })).statusCode, 403);
  ok(await payStaff({ staffId: ana.id, shiftIds: [shift], amountPence: 5200, expectedOwedPence: 5200 }), 201);

  // No admin account behind the session: refused (fails closed).
  await prisma.adminUser.deleteMany({ where: { username: 'will' } });
  assert.equal((await payClient(j.bookingId, { amountPence: 100, expectedOutstandingPence: 6300 })).statusCode, 403);
});

// ── Night pay ─────────────────────────────────────────────────────────────

test('night pay: a 20:00 to 01:00 shift at £16 pays £84 in the pay run, the client is charged £110.25, and paying it settles it', async () => {
  const ana = await readyWorker('Ana', 16);
  const client = await clientOnTerms();
  // Never New Year's Eve, which has its own rates.
  const date = daysFromToday(-1).endsWith('-12-31') ? daysFromToday(-2) : daysFromToday(-1);
  const b = ok(await admin('POST', '/bookings', {
    clientId: client.id, status: 'CONFIRMED', eventType: 'Late party', venue: 'The Hall', address: '1 Hall St, London',
    eventDate: date, startTime: '20:00', expectedFinish: '01:00',
    requirement: { role: 'Waiting staff', quantity: 1, clientChargeRate: 21, workerPayRate: 16, minimumHours: 4 },
  }), 201);
  const shift = await workedShift({ bookingId: b.id, requirementId: b.requirements[0].id }, ana.id, 5);

  const profile = ok(await admin('GET', `/staff-pay/${ana.id}`));
  const s = profile.history.find((x: any) => x.id === shift);
  assert.equal(s.pay, '84.00');
  assert.equal(s.nightPay, '4.00');
  assert.equal(s.nightHours, 1);
  assert.equal(s.owed, '84.00');

  const after = await booking(b.id);
  assert.equal(after.profit.revenuePence, 11025);
  assert.equal(after.profit.workerWagesPence + after.profit.holidayPayPence, 8400);

  ok(await payStaff({ staffId: ana.id, shiftIds: [shift], amountPence: 8400, expectedOwedPence: 8400 }), 201);
  assert.ok((await shiftRow(shift)).staffPaidAt);
});
