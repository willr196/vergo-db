/**
 * Staff training against a real database: the website (staff session) and
 * the app (bearer token) take the same courses; answers are marked on the
 * server and only come back after a pass; the office sees who passed what.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import bcrypt from 'bcrypt';

import { prisma, resetDatabase, disconnect, inject, createWorker, csrfHeaders, workerToken } from './helpers';
import { findModule, PASS_MARK } from '../config/training';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ADMIN_TEST_SESSION_ID } = require('../testing/csrf');

const onError = (err: any, _req: any, res: any, _next: any) => res.status(500).json({ ok: false, error: String(err?.message ?? err) });

function createApp() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const session = require('express-session');
  const training = require('../routes/training').default;
  const app = express();
  app.use(express.json());
  app.use('/api/v1/ops', (req: any, _res: any, next: any) => {
    req.session = req.headers['x-test-as'] === 'admin' ? { id: ADMIN_TEST_SESSION_ID, username: 'will', isAdmin: true } : undefined;
    next();
  }, require('../routes/ops').default);
  app.use(session({ name: 'vergo.sid', secret: 'staff-training-test', resave: false, saveUninitialized: false, cookie: { httpOnly: true, sameSite: 'strict' } }));
  app.use('/api/v1/user/training', training);
  app.use('/api/v1/mobile/training', training);
  app.use('/api/v1/user/shifts', require('../routes/mobileShifts').default);
  app.use('/api/v1/user', require('../routes/userAuth').default);
  app.use((_req: any, res: any) => res.status(404).json({ ok: false, error: 'Not found' }));
  app.use(onError);
  return app;
}

const app = createApp();
const web = (method: string, url: string, body?: unknown, cookie?: string) =>
  inject(app, { method, url, headers: cookie ? { cookie } : {}, body });
const appCall = (userId: string) => (method: string, url: string, body?: unknown) =>
  inject(app, { method, url: `/api/v1/mobile/training${url}`, headers: { authorization: `Bearer ${workerToken(userId)}` }, body });
const admin = (url: string) => inject(app, { method: 'GET', url: `/api/v1/ops${url}`, headers: { ...csrfHeaders(), 'x-test-as': 'admin' } });

const CTX = { minimumHours: 4, holidayPercent: 12.07, timesheetDays: 14, payFrequency: 'monthly' };
const course = findModule(CTX, 'first-shift')!;
const allRight = () => Object.fromEntries(course.quiz.map((q) => [q.id, q.answer]));
const wrongOn = (n: number) => {
  const a = allRight();
  course.quiz.slice(0, n).forEach((q) => { a[q.id] = (q.answer + 1) % q.options.length; });
  return a;
};

async function login() {
  const worker = await createWorker({ emailVerified: true, passwordHash: await bcrypt.hash('CorrectHorse9!', 4) });
  const res = await web('POST', '/api/v1/user/login', { email: worker.email, password: 'CorrectHorse9!' });
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : [String(raw)];
  return { worker, cookie: list.find((c: string) => c.startsWith('vergo.sid='))!.split(';')[0] };
}

test.beforeEach(async () => { await resetDatabase(); });
test.after(async () => { await disconnect(); });

test('a course: no answers before a pass, a fail says only which, a pass gives the certificate', async () => {
  const { worker, cookie } = await login();

  assert.equal((await web('GET', '/api/v1/user/training')).statusCode, 401, 'signed in only');

  const list = await web('GET', '/api/v1/user/training', undefined, cookie);
  assert.equal(list.statusCode, 200);
  assert.equal(list.body.data.passed, 0);
  assert.equal(list.body.data.next, 'first-shift', 'starts with the first course');
  assert.equal(list.body.data.passMark, PASS_MARK);
  assert.ok(list.body.data.courses.every((c: any) => c.status === 'new'));

  const one = await web('GET', '/api/v1/user/training/first-shift', undefined, cookie);
  assert.equal(one.statusCode, 200);
  const sent = JSON.stringify(one.body.data.course.quiz);
  assert.ok(!/"answer"|"why"/.test(sent), 'no answers in the quiz');
  assert.equal(one.body.data.review, null);
  assert.ok(one.body.data.course.lessons[4].body.join(' ').includes('usually four'), 'the minimum hours come from config');

  assert.equal((await web('GET', '/api/v1/user/training/nope', undefined, cookie)).statusCode, 404);
  assert.equal((await web('POST', '/api/v1/user/training/first-shift/attempt', { answers: { late: 0 } }, cookie)).statusCode, 400, 'every question answered');
  assert.equal((await web('GET', '/api/v1/user/training/first-shift/certificate', undefined, cookie)).statusCode, 404, 'no certificate before a pass');

  // The bell nudges them to take it.
  const bell = await web('GET', '/api/v1/user/shifts/attention', undefined, cookie);
  assert.ok(bell.body.data.items.some((i: any) => i.kind === 'training'));

  const failed = await web('POST', '/api/v1/user/training/first-shift/attempt', { answers: wrongOn(2) }, cookie);
  assert.equal(failed.statusCode, 201);
  assert.equal(failed.body.data.passed, false);
  assert.equal(failed.body.data.resultId, null);
  assert.ok(failed.body.data.results.every((r: any) => r.answer === undefined && r.why === undefined), 'a fail gives no answers');
  assert.equal(failed.body.data.results.filter((r: any) => !r.correct).length, 2);

  const passed = await web('POST', '/api/v1/user/training/first-shift/attempt', { answers: wrongOn(1) }, cookie);
  assert.equal(passed.statusCode, 201);
  assert.equal(passed.body.data.passed, true, `${passed.body.data.score}% passes at ${PASS_MARK}%`);
  assert.ok(passed.body.data.results.every((r: any) => Number.isInteger(r.answer) && r.why));

  const after = await web('GET', '/api/v1/user/training/first-shift', undefined, cookie);
  assert.equal(after.body.data.state.status, 'passed');
  assert.equal(after.body.data.state.attempts, 2);
  assert.equal(after.body.data.review.length, course.quiz.length, 'the answers to look back on');

  const cert = await web('GET', '/api/v1/user/training/first-shift/certificate', undefined, cookie);
  assert.equal(cert.statusCode, 200);
  assert.equal(cert.body.data.name, `${worker.firstName} ${worker.lastName}`);
  assert.equal(cert.body.data.course, course.title);
  assert.equal(cert.body.data.current, true);

  const rows = await prisma.trainingResult.findMany({ where: { userId: worker.id } });
  assert.equal(rows.length, 2, 'every attempt kept');
  assert.ok(rows.every((r) => r.via === 'website'));

  const bellAfter = await web('GET', '/api/v1/user/shifts/attention', undefined, cookie);
  assert.ok(!bellAfter.body.data.items.some((i: any) => i.kind === 'training'), 'no nudge once passed');

  // A course that changes after a pass asks for it again.
  await prisma.trainingResult.updateMany({ where: { userId: worker.id }, data: { version: 0 } });
  const changed = await web('GET', '/api/v1/user/training', undefined, cookie);
  assert.equal(changed.body.data.courses.find((c: any) => c.key === 'first-shift').status, 'outdated');
});

test('the app takes the same courses with its token; too many tries in an hour wait', async () => {
  const worker = await createWorker();
  const call = appCall(worker.id);
  const list = await call('GET', '');
  assert.equal(list.statusCode, 200);
  assert.equal(list.body.ok, true);
  for (let i = 0; i < 5; i++) {
    const r = await call('POST', '/allergens/attempt', { answers: Object.fromEntries(findModule(CTX, 'allergens')!.quiz.map((q) => [q.id, (q.answer + 1) % q.options.length])) });
    assert.equal(r.statusCode, 201);
    assert.equal(r.body.data.passed, false);
  }
  const sixth = await call('POST', '/allergens/attempt', { answers: {} });
  assert.equal(sixth.statusCode, 429);
  const rows = await prisma.trainingResult.findMany({ where: { userId: worker.id } });
  assert.equal(rows.length, 5);
  assert.ok(rows.every((r) => r.via === 'app'));
});

test('People > Training: every worker against every course', async () => {
  const a = await createWorker({ firstName: 'Ann', lastName: 'Able' });
  await createWorker({ firstName: 'Ben', lastName: 'Busy' });
  await appCall(a.id)('POST', '/first-shift/attempt', { answers: allRight() });

  assert.notEqual((await inject(app, { method: 'GET', url: '/api/v1/ops/training' })).statusCode, 200, 'admin only');
  const res = await admin('/training');
  assert.equal(res.statusCode, 200, JSON.stringify(res.body).slice(0, 300));
  const d = res.body.data;
  assert.equal(d.people.length, 2);
  const ann = d.people.find((p: any) => p.name === 'Ann Able');
  const ben = d.people.find((p: any) => p.name === 'Ben Busy');
  assert.equal(ann.courses['first-shift'].status, 'passed');
  assert.equal(ann.courses['first-shift'].passedScore, 100);
  assert.equal(ann.passed, 1);
  assert.equal(ben.courses['first-shift'].status, 'new');
  assert.equal(d.totals.find((t: any) => t.key === 'first-shift').passed, 1);
  assert.ok(d.modules.every((m: any) => m.short && m.title));
});
