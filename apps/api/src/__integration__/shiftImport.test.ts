/**
 * Importing past shifts (POST /ops/staff-pay/import, ops/shiftImport.ts)
 * against a real database: names matched to the roster, one Ops booking per
 * client and date, shifts worked at the rate given and paid on the date given,
 * no minimum hours, and a second run of the same file adding nothing.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { prisma, resetDatabase, disconnect, csrfHeaders, inject } from './helpers';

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
const admin = (method: string, url: string, body?: unknown, as: string | null = 'admin') =>
  inject(app, { method, url: `/api/v1/ops${url}`, headers: { ...csrfHeaders(), ...(as ? { 'x-test-as': as } : {}) }, body });
const ok = (res: { statusCode: number; body: any }, status = 200) => {
  assert.equal(res.statusCode, status, JSON.stringify(res.body).slice(0, 800));
  return res.body.data;
};

const today: string = londonDateKey(new Date());
const weekA: string = addDays(weekStartKey(today), -21);
const weekB: string = addDays(weekA, 7);

test.beforeEach(async () => {
  await resetDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "OpsSetting", "AuditLog", "OpsBookingCost", "OpsBookingSeries", "OpsBooking", "OpsRequirement", "WorkerProfile" RESTART IDENTITY CASCADE');
});

test.after(async () => {
  await disconnect();
});

let n = 0;
async function worker(firstName: string, lastName: string) {
  n += 1;
  return ok(await admin('POST', '/workers', { firstName, lastName, email: `w${n}@example.com` }), 201) as { id: string };
}
async function client(companyName: string) {
  n += 1;
  return ok(await admin('POST', '/clients', { companyName, contactName: 'Jo Bloggs', email: `c${n}@example.com`, clientType: 'BUSINESS_HIRER', industry: 'Hospitality' }), 201) as { id: string };
}

const csv = (lines: string[]) => ['client,date,worker_name,hours,pay_rate,charge_rate,paid_on,pay_reference,notes,job_label,invoice_ref,invoiced_on,client_paid_on', ...lines].join('\r\n');

test('a weekly sheet becomes worked shifts, paid where a paid date is given, with no minimum hours', async () => {
  const ana = await worker('Ana', 'Smith');
  const bo = await worker('Bo', 'Jones');
  const cy = await worker('Christopher', 'Brown');
  const dee = await worker('Dee', 'Unique');
  const c = await client('Kernel Cinemas Ltd');
  await client('Another Client Ltd');

  const sheet = csv([
    `Kernel,${weekA},Ana Smith,20.5,14,15,${addDays(weekA, 10)},Bank £287.00,"Check, from the bank",Weekly hours w/c A,001,${addDays(weekA, 7)},${addDays(weekA, 12)}`,
    `Kernel,${weekA},Bo Q Jones,2,14.27,15,,,,Weekly hours w/c A,001,${addDays(weekA, 7)},${addDays(weekA, 12)}`,
    `Kernel,${weekA},Chris Brown,10,14,15,,,,,,,`,
    `Kernel,${weekB},Dee,9.5,14.5,15,,,,,,,`,
    `Kernel,${weekB},Nobody Here,5,14,15,,,,,,,`,
  ]);

  const preview = ok(await admin('POST', '/staff-pay/import', { csv: sheet }));
  assert.equal(preview.committed, false);
  assert.deepEqual(preview.lines.map((l: any) => l.result), ['import', 'import', 'import', 'import', 'no_worker']);
  assert.deepEqual(preview.lines.map((l: any) => l.workerId), [ana.id, bo.id, cy.id, dee.id, null]);
  assert.equal(preview.lines[1].detail, 'Matched by first name and surname');
  assert.equal(preview.lines[2].detail, 'Matched by surname');
  assert.equal(preview.lines[3].detail, 'Matched by first name only');
  assert.equal(preview.lines[0].clientId, c.id, '"Kernel" is the one client whose name contains it');
  // 20.5 x 14 + 2 x 14.27 + 10 x 14 + 9.5 x 14.5 (two hours pays two hours: no minimum)
  assert.equal(preview.summary.pay, '593.29');
  assert.equal(preview.summary.owed, '306.29');
  assert.equal(preview.summary.jobs, 2);
  assert.equal(await prisma.booking.count(), 0, 'a preview writes nothing');

  const done = ok(await admin('POST', '/staff-pay/import', { csv: sheet, commit: true }), 201);
  assert.equal(done.created, 4);
  assert.equal(done.jobs.length, 2);

  const jobs = await prisma.opsBooking.findMany({ orderBy: { eventDate: 'asc' }, include: { requirements: true, assignments: true } });
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].status, 'PAID');
  assert.equal(jobs[0].invoiceRef, '001');
  assert.equal(jobs[0].eventType, 'Weekly hours w/c A');
  assert.equal(jobs[0].assignments.length, 3);
  assert.equal(Number(jobs[0].requirements[0].minimumHours), 0);
  assert.equal(jobs[1].status, 'COMPLETED');

  const anaPay = ok(await admin('GET', `/staff-pay/${ana.id}`));
  assert.equal(anaPay.history.length, 1);
  assert.equal(anaPay.history[0].state, 'PAID');
  assert.equal(anaPay.history[0].pay, '287.00');
  assert.equal(anaPay.history[0].paidAt.slice(0, 10), addDays(weekA, 10));
  assert.equal(anaPay.history[0].payReference, 'Bank £287.00');
  assert.equal(anaPay.history[0].notes, 'Check, from the bank');
  assert.equal(anaPay.totals.paidToDate, '287.00');

  const boPay = ok(await admin('GET', `/staff-pay/${bo.id}`));
  assert.equal(boPay.history[0].state, 'WORKED');
  assert.equal(boPay.history[0].paidHours, 2);
  assert.equal(boPay.totals.owedNow, '28.54');

  const list = ok(await admin('GET', '/staff-pay'));
  assert.equal(list.owedNow, '306.29');

  const run = ok(await admin('GET', `/pay-run?weekStart=${weekA}`));
  assert.deepEqual(run.people.map((p: any) => p.total), ['28.54', '140.00']);

  // The same file again adds nothing; with the missing person added, only their line goes in, onto the same booking.
  const again = ok(await admin('POST', '/staff-pay/import', { csv: sheet }));
  assert.deepEqual(again.lines.map((l: any) => l.result), ['duplicate', 'duplicate', 'duplicate', 'duplicate', 'no_worker']);
  assert.equal((await admin('POST', '/staff-pay/import', { csv: sheet, commit: true })).statusCode, 409);
  await worker('Nobody', 'Here');
  const late = ok(await admin('POST', '/staff-pay/import', { csv: sheet, commit: true }), 201);
  assert.equal(late.created, 1);
  assert.equal(await prisma.opsBooking.count(), 2);
  const weekBJob = await prisma.opsBooking.findFirstOrThrow({ where: { eventDate: new Date(`${weekB}T00:00:00Z`) }, include: { requirements: true, assignments: true } });
  assert.equal(weekBJob.assignments.length, 2);
  assert.equal(weekBJob.requirements[0].quantity, 2);
});

test('a malformed line stops the import, and only an admin can use it', async () => {
  await worker('Ana', 'Smith');
  await client('Kernel Cinemas Ltd');
  const sheet = csv([
    `Kernel,${weekA},Ana Smith,abc,14,15,,,,,,,`,
    `Kernel,${addDays(today, 3)},Ana Smith,4,14,15,,,,,,,`,
    `Kernel,${weekA},Ana Smith,4,14,15,${addDays(today, 2)},,,,,,`,
  ]);
  const preview = ok(await admin('POST', '/staff-pay/import', { csv: sheet }));
  assert.deepEqual(preview.lines.map((l: any) => l.result), ['error', 'error', 'error']);
  assert.match(preview.lines[0].detail, /hours/);
  assert.match(preview.lines[1].detail, /date is in the future/);
  assert.match(preview.lines[2].detail, /paid_on is in the future/);
  assert.equal((await admin('POST', '/staff-pay/import', { csv: sheet, commit: true })).statusCode, 400);
  assert.equal(await prisma.booking.count(), 0);

  assert.equal((await admin('POST', '/staff-pay/import', { csv: 'client,date\r\nKernel,2026-01-01' })).statusCode, 400);
  assert.equal((await admin('POST', '/staff-pay/import', { csv: sheet }, null)).statusCode, 401);
});

test('a linked sheet fills in times and paid dates on shifts already in, and never takes them back', async () => {
  const ana = await worker('Ana', 'Smith');
  await worker('Bo', 'Jones');
  await client('Kernel Cinemas Ltd');
  const day = addDays(today, -3);
  const head = 'client,date,worker_name,hours,start,finish,break_mins,pay_rate,paid_on';
  const sheet = (lines: string[]) => [head, ...lines].join('\r\n');

  // Times in the sheet: hours may be blank (worked out), and must agree when given.
  const first = ok(await admin('POST', '/staff-pay/import', { csv: sheet([
    `Kernel,${day},Ana Smith,,9:00 am,5:30 pm,30,14,`,
    `Kernel,${day},Bo Jones,10,,,,14,`,
  ]) }));
  assert.deepEqual(first.lines.map((l: any) => l.result), ['import', 'import']);
  assert.equal(first.lines[0].hours, 8);
  assert.equal(first.lines[0].start, '09:00');
  const bad = ok(await admin('POST', '/staff-pay/import', { csv: sheet([`Kernel,${day},Ana Smith,9,09:00,17:30,30,14,`]) }));
  assert.match(bad.lines[0].detail, /hours say 9 but 09:00–17:30 less 30 min makes 8/);
  ok(await admin('POST', '/staff-pay/import', { csv: sheet([`Kernel,${day},Ana Smith,,09:00,17:30,30,14,`, `Kernel,${day},Bo Jones,10,,,,14,`]), commit: true }), 201);

  const anaShift = await prisma.booking.findFirstOrThrow({ where: { staffId: ana.id } });
  assert.equal(anaShift.shiftStart, '09:00');
  assert.equal(Number(anaShift.hoursWorked), 8.5);
  let view = ok(await admin('GET', `/hours?from=${day}&to=${day}`));
  assert.deepEqual(view.shifts.find((s: any) => s.name === 'Ana Smith').times, { start: '09:00', finish: '17:30', breakMins: 30 });
  assert.equal(view.shifts.find((s: any) => s.name === 'Bo Jones').times, null, 'no times in the sheet, none confirmed');
  assert.equal(view.shifts.find((s: any) => s.name === 'Bo Jones').start, null, 'an imported shift shows no 00:00 times');

  // Later the sheet gets Bo's times and both paid dates: those fill in, Ana's times stay.
  const paidDay = addDays(today, -1);
  const next = sheet([
    `Kernel,${day},Ana Smith,,10:00,17:30,30,14,${paidDay}`,
    `Kernel,${day},Bo Jones,9.5,08:00,18:00,30,14,${paidDay}`,
  ]);
  const preview = ok(await admin('POST', '/staff-pay/import', { csv: next }));
  assert.deepEqual(preview.lines.map((l: any) => l.result), ['update', 'update']);
  assert.match(preview.lines[0].detail, /Times already confirmed in the admin as 09:00–17:30.*Marked paid/);
  assert.match(preview.lines[1].detail, /Times 08:00–18:00 less 30 min confirmed, hours 10 → 9.5. Marked paid/);
  assert.equal(preview.summary.updates, 2);
  const applied = ok(await admin('POST', '/staff-pay/import', { csv: next, commit: true }), 201);
  assert.equal(applied.created, 0);
  assert.equal(applied.updated, 2);

  view = ok(await admin('GET', `/hours?from=${day}&to=${day}`));
  const bo = view.shifts.find((s: any) => s.name === 'Bo Jones');
  assert.deepEqual(bo.times, { start: '08:00', finish: '18:00', breakMins: 30 });
  assert.equal(bo.hours, 9.5);
  assert.equal(bo.paidOn, paidDay);
  assert.deepEqual(view.shifts.find((s: any) => s.name === 'Ana Smith').times, { start: '09:00', finish: '17:30', breakMins: 30 });

  // The sheet losing its paid dates un-pays nothing; the same sheet again changes nothing.
  const blanked = ok(await admin('POST', '/staff-pay/import', { csv: sheet([`Kernel,${day},Bo Jones,9.5,08:00,18:00,30,14,`]) }));
  assert.equal(blanked.lines[0].result, 'duplicate');
  assert.equal((await admin('POST', '/staff-pay/import', { csv: next, commit: true })).statusCode, 409);
  assert.ok((await prisma.booking.findFirstOrThrow({ where: { staffId: { not: ana.id } } })).staffPaidAt);
});
