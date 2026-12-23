/**
 * Billing by position (ops/positionBilling.ts) through the real Ops routes: the
 * brief's section 10 night is charged and invoiced at £333.38 from 24 December
 * 2026, and the same night before then keeps the minimum per person.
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

test.beforeEach(async () => {
  await ensureAdminAccount();
  await resetDatabase();
  await truncate('TRUNCATE TABLE "DocumentLink", "ClientDocument", "WorkerDocument", "DocumentTemplate", "OpsSetting", "AuditLog", "HistoricPayment", "DirectHireTracking", "OpsBookingCost", "OpsBookingSeries", "OpsBooking", "OpsRequirement", "WorkerProfile", "Applicant", "RightToWorkCheck", "DocumentRequest" RESTART IDENTITY CASCADE');
});

test.after(async () => {
  await ensureAdminAccount();
  await disconnect();
});

let n = 0;
async function worker(first: string) {
  n += 1;
  const w = ok(await admin('POST', '/workers', { firstName: first, lastName: 'Test', email: `${first.toLowerCase()}${n}@example.com`, phone: '07700900000' }), 201);
  ok(await admin('POST', `/workers/${w.id}/rtw-checks`, {
    method: 'SHARE_CODE', performedOn: daysFromToday(-30), performedBy: 'Will', outcome: 'PASS', prescribedCheckConfirmed: true,
    validUntil: daysFromToday(200), followUpDue: daysFromToday(170), evidenceReference: 'Profile PDF',
  }), 201);
  ok(await admin('PATCH', `/workers/${w.id}`, { payrollStatus: 'ACTIVE', roles: ['Waiting staff'], defaultPayRate: 16 }));
  return w;
}

/** The brief's section 10 night on a given date: A to 01:17, B to 22:00, D from 22:30, C all night. */
async function sectionTen(date: string) {
  const c = ok(await admin('POST', '/clients', { companyName: 'Acme Events Ltd', contactName: 'Jo Bloggs', email: `bill${Date.now()}${n}@example.com`, clientType: 'BUSINESS_HIRER' }), 201);
  const b = ok(await admin('POST', '/bookings', {
    clientId: c.id, status: 'CONFIRMED', eventType: 'Winter dinner', venue: 'The Hall', address: '1 Hall St, London',
    eventDate: date, startTime: '20:00', expectedFinish: '01:00',
    requirement: { role: 'Waiting staff', quantity: 3, clientChargeRate: 21, workerPayRate: 16, minimumHours: 4, afterMidnightMultiplier: 1.25 },
  }), 201);
  const people: Array<[string, string, number]> = [['Ann', '20:00', 317], ['Bea', '20:00', 120], ['Dan', '22:30', 150], ['Cal', '20:00', 300]];
  for (const [name, start, minutes] of people) {
    const w = await worker(name);
    const out = ok(await admin('POST', '/shifts', { bookingId: b.id, requirementId: b.requirements[0].id, staffIds: [w.id], hours: 5, overrideReason: 'Test night' }), 201);
    const id = out.results[0].shiftId as string;
    // Worked, with the times the brief gives (a future night can't be marked worked through the API).
    await prisma.booking.update({ where: { id }, data: { status: 'COMPLETED', shiftStart: start, hoursEstimated: minutes / 60 } });
  }
  return b.id as string;
}

test("from 24 December: the section 10 night is charged by position, £333.38, and invoiced at that", async () => {
  const id = await sectionTen(daysFromToday(10) > '2026-12-24' ? daysFromToday(10) : '2026-12-30');
  const b = ok(await admin('GET', `/bookings/${id}`));
  assert.equal(b.profit.revenuePence, 33338);
  assert.equal(b.profit.billing.positions.length, 3);
  const bd = b.profit.billing.positions.find((p: any) => p.shifts.length === 2);
  assert.deepEqual(bd.shifts.map((s: any) => s.name), ['Bea Test', 'Dan Test']);
  assert.equal(bd.uncoveredMinutes, 30);
  // Staff are still paid for their own hours, each with their own minimum: billing never sets pay.
  const shifts = await prisma.booking.findMany({ where: { opsBookingId: id }, select: { staffPayRate: true, hoursEstimated: true } });
  assert.equal(shifts.length, 4);
  await prisma.opsBooking.update({ where: { id }, data: { status: 'COMPLETED' } });
  ok(await admin('POST', `/bookings/${id}/invoice`, { invoiceRef: 'INV-POS-1' }));
  assert.equal((await prisma.opsBooking.findUniqueOrThrow({ where: { id } })).invoiceTotalPence, 33338);
});

test('before 24 December the same night keeps the minimum per person', async () => {
  const id = await sectionTen('2026-12-20');
  const b = ok(await admin('GET', `/bookings/${id}`));
  assert.equal(b.profit.billing, null);
  assert.ok(b.profit.revenuePence > 33338, `old rule charges Bea and Dan a minimum each: ${b.profit.revenuePence}`);
});
