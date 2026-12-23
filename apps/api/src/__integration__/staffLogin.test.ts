/**
 * Staff logins on the website, against a real database: Ops invites a worker,
 * the worker chooses a password through the one-time link, signs in with a
 * session cookie, and keeps their own details up to date.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import bcrypt from 'bcrypt';

import { prisma, resetDatabase, disconnect, csrfHeaders, inject } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ADMIN_TEST_SESSION_ID } = require('../testing/csrf');

const onError = (err: any, _req: any, res: any, _next: any) => res.status(500).json({ ok: false, error: String(err?.message ?? err) });

/** Ops, with the admin session supplied directly (as the other Ops tests do). */
function createAdminApp() {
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
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  app.use('/api/v1/applications', require('../routes/applications').default);
  app.use(onError);
  return app;
}

/** The worker's side: real sessions and the site's vergo.sid cookie, in memory. */
function createUserApp() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const userAuth = require('../routes/userAuth').default;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const session = require('express-session');
  const app = express();
  app.use(express.json());
  app.use(session({ name: 'vergo.sid', secret: 'staff-login-test-secret', resave: false, saveUninitialized: false, cookie: { httpOnly: true, sameSite: 'strict' } }));
  // Mounted as index.ts mounts them: the staff routes ahead of the user router.
  app.use('/api/v1/user/shifts', require('../routes/mobileShifts').default);
  app.use('/api/v1/user/documents', require('../routes/mobileDocuments').default);
  app.use('/api/v1/user/readiness', require('../routes/staffReadiness').default);
  app.use('/api/v1/user', userAuth);
  app.use('/api/v1/web', require('../routes/webAuth').default);
  app.use(onError);
  return app;
}

/** Any URL on the worker's side, on their session cookie. */
const asWorker = (method: string, url: string, body: unknown, cookie: string) =>
  inject(userApp, { method, url, headers: { cookie }, body });

const adminApp = createAdminApp();
const userApp = createUserApp();
const admin = (method: string, url: string, body?: unknown) =>
  inject(adminApp, { method, url: `/api/v1/ops${url}`, headers: { ...csrfHeaders() }, body });
const asUser = (method: string, url: string, body?: unknown, cookie?: string) =>
  inject(userApp, { method, url: `/api/v1/user${url}`, headers: cookie ? { cookie } : {}, body });

function sessionCookie(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
  const found = list.find((c: string) => c.startsWith('vergo.sid='));
  assert.ok(found, 'login sets the vergo.sid cookie');
  return found!.split(';')[0];
}

function tokenFrom(path: string): string {
  const token = new URL(path, 'http://x').searchParams.get('token');
  assert.ok(token && /^[a-f0-9]{64}$/.test(token), 'the link carries a 64-character token');
  return token!;
}

test.before(async () => { await resetDatabase(); });
test.after(async () => { await disconnect(); });

test('an Ops worker is invited, sets a password, signs in and updates their own details', async () => {
  const created = await admin('POST', '/workers', { email: 'sam.staff@example.com', firstName: 'Sam', lastName: 'Staff' });
  assert.equal(created.statusCode, 201, created.raw);
  const workerId = created.body.data.id;

  // Added in Ops, nobody knows the password: no way in yet.
  const before = await asUser('POST', '/login', { email: 'sam.staff@example.com', password: 'anything-at-all' });
  assert.equal(before.statusCode, 401);

  // No email key in tests, so the invite hands back the link to pass on.
  const first = await admin('POST', `/workers/${workerId}/login-invite`);
  assert.equal(first.statusCode, 200, first.raw);
  assert.equal(first.body.data.emailSent, false);
  assert.match(first.body.data.path, /^\/staff\/set-password\?token=[a-f0-9]{64}&invite=1$/);
  const staleToken = tokenFrom(first.body.data.path);

  // Sending again replaces the link: only the newest one works.
  const second = await admin('POST', `/workers/${workerId}/login-invite`);
  const token = tokenFrom(second.body.data.path);
  assert.notEqual(token, staleToken);
  const stale = await asUser('POST', '/reset-password', { token: staleToken, password: 'Chosen-Pass-1' });
  assert.equal(stale.statusCode, 400);

  const audit = await prisma.auditLog.findMany({ where: { entityId: workerId, action: 'STAFF_LOGIN_INVITE_SENT' } });
  assert.equal(audit.length, 2, 'each invite is in the audit log');

  const set = await asUser('POST', '/reset-password', { token, password: 'Chosen-Pass-1' });
  assert.equal(set.statusCode, 200, set.raw);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: workerId } });
  assert.equal(user.emailVerified, true, 'using the emailed link proves the address');
  assert.equal(user.resetToken, null);

  const reused = await asUser('POST', '/reset-password', { token, password: 'Another-Pass-2' });
  assert.equal(reused.statusCode, 400, 'the link works once');

  const login = await asUser('POST', '/login', { email: 'sam.staff@example.com', password: 'Chosen-Pass-1' });
  assert.equal(login.statusCode, 200, login.raw);
  const cookie = sessionCookie(login);

  const profile = await asUser('GET', '/profile', undefined, cookie);
  assert.equal(profile.statusCode, 200);
  assert.equal(profile.body.data.isStaff, true);
  assert.equal(profile.body.data.email, 'sam.staff@example.com');
  assert.deepEqual(profile.body.data.roles, [], 'no roles on record and no application yet');
  assert.ok(profile.body.data.roleOptions.includes('Waiting staff'));

  // Ops gave them a role the website doesn't offer; it must survive their edits.
  // (Not Supervisor: since 23 Dec 2026 that is the Event supervisors box, owner's review.)
  await prisma.workerProfile.update({ where: { userId: workerId }, data: { roles: ['Waiting staff', 'Driver'] } });

  const saved = await asUser('PUT', '/profile', {
    phone: '07700900456', postcode: 'E1 6AN', roles: ['Runners', 'Bar staff'],
    emergencyContactName: 'Jo Staff', emergencyContactPhone: '07700900789',
  }, cookie);
  assert.equal(saved.statusCode, 200, saved.raw);
  assert.equal(saved.body.data.emergencyContactName, 'Jo Staff');
  assert.deepEqual(saved.body.data.roles, ['Bar staff', 'Runners', 'Driver'], 'ticked roles in page order, Ops-only roles kept');

  const notARole = await asUser('PUT', '/profile', { roles: ['Astronaut'] }, cookie);
  assert.equal(notARole.statusCode, 400);

  // What they saved is what Ops sees.
  const inOps = await admin('GET', `/workers/${workerId}`);
  assert.deepEqual(inOps.body.data.roles, ['Bar staff', 'Runners', 'Driver']);
  assert.equal(inOps.body.data.emergencyContactName, 'Jo Staff');
  assert.equal(inOps.body.data.emergencyContactPhone, '07700900789');
  assert.equal(inOps.body.data.phone, '07700900456');

  const changed = await asUser('PUT', '/change-password', { currentPassword: 'Chosen-Pass-1', newPassword: 'Newer-Pass-3' }, cookie);
  assert.equal(changed.statusCode, 200, changed.raw);

  const out = await asUser('POST', '/logout', undefined, cookie);
  assert.equal(out.statusCode, 200);
  const after = await asUser('GET', '/profile', undefined, cookie);
  assert.equal(after.statusCode, 401, 'logged out means logged out');
});

test('someone with a login but no staff record cannot make themselves staff through their profile', async () => {

  const user = await prisma.user.create({
    data: {
      email: 'app.only@example.com', firstName: 'App', lastName: 'Only', userType: 'JOB_SEEKER',
      passwordHash: await bcrypt.hash('App-Only-Pass-1', 4), emailVerified: true,
    },
  });
  const login = await asUser('POST', '/login', { email: 'app.only@example.com', password: 'App-Only-Pass-1' });
  assert.equal(login.statusCode, 200, login.raw);
  const cookie = sessionCookie(login);

  const saved = await asUser('PUT', '/profile', { emergencyContactName: 'Someone', emergencyContactPhone: '07700900000' }, cookie);
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.body.data.isStaff, false);
  assert.equal(await prisma.workerProfile.count({ where: { userId: user.id } }), 0, 'no WorkerProfile, so not on the Ops staff list');
});

test('an invite needs a worker that exists', async () => {
  const missing = await admin('POST', '/workers/not-a-worker/login-invite');
  assert.equal(missing.statusCode, 404);
});

test('the login link Ops copies signs the worker in to their profile, choosing a password or keeping theirs', async () => {
  const created = await admin('POST', '/workers', { email: 'lee.link@example.com', firstName: 'Lee', lastName: 'Link' });
  assert.equal(created.statusCode, 201, created.raw);
  const workerId = created.body.data.id;

  // Copied, not emailed: the link comes back to pass on, and the audit says so.
  const copied = await admin('POST', `/workers/${workerId}/login-invite`, { send: 'copy' });
  assert.equal(copied.statusCode, 200, copied.raw);
  assert.equal(copied.body.data.emailSent, false);
  assert.equal(copied.body.data.emailError, undefined, 'nothing was attempted, so nothing failed');
  assert.equal(copied.body.data.sentTo, 'lee.link@example.com');
  const token = tokenFrom(copied.body.data.path);
  assert.equal(await prisma.auditLog.count({ where: { entityId: workerId, action: 'STAFF_LOGIN_LINK_COPIED' } }), 1);
  assert.equal((await admin('POST', `/workers/${workerId}/login-invite`, { send: 'post' })).statusCode, 400);

  // The page checks the link, greets them and shows the address they log in
  // with (sent by WhatsApp, the page may be the only place they see it).
  // No password yet, so none to keep.
  const check = await asUser('POST', '/set-password/check', { token });
  assert.equal(check.statusCode, 200, check.raw);
  assert.equal(check.body.firstName, 'Lee');
  assert.equal(check.body.email, 'lee.link@example.com');
  assert.equal(check.body.hasPassword, false);

  // A form on another site can only post form-encoded or plain text: refused
  // before the link is looked at, so it can't sign a visitor in as anyone.
  for (const url of ['/set-password/check', '/set-password/sign-in']) {
    const forged = await inject(userApp, { method: 'POST', url: `/api/v1/user${url}`, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `token=${token}` });
    assert.equal(forged.statusCode, 415, `${url} takes JSON only`);
  }
  const keepNothing = await asUser('POST', '/set-password/sign-in', { token });
  assert.equal(keepNothing.statusCode, 400);
  assert.equal(keepNothing.body.code, 'PASSWORD_NEEDED');
  const bad = await asUser('POST', '/set-password/check', { token: 'f'.repeat(64) });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.body.code, 'LINK_EXPIRED');

  // Choosing a password signs them straight in: no second trip through the login page.
  const set = await asUser('POST', '/reset-password', { token, password: 'Lee-Pass-1', signIn: true, remember: true });
  assert.equal(set.statusCode, 200, set.raw);
  assert.equal(set.body.signedIn, true);
  const cookie = sessionCookie(set);
  const profile = await asUser('GET', '/profile', undefined, cookie);
  assert.equal(profile.statusCode, 200, profile.raw);
  assert.equal(profile.body.data.email, 'lee.link@example.com');
  assert.equal((await asUser('POST', '/set-password/check', { token })).statusCode, 400, 'the link is used up');

  // Signed in before, so the next link offers to keep the password.
  const again = await admin('POST', `/workers/${workerId}/login-invite`, { send: 'copy' });
  const second = tokenFrom(again.body.data.path);
  assert.equal((await asUser('POST', '/set-password/check', { token: second })).body.hasPassword, true);
  const kept = await asUser('POST', '/set-password/sign-in', { token: second, remember: false });
  assert.equal(kept.statusCode, 200, kept.raw);
  assert.equal(kept.body.signedIn, true);
  assert.equal((await asUser('GET', '/profile', undefined, sessionCookie(kept))).statusCode, 200);
  assert.equal((await asUser('POST', '/set-password/sign-in', { token: second })).statusCode, 400, 'it works once');
  const user = await prisma.user.findUniqueOrThrow({ where: { id: workerId } });
  assert.equal(user.resetToken, null);
  assert.ok(await bcrypt.compare('Lee-Pass-1', user.passwordHash!), 'keeping it means keeping it');
  // Keeping the password leaves their other sessions alone; changing it ended them.
  assert.equal((await asUser('GET', '/profile', undefined, cookie)).statusCode, 200);

  // Told to change it (a roster welcome replaces the password with a temporary
  // one): signed in before or not, there is nothing of theirs to keep.
  await prisma.user.update({ where: { id: workerId }, data: { mustChangePassword: true } });
  const third = tokenFrom((await admin('POST', `/workers/${workerId}/login-invite`, { send: 'copy' })).body.data.path);
  assert.equal((await asUser('POST', '/set-password/check', { token: third })).body.hasPassword, false);
  const mustChange = await asUser('POST', '/set-password/sign-in', { token: third });
  assert.equal(mustChange.statusCode, 400);
  assert.equal(mustChange.body.code, 'PASSWORD_NEEDED');
});

test('Admin makes a login link from the address someone logs in with, and can email the same link after copying it', async () => {
  const created = await admin('POST', '/workers', { email: 'kit.lookup@example.com', firstName: 'Kit', lastName: 'Lookup' });
  assert.equal(created.statusCode, 201, created.raw);
  const workerId = created.body.data.id;

  // Typed as people type them: capitals and spaces are fine.
  const made = await admin('POST', '/login-links', { email: '  Kit.Lookup@Example.com ', send: 'copy' });
  assert.equal(made.statusCode, 200, made.raw);
  assert.equal(made.body.data.userId, workerId);
  assert.equal(made.body.data.name, 'Kit Lookup');
  assert.equal(made.body.data.sentTo, 'kit.lookup@example.com');
  assert.equal(made.body.data.hasPassword, false);
  assert.equal(made.body.data.isWorker, true);
  assert.equal(made.body.data.emailSent, false);
  const token = tokenFrom(made.body.data.path);
  assert.equal(await prisma.auditLog.count({ where: { entityId: workerId, action: 'STAFF_LOGIN_LINK_COPIED' } }), 1);

  // Then emailed too: the same link, so the copy already passed on keeps working.
  // (No email key in tests, so the send itself fails and says why.)
  const emailed = await admin('POST', '/login-links/send', { userId: workerId, token });
  assert.equal(emailed.statusCode, 200, emailed.raw);
  assert.equal(emailed.body.data.emailSent, false);
  assert.ok(emailed.body.data.emailError);
  assert.equal(emailed.body.data.sentTo, 'kit.lookup@example.com');
  assert.equal((await asUser('POST', '/set-password/check', { token })).statusCode, 200, 'emailing it did not replace it');
  const sentAudit = await prisma.auditLog.findFirst({ where: { entityId: workerId, action: 'STAFF_LOGIN_INVITE_SENT' } });
  assert.equal((sentAudit?.newValue as any)?.linkAlreadyMade, true);

  // By account (a People > Staff row), the same; and it replaces the copied link,
  // which can then no longer be emailed.
  const byId = await admin('POST', '/login-links', { userId: workerId, send: 'copy' });
  assert.equal(byId.statusCode, 200, byId.raw);
  const replaced = await admin('POST', '/login-links/send', { userId: workerId, token });
  assert.equal(replaced.statusCode, 409);
  assert.equal(replaced.body.code, 'LINK_GONE');
  assert.equal((await asUser('POST', '/set-password/check', { token })).statusCode, 400, 'only the newest link works');

  // An expired link can't be emailed either.
  const newest = tokenFrom(byId.body.data.path);
  await prisma.user.update({ where: { id: workerId }, data: { resetTokenExp: new Date(Date.now() - 1000) } });
  assert.equal((await admin('POST', '/login-links/send', { userId: workerId, token: newest })).statusCode, 409);

  // Nobody with that address, or a client's: no staff link.
  const nobody = await admin('POST', '/login-links', { email: 'nobody.here@example.com', send: 'copy' });
  assert.equal(nobody.statusCode, 404);
  assert.equal(nobody.body.code, 'NO_LOGIN');
  await prisma.user.create({ data: { email: 'client.person@example.com', firstName: 'Cli', lastName: 'Ent', userType: 'CLIENT', passwordHash: 'x' } });
  assert.equal((await admin('POST', '/login-links', { email: 'client.person@example.com', send: 'copy' })).statusCode, 404);
  assert.equal((await admin('POST', '/login-links', { send: 'copy' })).statusCode, 400, 'an address or an account is needed');
  assert.equal((await admin('POST', '/login-links', { email: 'not-an-email', send: 'copy' })).statusCode, 400);
});

test('a hired applicant sent their roster login lands on the Ops staff list with the roles they applied for', async () => {
  // Applicants survive resetDatabase, so a fixed address would collide with an earlier run.
  const ROWAN = `rowan.hired.${Date.now()}@example.com`;
  const waiting = await prisma.role.upsert({ where: { name: 'Waiting staff' }, create: { name: 'Waiting staff' }, update: {} });
  const bar = await prisma.role.upsert({ where: { name: 'Bar staff' }, create: { name: 'Bar staff' }, update: {} });
  // What the apply form collects.
  const applicant = await prisma.applicant.create({
    data: {
      firstName: 'Rowan', lastName: 'Hired', email: ROWAN, phone: '07700900111',
      postcode: 'N1 9GU', availability: 'Weekends and weekday evenings', bio: 'Two years in a hotel bar.',
    },
  });
  const application = await prisma.application.create({
    data: {
      applicantId: applicant.id, cvKey: 'none', status: 'HIRED',
      roles: { create: [{ roleId: waiting.id, experienceLevel: 'Entry level' }, { roleId: bar.id, experienceLevel: '1-2 years' }] },
    },
  });

  // No email key in tests: the account and link are made, the send fails.
  const res = await inject(adminApp, { method: 'POST', url: `/api/v1/applications/${application.id}/roster-approval-email`, headers: { ...csrfHeaders() } });
  assert.equal(res.statusCode, 502, res.raw);

  const user = await prisma.user.findUniqueOrThrow({ where: { email: ROWAN }, include: { workerProfile: true } });
  assert.ok(user.workerProfile, 'a staff record was made');
  assert.deepEqual([...user.workerProfile!.roles].sort(), ['Bar staff', 'Waiting staff']);
  assert.ok(user.resetToken && user.resetTokenExp && user.resetTokenExp > new Date(Date.now() + 6 * 86400000), 'a 7-day set-password link is live');

  const workers = await admin('GET', '/workers?search=rowan');
  assert.equal(workers.statusCode, 200, workers.raw);
  assert.ok(JSON.stringify(workers.body.data).includes(ROWAN), 'they appear in Ops > Workers');

  // People > Staff shows their login, with the address it uses (its Login link button opens from it).
  const staffList = await inject(adminApp, { method: 'GET', url: `/api/v1/applications?group=staff&search=${encodeURIComponent(ROWAN)}`, headers: { ...csrfHeaders() } });
  assert.equal(staffList.statusCode, 200, staffList.raw);
  const row = staffList.body.applications.find((a: any) => a.id === application.id);
  assert.ok(row, 'the hired applicant is on People > Staff');
  assert.equal(row.account.userId, user.id);
  assert.equal(row.account.email, ROWAN);
  assert.equal(user.workerProfile!.availabilityNotes, 'Weekends and weekday evenings', 'Ops sees their availability straight away');

  // First sign-in (password set directly; the link flow has its own test above).
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash('Rowan-Pass-1', 4), mustChangePassword: false, resetToken: null, resetTokenExp: null } });
  const login = await asUser('POST', '/login', { email: ROWAN, password: 'Rowan-Pass-1' });
  assert.equal(login.statusCode, 200, login.raw);
  const cookie = sessionCookie(login);

  // Profile setup starts from everything they gave on the application, with no photo yet.
  const setup = await asUser('GET', '/profile', undefined, cookie);
  const p = setup.body.data;
  assert.equal(p.isStaff, true);
  assert.equal(p.profileImage, null, 'no photo yet, so the page is in setup mode');
  assert.equal(p.firstName, 'Rowan');
  assert.equal(p.phone, '07700900111');
  assert.equal(p.postcode, 'N1 9GU');
  assert.equal(p.experienceSummary, 'Two years in a hotel bar.');
  assert.equal(p.availability, 'Weekends and weekday evenings');
  assert.deepEqual([...p.roles].sort(), ['Bar staff', 'Waiting staff']);
  assert.deepEqual(p.roleExperience, { 'Waiting staff': 'Entry level', 'Bar staff': '1-2 years' });

  // Changing their availability updates what Ops sees.
  const saved = await asUser('PUT', '/profile', { availability: 'Weekends only' }, cookie);
  assert.equal(saved.statusCode, 200, saved.raw);
  assert.equal(saved.body.data.availability, 'Weekends only');
  assert.equal((await prisma.workerProfile.findUniqueOrThrow({ where: { userId: user.id } })).availabilityNotes, 'Weekends only');

  // Sending it again leaves their staff record alone.
  await prisma.workerProfile.update({ where: { userId: user.id }, data: { roles: ['Supervisor'] } });
  await inject(adminApp, { method: 'POST', url: `/api/v1/applications/${application.id}/roster-approval-email`, headers: { ...csrfHeaders() } });
  const again = await prisma.workerProfile.findUniqueOrThrow({ where: { userId: user.id } });
  assert.deepEqual(again.roles, ['Supervisor']);
});

test('a worker gets ready to work on the website: checklist, documents agreed and recorded as on the website, availability', async () => {
  const daysFromToday = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const created = await admin('POST', '/workers', { email: 'ready.worker@example.com', firstName: 'Remy', lastName: 'Ready', phone: '07700900555' });
  assert.equal(created.statusCode, 201, created.raw);
  const workerId = created.body.data.id;
  const rtw = await admin('POST', `/workers/${workerId}/rtw-checks`, {
    method: 'SHARE_CODE', performedOn: daysFromToday(-10), performedBy: 'Will', outcome: 'PASS', prescribedCheckConfirmed: true,
    validUntil: daysFromToday(300), followUpDue: daysFromToday(270), evidenceReference: 'Share code PDF',
  });
  assert.equal(rtw.statusCode, 201, rtw.raw);
  assert.equal((await admin('PATCH', `/workers/${workerId}`, { emergencyContactName: 'Sam', emergencyContactPhone: '07700900556', payrollStatus: 'ACTIVE' })).statusCode, 200);
  const pack = await admin('POST', `/workers/${workerId}/documents/pack`, {});
  assert.equal(pack.statusCode, 201, pack.raw);

  await prisma.user.update({ where: { id: workerId }, data: { passwordHash: await bcrypt.hash('Remy-Pass-1', 4), emailVerified: true } });
  const login = await asUser('POST', '/login', { email: 'ready.worker@example.com', password: 'Remy-Pass-1' });
  assert.equal(login.statusCode, 200, login.raw);
  const cookie = sessionCookie(login);

  // Before: photo and both documents are theirs to do; right to work and payroll are done.
  const before = await asWorker('GET', '/api/v1/user/readiness', undefined, cookie);
  assert.equal(before.statusCode, 200, before.raw);
  const state = (body: any) => Object.fromEntries(body.data.steps.map((s: any) => [s.key, s.state]));
  assert.equal(before.body.data.ready, false);
  assert.deepEqual(state(before.body), { photo: 'todo', phone: 'done', emergency: 'done', kid: 'todo', agreement: 'todo', rtw: 'done', payroll: 'done' });

  // A real 1x1 PNG: the avatar route decodes the bytes and refuses anything else.
  const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  assert.equal((await asWorker('POST', '/api/v1/user/profile/avatar', { dataUrl: photo }, cookie)).statusCode, 200);

  const docs = await asWorker('GET', '/api/v1/user/documents', undefined, cookie);
  assert.equal(docs.statusCode, 200, docs.raw);
  const { kid, agreement } = docs.body.data;
  const tooEarly = await asWorker('POST', `/api/v1/user/documents/agreement/${agreement.id}/accept`, { agree: true, address: '1 Test Street, London E1 1AA', typedName: 'Remy Ready' }, cookie);
  assert.equal(tooEarly.statusCode, 409, 'the KID is confirmed first');
  assert.equal((await asWorker('POST', `/api/v1/user/documents/kid/${kid.id}/acknowledge`, { acknowledged: true }, cookie)).statusCode, 200);
  const signed = await asWorker('POST', `/api/v1/user/documents/agreement/${agreement.id}/accept`, { agree: true, address: '1 Test Street, London E1 1AA', typedName: 'Remy Ready' }, cookie);
  assert.equal(signed.statusCode, 200, signed.raw);

  // The record says where it happened.
  const doc = await prisma.workerDocument.findUniqueOrThrow({ where: { id: agreement.id } });
  assert.equal(doc.status, 'ACCEPTED');
  assert.equal(doc.acceptedName, 'Remy Ready');
  assert.match(String(doc.acceptanceMethod), /on the VERGO website/);
  const audit = await prisma.auditLog.findMany({ where: { actor: { contains: 'Remy Ready' } } });
  assert.ok(audit.length > 0 && audit.every((a) => a.actor.includes('(worker, on the website)')), 'audit rows name the website');

  const after = await asWorker('GET', '/api/v1/user/readiness', undefined, cookie);
  assert.equal(after.body.data.ready, true, 'the same answer Ops gives: ready to book');
  assert.ok(after.body.data.steps.every((s: any) => s.state === 'done'));
  assert.equal((await admin('GET', `/workers/${workerId}`)).body.data.readiness.ready, true);

  // Availability: the status switch and a run of dates, both seen by Ops.
  const status = await asWorker('PUT', '/api/v1/user/profile', { availabilityStatus: 'LIMITED' }, cookie);
  assert.equal(status.statusCode, 200, status.raw);
  assert.equal(status.body.data.availabilityStatus, 'LIMITED');
  const u = await prisma.user.findUniqueOrThrow({ where: { id: workerId } });
  assert.equal(u.availabilityStatus, 'LIMITED');
  assert.equal(u.staffAvailable, false, 'the old switch follows, as in the app');
  const added = await asWorker('POST', '/api/v1/web/worker/availability', { dateFrom: daysFromToday(20), dateTo: daysFromToday(23), notes: 'Evenings only' }, cookie);
  assert.equal(added.statusCode, 201, added.raw);
  const listed = await asWorker('GET', '/api/v1/web/worker/availability', undefined, cookie);
  assert.equal(listed.body.data.length, 1);
  const inOps = await admin('GET', `/workers/${workerId}`);
  assert.equal(inOps.body.data.availabilityStatus, 'LIMITED');
  assert.ok(JSON.stringify(inOps.body.data.availabilityWindows ?? inOps.body.data).includes(daysFromToday(20)), 'Ops sees the dates');

  // Signed out, none of it is reachable.
  for (const url of ['/api/v1/user/readiness', '/api/v1/user/documents', '/api/v1/web/worker/availability']) {
    assert.equal((await inject(userApp, { method: 'GET', url })).statusCode, 401, url);
  }
});
