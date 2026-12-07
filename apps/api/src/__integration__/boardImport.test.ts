/**
 * The Scheduling board brought across into Ops (POST /ops/legacy-import/board,
 * ops/boardImport.ts) against a real database: preview writes nothing, import
 * makes the client, worker, bookings and shifts, a second run adds nothing,
 * and the board itself is untouched. Then App bookings (routes/adminBookings.ts)
 * leaves those Ops shifts alone: not listed, and its money actions refuse them.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { prisma, Prisma, resetDatabase, disconnect, csrfHeaders, inject, createAdminApp, createClient, createWorker, createBooking } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ADMIN_TEST_SESSION_ID } = require('../testing/csrf');

function createOpsApp() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const opsApi = require('../routes/ops').default;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const cookieParser = require('cookie-parser');
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use((req: any, _res: any, next: any) => {
    req.session = { id: ADMIN_TEST_SESSION_ID, username: 'will', isAdmin: true };
    next();
  });
  app.use('/api/v1/ops', opsApi);
  return app;
}

const ops = createOpsApp();
const appBookings = createAdminApp();
const opsCall = (method: string, url: string, body?: unknown) =>
  inject(ops, { method, url: `/api/v1/ops${url}`, headers: csrfHeaders(), body });
const bookingsCall = (method: string, url: string, body?: unknown) =>
  inject(appBookings, { method, url: `/api/v1/admin/bookings${url}`, headers: csrfHeaders(), body });
const ok = (res: { statusCode: number; body: any }, status = 200) => {
  assert.equal(res.statusCode, status, JSON.stringify(res.body).slice(0, 800));
  return res.body.data;
};

test.beforeEach(async () => {
  await resetDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "sched_lead", "sched_job_schedule_item", "sched_assignment", "sched_job", "sched_staff", "sched_client" RESTART IDENTITY CASCADE');
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "OpsLegacyImport", "OpsScheduleItem", "OpsBookingSeries", "OpsLead", "AuditLog", "OpsBooking", "OpsRequirement", "WorkerProfile" RESTART IDENTITY CASCADE');
});

test.after(async () => {
  await disconnect();
});

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

async function board() {
  const client = await prisma.schedClient.create({ data: { name: 'Harbour Kitchens', contactName: 'Jo', contactEmail: 'jo@harbour.example', defaultChargeRate: new Prisma.Decimal('18.50') } });
  const staff = await prisma.schedStaff.create({ data: { firstName: 'Ana', lastName: 'Smith', email: 'ana@example.com', hourlyRate: new Prisma.Decimal('14.00') } });
  const job = await prisma.schedJob.create({
    data: {
      reference: 'J-0001', clientId: client.id, title: 'Kitchen porters', venueName: 'The Hall', date: day('2026-11-20'),
      startTime: '09:00', endTime: '17:00', breakMinutes: 30, staffNeeded: 1, roleNeeded: 'Kitchen porter', chargeRate: new Prisma.Decimal('18.50'),
    },
  });
  await prisma.schedAssignment.create({ data: { jobId: job.id, staffId: staff.id, hours: new Prisma.Decimal('7.5') } });
  await prisma.schedJobScheduleItem.create({ data: { jobId: job.id, time: '08:30', title: 'Arrive and brief' } });
  await prisma.schedLead.create({ data: { company: 'Kernel Cinemas', contactedOn: day('2026-11-01'), notes: 'Called' } });
  return { client, staff, job };
}

test('the board comes across into Ops once: preview writes nothing, a second run adds nothing, the board is untouched', async () => {
  await board();

  const preview = ok(await opsCall('POST', '/legacy-import/board', { commit: false }));
  assert.equal(preview.committed, false);
  assert.deepEqual(preview.source, { clients: 1, staff: 1, jobs: 1, assignments: 1, leads: 1, scheduleItems: 1 });
  assert.equal(await prisma.opsBooking.count(), 0, 'a preview writes nothing');

  const done = ok(await opsCall('POST', '/legacy-import/board', { commit: true }));
  assert.equal(done.committed, true);
  const booking = await prisma.opsBooking.findFirstOrThrow({ include: { client: true } });
  assert.equal(booking.client.companyName, 'Harbour Kitchens');
  const shifts = await prisma.booking.findMany({ where: { opsBookingId: booking.id }, include: { staff: true } });
  assert.equal(shifts.length, 1);
  assert.equal(shifts[0].staff.email, 'ana@example.com');
  assert.equal(await prisma.opsLead.count(), 1);
  assert.equal(await prisma.opsScheduleItem.count(), 1);

  const again = ok(await opsCall('POST', '/legacy-import/board', { commit: false }));
  for (const [entity, c] of Object.entries(again.counts) as [string, any][]) {
    assert.equal(c.created + c.linked, 0, `${entity}: nothing new the second time`);
  }
  assert.equal(await prisma.schedJob.count(), 1, 'the board keeps its job');
  const audit = await prisma.auditLog.findFirst({ where: { action: 'BOARD_IMPORT' } });
  assert.ok(audit, 'the import is in the audit log');
});

test('App bookings lists only app bookings, and refuses to invoice or pay an Ops shift', async () => {
  await board();
  ok(await opsCall('POST', '/legacy-import/board', { commit: true }));
  const opsShift = await prisma.booking.findFirstOrThrow({ where: { opsBookingId: { not: null } } });

  const client = await createClient();
  const worker = await createWorker();
  const appBooking = await createBooking({ clientId: client.id, staffId: worker.id, status: 'COMPLETED' });

  const dash = ok(await bookingsCall('GET', '/dashboard'));
  const ids = dash.bookings.map((b: any) => b.id);
  assert.ok(ids.includes(appBooking.id), 'the app booking is listed');
  assert.ok(!ids.includes(opsShift.id), 'the Ops shift is not');
  const list = ok(await bookingsCall('GET', '/'));
  assert.ok(!JSON.stringify(list).includes(opsShift.id));

  await prisma.booking.update({ where: { id: opsShift.id }, data: { status: 'COMPLETED', invoicedAt: new Date(), clientPaidAt: new Date() } });
  for (const action of ['invoice', 'mark-client-paid', 'mark-staff-paid']) {
    const res = await bookingsCall('POST', `/${opsShift.id}/${action}`, {});
    assert.equal(res.statusCode, 409, action);
    assert.match(res.body.error, /Pay run/);
  }
  assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: opsShift.id } })).staffPaidAt, null);

  ok(await bookingsCall('POST', `/${appBooking.id}/invoice`, {}));
  ok(await bookingsCall('POST', `/${appBooking.id}/mark-client-paid`, {}));
  ok(await bookingsCall('POST', `/${appBooking.id}/mark-staff-paid`, {}));
  const audit = await prisma.auditLog.findMany({ where: { entityId: appBooking.id }, select: { action: true }, orderBy: { at: 'asc' } });
  assert.deepEqual(audit.map((a) => a.action), ['APP_BOOKING_INVOICED', 'APP_BOOKING_CLIENT_PAID', 'APP_BOOKING_STAFF_PAID']);
});
