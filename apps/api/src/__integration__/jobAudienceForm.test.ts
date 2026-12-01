/**
 * Admin > Jobs: choosing who sees a job in the job form itself. POST and
 * PATCH /api/v1/jobs take `audience`, so a job for picked staff is never on
 * the open board, and the form lists staff before the job exists
 * (GET /api/v1/admin/matching/audience/staff). How invite-only jobs are hidden
 * and shown is covered in staffUpgrades.test.ts.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { prisma, resetDatabase, disconnect, inject, csrfHeaders, createWorker } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ADMIN_TEST_SESSION_ID } = require('../testing/csrf');

function createApp() {
  /* eslint-disable @typescript-eslint/no-var-requires */
  const jobs = require('../routes/jobs').default;
  const matching = require('../routes/adminMatching').default;
  const cookieParser = require('cookie-parser');
  /* eslint-enable @typescript-eslint/no-var-requires */
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use((req: any, _res: any, next: any) => {
    req.session = req.headers['x-test-as'] === 'admin'
      ? { id: ADMIN_TEST_SESSION_ID, username: 'will', isAdmin: true, adminLastActivity: Date.now(), adminLoginTime: Date.now() }
      : {};
    next();
  });
  app.use('/api/v1/jobs', jobs);
  app.use('/api/v1/admin/matching', matching);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ ok: false, error: String(err?.message ?? err) }));
  return app;
}

const app = createApp();
const admin = (method: string, url: string, body?: unknown) =>
  inject(app, { method, url, headers: { ...csrfHeaders(), 'x-test-as': 'admin' }, body });

function day(n: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date(Date.now() + n * 86400000));
}

async function publicTitles(): Promise<string[]> {
  const res = await inject(app, { method: 'GET', url: '/api/v1/jobs?limit=50' });
  assert.equal(res.statusCode, 200, res.raw.slice(0, 300));
  return (res.body.data?.jobs ?? res.body.jobs ?? []).map((j: any) => j.title);
}

test.beforeEach(async () => {
  await resetDatabase();
});

test.after(async () => {
  await disconnect();
});

test('a job posted for picked staff is invite-only from the start; an empty pick makes nothing', async () => {
  const role = await prisma.role.upsert({ where: { name: 'Waiting staff' }, create: { name: 'Waiting staff' }, update: {} });
  const ana = await createWorker({ firstName: 'Ana', lastName: 'Pick' });
  const bo = await createWorker({ firstName: 'Bo', lastName: 'Pick' });
  const cy = await createWorker({ firstName: 'Cy', lastName: 'Left' });
  for (const [w, roles] of [[ana, ['Bartender']], [bo, ['Waiting staff']], [cy, ['Chef']]] as const) {
    await prisma.workerProfile.create({ data: { userId: w.id, roles: [...roles] } });
  }

  // The form lists staff before the job exists, filtered as asked.
  const staff = await admin('GET', '/api/v1/admin/matching/audience/staff?search=Pick');
  assert.equal(staff.statusCode, 200, staff.raw.slice(0, 300));
  assert.deepEqual(staff.body.data.staff.map((s: any) => s.name), ['Ana Pick', 'Bo Pick']);
  assert.deepEqual(staff.body.data.roles, ['Bartender', 'Chef', 'Waiting staff']);
  assert.equal((await inject(app, { method: 'GET', url: '/api/v1/admin/matching/audience/staff' })).statusCode, 401);

  const job = {
    title: 'Private dinner', description: 'Serving at a private dinner party.', location: 'London', roleId: role.id,
    status: 'OPEN', eventDate: day(6), staffNeeded: 2,
  };

  const empty = await admin('POST', '/api/v1/jobs', { ...job, audience: { inviteOnly: true, userIds: [] } });
  assert.equal(empty.statusCode, 400);
  assert.equal(await prisma.job.count(), 0, 'nothing is made when nobody is picked');

  const made = await admin('POST', '/api/v1/jobs', { ...job, audience: { inviteOnly: true, userIds: [ana.id, bo.id], notify: false } });
  assert.equal(made.statusCode, 201, made.raw.slice(0, 500));
  assert.equal(made.body.data.inviteOnly, true);
  assert.equal(made.body.data.audience.invited, 2);
  const saved = await prisma.job.findUniqueOrThrow({ where: { id: made.body.data.id }, include: { invites: true } });
  assert.equal(saved.inviteOnly, true);
  assert.deepEqual(saved.invites.map((i) => i.userId).sort(), [ana.id, bo.id].sort());
  assert.ok(!(await publicTitles()).includes('Private dinner'), 'not on the open board');

  // A plain post is for everyone, as before.
  const open = await admin('POST', '/api/v1/jobs', { ...job, title: 'Open dinner' });
  assert.equal(open.statusCode, 201);
  assert.equal(open.body.data.inviteOnly, false);
  assert.ok((await publicTitles()).includes('Open dinner'));

  // Editing: drop Bo, add Cy; then show it to everyone. Without audience, an edit leaves it alone.
  const id = made.body.data.id;
  const swap = await admin('PATCH', `/api/v1/jobs/${id}`, { audience: { inviteOnly: true, userIds: [ana.id, cy.id], notify: false } });
  assert.equal(swap.statusCode, 200, swap.raw.slice(0, 500));
  assert.deepEqual(swap.body.data.audience, { inviteOnly: true, added: 1, removed: 1, emailed: 0, invited: 2 });
  assert.equal((await admin('PATCH', `/api/v1/jobs/${id}`, { description: 'Serving at a private dinner party, eight guests.' })).statusCode, 200);
  assert.equal((await prisma.job.findUniqueOrThrow({ where: { id } })).inviteOnly, true, 'an edit without audience keeps it');
  assert.equal((await admin('PATCH', `/api/v1/jobs/${id}`, { audience: { inviteOnly: true, userIds: [] } })).statusCode, 400);

  const everyone = await admin('PATCH', `/api/v1/jobs/${id}`, { audience: { inviteOnly: false, userIds: [ana.id, cy.id] } });
  assert.equal(everyone.statusCode, 200);
  assert.ok((await publicTitles()).includes('Private dinner'));
  assert.equal((await prisma.job.findUniqueOrThrow({ where: { id } })).status, 'OPEN', 'edits that leave status out keep it');
});
