/**
 * The job board shows only jobs VERGO has approved and that are not over.
 *
 * Over: the last day (end date, else event date) is before today in London,
 * or the closing date has passed. Approved: a client asking to publish from
 * the client app goes into the approval queue (PENDING), the same as a website
 * submission, and only Admin > Jobs > Approve puts it on the board. Changing
 * what workers read on a live job sends it back for approval.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { prisma, resetDatabase, disconnect, inject, csrfHeaders, createClient, createWorker, clientToken, workerToken } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ADMIN_TEST_SESSION_ID } = require('../testing/csrf');

function createApp() {
  /* eslint-disable @typescript-eslint/no-var-requires */
  const jobs = require('../routes/jobs').default;
  const mobileJobs = require('../routes/mobileJobs').default;
  const mobileJobApplications = require('../routes/mobileJobApplications').default;
  const mobileClient = require('../routes/mobileClient').default;
  const cookieParser = require('cookie-parser');
  /* eslint-enable @typescript-eslint/no-var-requires */
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use((req: any, _res: any, next: any) => {
    req.session = req.headers['x-test-as'] === 'admin' ? { id: ADMIN_TEST_SESSION_ID, username: 'will', isAdmin: true } : {};
    next();
  });
  app.use('/api/v1/jobs', jobs);
  app.use('/api/v1/mobile/jobs', mobileJobs);
  app.use('/api/v1/mobile/job-applications', mobileJobApplications);
  app.use('/api/v1/client/mobile', mobileClient);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ ok: false, error: String(err?.message ?? err) }));
  return app;
}

const app = createApp();

/** Midnight UTC of the London date n days from today: how job dates are stored. */
function day(n: number): Date {
  const key = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date(Date.now() + n * 86400000));
  return new Date(`${key}T00:00:00.000Z`);
}

async function role() {
  return prisma.role.upsert({ where: { name: 'Waiting staff' }, create: { name: 'Waiting staff' }, update: {} });
}

async function boardTitles(): Promise<string[]> {
  const res = await inject(app, { method: 'GET', url: '/api/v1/jobs?limit=50' });
  assert.equal(res.statusCode, 200, res.raw.slice(0, 300));
  const jobs = res.body.data?.jobs ?? res.body.jobs ?? res.body.data;
  return jobs.map((j: any) => j.title).sort();
}

test.beforeEach(async () => {
  await resetDatabase();
});

test.after(async () => {
  await disconnect();
});

test('a job leaves the board once it is over, and cannot be applied to', async () => {
  const r = await role();
  const make = (title: string, extra: Record<string, unknown>) =>
    prisma.job.create({ data: { title, description: 'Serve drinks', location: 'London', roleId: r.id, status: 'OPEN', ...extra } });
  const past = await make('Memorial service (last week)', { eventDate: day(-6) });
  await make('Today', { eventDate: day(0) });
  await make('Next week', { eventDate: day(5) });
  await make('Three-day run, still on', { eventDate: day(-2), eventEndDate: day(1) });
  await make('Three-day run, finished', { eventDate: day(-5), eventEndDate: day(-1) });
  await make('Closing date passed', { eventDate: day(5), closingDate: day(-1) });
  await make('No dates yet', {});

  const expected = ['Next week', 'No dates yet', 'Three-day run, still on', 'Today'];
  assert.deepEqual(await boardTitles(), expected);

  const worker = await createWorker();
  const token = workerToken(worker.id);
  const mobile = await inject(app, { method: 'GET', url: '/api/v1/mobile/jobs?limit=50', headers: { authorization: `Bearer ${token}` } });
  assert.equal(mobile.statusCode, 200, mobile.raw.slice(0, 300));
  const mobileJobs = mobile.body.data?.jobs ?? mobile.body.data;
  assert.deepEqual(mobileJobs.map((j: any) => j.title).sort(), expected);

  const apply = await inject(app, { method: 'POST', url: '/api/v1/mobile/job-applications', headers: { authorization: `Bearer ${token}` }, body: { jobId: past.id } });
  assert.equal(apply.statusCode, 400);
  assert.match(apply.body.error, /no longer accepting/);
  assert.equal(await prisma.jobApplication.count(), 0);
});

test('a client cannot publish from the client app: it waits for approval in Admin > Jobs', async () => {
  const r = await role();
  const client = await createClient({ companyName: 'Nicola Events' });
  const asClient = (method: string, url: string, body?: unknown) =>
    inject(app, { method, url: `/api/v1/client/mobile${url}`, headers: { authorization: `Bearer ${clientToken(client.id)}` }, body });
  const job = { title: 'Memorial service', description: 'Four waiters and one on drinks', location: 'Notting Hill', roleId: r.id, eventDate: day(4).toISOString(), payRate: 14.5 };

  const created = await asClient('POST', '/jobs', { ...job, status: 'OPEN' });
  assert.equal(created.statusCode, 201, created.raw.slice(0, 300));
  assert.equal(created.body.data.status, 'PENDING');
  assert.equal(created.body.data.publishedAt, null);
  assert.deepEqual(await boardTitles(), [], 'not on the board before approval');

  // A draft asked to go live goes to the queue too.
  const draft = await asClient('POST', '/jobs', { ...job, title: 'Gala dinner' });
  assert.equal(draft.body.data.status, 'DRAFT');
  const pushed = await asClient('PUT', `/jobs/${draft.body.data.id}`, { status: 'OPEN' });
  assert.equal(pushed.statusCode, 200, pushed.raw.slice(0, 300));
  assert.equal(pushed.body.data.status, 'PENDING');

  // Approval is what publishes it.
  const approve = await inject(app, { method: 'POST', url: `/api/v1/jobs/${created.body.data.id}/approve`, headers: { ...csrfHeaders(), 'x-test-as': 'admin' } });
  assert.equal(approve.statusCode, 200, approve.raw.slice(0, 300));
  assert.deepEqual(await boardTitles(), ['Memorial service']);

  // Changing what workers read sends it back for approval and off the board.
  const edited = await asClient('PUT', `/jobs/${created.body.data.id}`, { payRate: 30 });
  assert.equal(edited.body.data.status, 'PENDING');
  assert.deepEqual(await boardTitles(), []);

  // Closing their own job is still theirs to do.
  const closed = await asClient('POST', `/jobs/${draft.body.data.id}/close`);
  assert.equal(closed.statusCode, 200, closed.raw.slice(0, 300));
  assert.equal((await prisma.job.findUniqueOrThrow({ where: { id: draft.body.data.id } })).status, 'CLOSED');
});
