/**
 * Ops bookings posted to the app (ops/appJobs.ts) against a real database,
 * through the real routes: a role on a run posted as one draft listing that
 * follows Ops (days, times, headcount, pay, crew), a worker put on from Admin >
 * Jobs going through Ops' checks, an applicant confirmed onto the Ops booking
 * (and Ops refusing someone without right to work, with the reason), the
 * worker seeing the published listing in the app with a mobile token, and a
 * listing that followed the Scheduling board moved onto its imported booking.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { prisma, resetDatabase, disconnect, csrfHeaders, inject, workerToken } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ADMIN_TEST_SESSION_ID } = require('../testing/csrf');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { londonDateKey, addDays } = require('../ops/time');

function createApp() {
  /* eslint-disable @typescript-eslint/no-var-requires */
  const opsApi = require('../routes/ops').default;
  const jobs = require('../routes/jobs').default;
  const jobApplications = require('../routes/jobApplications').default;
  const mobileJobs = require('../routes/mobileJobs').default;
  const cookieParser = require('cookie-parser');
  /* eslint-enable @typescript-eslint/no-var-requires */
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use((req: any, _res: any, next: any) => {
    req.session = req.headers['x-test-as'] === 'admin' ? { id: ADMIN_TEST_SESSION_ID, username: 'will', isAdmin: true } : {};
    next();
  });
  app.use('/api/v1/ops', opsApi);
  app.use('/api/v1/jobs', jobs);
  app.use('/api/v1/job-applications', jobApplications);
  app.use('/api/v1/mobile/jobs', mobileJobs);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ ok: false, error: String(err?.message ?? err) }));
  return app;
}

const app = createApp();
const admin = (method: string, url: string, body?: unknown) =>
  inject(app, { method, url, headers: { ...csrfHeaders(), 'x-test-as': 'admin' }, body });
const ops = (method: string, url: string, body?: unknown) => admin(method, `/api/v1/ops${url}`, body);
const ok = (res: { statusCode: number; body: any }, status = 200) => {
  assert.equal(res.statusCode, status, JSON.stringify(res.body).slice(0, 800));
  return res.body.data ?? res.body;
};

const today: string = londonDateKey(new Date());
const inDays = (n: number): string => addDays(today, n);

test.beforeEach(async () => {
  await resetDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "sched_lead", "sched_job_schedule_item", "sched_assignment", "sched_job", "sched_staff", "sched_client" RESTART IDENTITY CASCADE');
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "OpsLegacyImport", "DocumentLink", "ClientDocument", "WorkerDocument", "DocumentTemplate", "OpsSetting", "AuditLog", "OpsBookingCost", "OpsBookingSeries", "OpsBooking", "OpsRequirement", "WorkerProfile", "Applicant", "RightToWorkCheck", "DocumentRequest", "Role" RESTART IDENTITY CASCADE');
  await prisma.role.create({ data: { name: 'Waiting staff' } });
});

test.after(async () => {
  await disconnect();
});

// ── Fixtures, through the Ops API (as in staffPay.test.ts) ────────────────

let n = 0;
async function worker(first: string, opts: { rtw?: boolean } = {}) {
  n += 1;
  const w = ok(await ops('POST', '/workers', { firstName: first, lastName: 'Test', email: `${first.toLowerCase()}${n}@example.com`, phone: '07700900000' }), 201);
  if (opts.rtw !== false) {
    ok(await ops('POST', `/workers/${w.id}/rtw-checks`, {
      method: 'SHARE_CODE', performedOn: inDays(-30), performedBy: 'Will', outcome: 'PASS', prescribedCheckConfirmed: true,
      validUntil: inDays(200), followUpDue: inDays(170), evidenceReference: 'Profile PDF',
    }), 201);
  }
  ok(await ops('PATCH', `/workers/${w.id}`, { emergencyContactName: 'Sam', emergencyContactPhone: '07700900001', payrollStatus: 'ACTIVE', roles: ['Waiting staff'], defaultPayRate: 13 }));
  ok(await ops('POST', `/workers/${w.id}/documents/pack`, {}), 201);
  const agreement = await prisma.workerDocument.findFirstOrThrow({ where: { userId: w.id, type: 'ZERO_HOURS_AGREEMENT', status: 'ISSUED' } });
  ok(await ops('POST', `/documents/${agreement.id}/accept`, { acceptedName: 'Typed Name', method: 'Signed copy emailed back' }));
  return w as { id: string };
}

async function clientOnTerms() {
  n += 1;
  const c = ok(await ops('POST', '/clients', { companyName: 'Acme Events Ltd', contactName: 'Jo Bloggs', email: `client${n}@example.com`, clientType: 'BUSINESS_HIRER', industry: 'Corporate events' }), 201);
  ok(await ops('POST', '/commercial-terms/review', { confirm: true }));
  const issued = ok(await ops('POST', `/clients/${c.id}/terms/issue`, {}), 201);
  ok(await ops('POST', `/client-terms/${issued.document.id}/accept`, {
    legalBusinessName: 'Acme Events Ltd', acceptedByName: 'Jo Bloggs', typedName: 'Jo Bloggs', method: 'Signed PDF by email', authorityConfirmed: true,
  }));
  return c as { id: string };
}

async function booking(clientId: string, date: string, quantity = 2) {
  const b = ok(await ops('POST', '/bookings', {
    clientId, status: 'CONFIRMED', eventType: 'Gala dinner', venue: 'The Hall', address: '1 Hall St, London',
    eventDate: date, startTime: '12:00', expectedFinish: '18:00',
    requirement: { role: 'Waiting staff', quantity, clientChargeRate: 20, workerPayRate: 13.5, minimumHours: 4 },
  }), 201);
  return { bookingId: b.id as string, requirementId: b.requirements[0].id as string };
}

/** Vetted, as Admin > Jobs requires before confirming: their CV application marked HIRED. */
async function vetted(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { applicant: true } });
  assert.ok(user.applicant, 'an Ops worker has an applicant record');
  await prisma.application.create({ data: { applicantId: user.applicant!.id, status: 'HIRED', cvKey: 'test/cv.pdf' } });
}

const listingOf = (jobId: string) => prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { days: { include: { assignments: true }, orderBy: { date: 'asc' } } } });

// ── Tests ──────────────────────────────────────────────────────────────────

test('a role on a run is posted as one draft listing that follows Ops', async () => {
  const client = await clientOnTerms();
  const day1 = inDays(7);
  const b = await booking(client.id, day1, 2);
  // Repeat it a week later too: two days of one run.
  ok(await ops('POST', `/bookings/${b.bookingId}/repeat`, { weekdays: [new Date(`${day1}T12:00:00Z`).getUTCDay() || 7], endsOn: inDays(14) }), 201);
  const run = await prisma.opsBooking.findMany({ where: { seriesId: { not: null } }, orderBy: { eventDate: 'asc' }, include: { requirements: true } });
  assert.equal(run.length, 2);

  const posted = ok(await ops('POST', `/requirements/${b.requirementId}/post-to-app`, {}), 201);
  assert.equal(posted.created, true);
  assert.equal(posted.days, 2);
  const again = ok(await ops('POST', `/requirements/${run[1].requirements[0].id}/post-to-app`, {}));
  assert.equal(again.jobId, posted.jobId, 'the run has one listing');

  let job = await listingOf(posted.jobId);
  assert.equal(job.opsSynced, true);
  assert.equal(job.status, 'DRAFT');
  assert.equal(job.days.length, 2);
  assert.equal(Number(job.payRate), 13.5, 'the app shows the pay Ops pays');
  assert.equal(job.shiftStart, '12:00');
  assert.equal(job.staffNeeded, 2);

  // Ops changes: the time on day 1 and the headcount on day 2.
  ok(await ops('PATCH', `/bookings/${run[0].id}`, { startTime: '11:00' }));
  ok(await ops('PATCH', `/requirements/${run[1].requirements[0].id}`, { quantity: 4 }));
  // Ops' sync runs after the response; a read in Admin > Jobs brings it up to date too.
  ok(await admin('GET', '/api/v1/jobs/admin/all'));
  job = await listingOf(posted.jobId);
  assert.equal(job.shiftStart, '11:00');
  assert.deepEqual(job.days.map((d) => d.staffNeeded), [2, 4]);

  // Admin cannot change what Ops owns; it can change what workers read.
  ok(await admin('PATCH', `/api/v1/jobs/${posted.jobId}`, { payRate: 25, venue: 'Elsewhere', title: 'Waiting staff at a gala', description: 'Serve a three-course dinner.' }));
  job = await listingOf(posted.jobId);
  assert.equal(Number(job.payRate), 13.5);
  assert.equal(job.venue, 'The Hall');
  assert.equal(job.title, 'Waiting staff at a gala');

  // The listing's staffing screen: the Ops booking on each day; headcount writes back to Ops.
  const staffing = ok(await admin('GET', `/api/v1/jobs/admin/${posted.jobId}/days`));
  assert.equal(staffing.days[0].opsBookingId, run[0].id);
  ok(await admin('PUT', `/api/v1/jobs/admin/${posted.jobId}/days`, { days: [{ date: toKey(run[0].eventDate), staffNeeded: 3 }, { date: toKey(run[1].eventDate), staffNeeded: 4 }] }));
  assert.equal((await prisma.opsRequirement.findUniqueOrThrow({ where: { id: b.requirementId } })).quantity, 3);
});

const toKey = (d: Date) => d.toISOString().slice(0, 10);

test('people put on from Admin > Jobs, or confirmed applicants, go onto the Ops booking through its checks', async () => {
  const client = await clientOnTerms();
  const b = await booking(client.id, inDays(5));
  const posted = ok(await ops('POST', `/requirements/${b.requirementId}/post-to-app`, {}), 201);
  const ready = await worker('Ana');
  const noRtw = await worker('Ben', { rtw: false });

  // Put on from the staffing screen: an accepted Ops shift, and the app day shows them.
  const days = ok(await admin('GET', `/api/v1/jobs/admin/${posted.jobId}/days`)).days;
  const added = ok(await admin('POST', `/api/v1/jobs/admin/${posted.jobId}/days/${days[0].id}/assignments`, { userId: ready.id }));
  assert.equal(added.days[0].staffAssigned, 1);
  const shift = await prisma.booking.findFirstOrThrow({ where: { opsBookingId: b.bookingId, staffId: ready.id } });
  assert.equal(shift.status, 'CONFIRMED');
  let job = await listingOf(posted.jobId);
  assert.deepEqual(job.days[0].assignments.map((a) => a.userId), [ready.id]);

  // Ops refuses someone without right to work, and says why.
  const refused = await admin('POST', `/api/v1/jobs/admin/${posted.jobId}/days/${days[0].id}/assignments`, { userId: noRtw.id });
  assert.equal(refused.statusCode, 409);
  assert.match(refused.body.error, /right to work/i);

  // An applicant confirmed who is already on another booking at that time:
  // the confirmation stands; Ops' refusal comes back as the warning.
  const cal = await worker('Cal');
  await vetted(cal.id);
  const other = await booking(client.id, inDays(5), 1);
  ok(await ops('POST', `/bookings/${other.bookingId}/assignments`, { requirementId: other.requirementId, workerId: cal.id, status: 'CONFIRMED' }), 201);
  const application = await prisma.jobApplication.create({ data: { jobId: posted.jobId, userId: cal.id } });
  const confirmed = ok(await admin('PATCH', `/api/v1/job-applications/${application.id}/status`, { status: 'CONFIRMED', notifyApplicant: false }));
  assert.equal(confirmed.status, 'CONFIRMED');
  assert.match(confirmed.crewWarning, /Ops would not put them on/);
  assert.equal(await prisma.booking.count({ where: { opsBookingId: b.bookingId, staffId: cal.id } }), 0);

  // Only offered in Ops (not yet accepted): on the staffing screen as offered,
  // not counted, and not shown in the app as booked.
  const dee = await worker('Dee');
  ok(await ops('POST', `/bookings/${b.bookingId}/assignments`, { requirementId: b.requirementId, workerId: dee.id, status: 'PENDING' }), 201);
  const offered = ok(await admin('GET', `/api/v1/jobs/admin/${posted.jobId}/days`)).days[0];
  assert.equal(offered.staffAssigned, 1);
  assert.ok(offered.assignments.some((a: any) => a.userId === dee.id && /offered/.test(a.name)));
  assert.ok(!(await listingOf(posted.jobId)).days[0].assignments.some((a) => a.userId === dee.id));

  // Taken off from Admin > Jobs: the Ops shift is cancelled, the app day empties.
  ok(await admin('DELETE', `/api/v1/jobs/admin/${posted.jobId}/days/${days[0].id}/assignments/${ready.id}`));
  assert.equal((await prisma.booking.findUniqueOrThrow({ where: { id: shift.id } })).status, 'CANCELLED');
  job = await listingOf(posted.jobId);
  assert.equal(job.days[0].assignments.length, 0);

  // A ready applicant confirmed goes straight onto the booking, accepted.
  await vetted(ready.id);
  const app2 = await prisma.jobApplication.create({ data: { jobId: posted.jobId, userId: ready.id } });
  const ok2 = ok(await admin('PATCH', `/api/v1/job-applications/${app2.id}/status`, { status: 'CONFIRMED', notifyApplicant: false }));
  assert.equal(ok2.crewWarning, null);
  assert.equal(await prisma.booking.count({ where: { opsBookingId: b.bookingId, staffId: ready.id, status: 'CONFIRMED' } }), 1);
});

test('a published Ops listing is in the app for a worker with a mobile token, and closes when the booking is cancelled', async () => {
  const client = await clientOnTerms();
  const b = await booking(client.id, inDays(3));
  const posted = ok(await ops('POST', `/requirements/${b.requirementId}/post-to-app`, {}), 201);
  ok(await admin('PATCH', `/api/v1/jobs/${posted.jobId}`, { status: 'OPEN', description: 'Serve a three-course dinner.' }));
  const ana = await worker('Ana');
  const token = workerToken(ana.id);

  const list = await inject(app, { method: 'GET', url: '/api/v1/mobile/jobs', headers: { authorization: `Bearer ${token}` } });
  assert.equal(list.statusCode, 200, JSON.stringify(list.body).slice(0, 400));
  assert.ok(JSON.stringify(list.body).includes(posted.jobId), 'the worker sees the listing');

  ok(await ops('PATCH', `/bookings/${b.bookingId}`, { status: 'CANCELLED' }));
  ok(await admin('GET', '/api/v1/jobs/admin/all'));
  assert.equal((await listingOf(posted.jobId)).status, 'CLOSED', 'nothing left to work: off the app');
});

test('a listing that followed the Scheduling board moves onto the Ops booking it was brought across as', async () => {
  // The board, as boardImport.test.ts makes it, with a listing following it.
  const listing = await prisma.job.create({
    data: { title: 'Kitchen porters', description: 'x', location: 'The Hall', roleId: (await prisma.role.findFirstOrThrow()).id, type: 'INTERNAL', status: 'OPEN', schedSynced: true },
  });
  const sc = await prisma.schedClient.create({ data: { name: 'Harbour Kitchens' } });
  const sj = await prisma.schedJob.create({
    data: { reference: 'J-0001', clientId: sc.id, title: 'Kitchen porters', venueName: 'The Hall', date: new Date(`${inDays(4)}T00:00:00Z`), startTime: '09:00', endTime: '17:00', staffNeeded: 2, roleNeeded: 'Kitchen porter', chargeRate: '18.50', appJobId: listing.id },
  });

  const early = ok(await ops('POST', '/legacy-import/board/listings', { commit: false }));
  assert.equal(early.ready.length, 0);
  assert.equal(early.waiting.length, 1, 'waits until the board is brought across');

  ok(await ops('POST', '/legacy-import/board', { commit: true }));
  const plan = ok(await ops('POST', '/legacy-import/board/listings', { commit: false }));
  assert.equal(plan.ready.length, 1);
  assert.equal((await prisma.job.findUniqueOrThrow({ where: { id: listing.id } })).schedSynced, true, 'a preview writes nothing');

  ok(await ops('POST', '/legacy-import/board/listings', { commit: true }));
  const moved = await listingOf(listing.id);
  assert.equal(moved.schedSynced, false);
  assert.equal(moved.opsSynced, true);
  assert.equal(moved.shiftStart, '09:00');
  assert.equal(moved.days.length, 1);
  const bookingId = (await prisma.opsLegacyImport.findFirstOrThrow({ where: { entity: 'Job', legacyId: sj.id } })).newId;
  assert.equal(await prisma.opsRequirement.count({ where: { opsBookingId: bookingId, appJobId: listing.id } }), 1);
});
