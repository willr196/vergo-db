/**
 * Event supervisors on the apply form (Dec 2026): an application with the role
 * validates and saves, and Admin's role filter finds it with the singular
 * ("Event supervisor") and a bare "Supervisor": any supervisor is an event
 * supervisor (owner, 23 Dec 2026). Roles are saved with connectOrCreate, so
 * no migration.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { randomUUID } from 'node:crypto';
import { prisma, resetDatabase, disconnect, inject } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const sender = require('../services/email/sender');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ADMIN_TEST_SESSION_ID } = require('../testing/csrf');

const app = express();
app.use(express.json());
app.use((req: any, _res: any, next: any) => {
  if (req.headers['x-test-as'] === 'admin') {
    req.session = { id: ADMIN_TEST_SESSION_ID, isAdmin: true, username: 'will', loginTime: Date.now(), lastActivity: Date.now(), destroy: (cb: () => void) => cb() };
  }
  next();
});
// eslint-disable-next-line @typescript-eslint/no-var-requires
app.use('/api/v1/applications', require('../routes/applications').default);
app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ ok: false, error: String(err?.message ?? err) }));

const real = { send: sender.sendEmail, orThrow: sender.sendEmailOrThrow, silent: sender.sendEmailSilent };

test.before(async () => {
  await resetDatabase();
  // Never a real email from a test.
  sender.sendEmail = sender.sendEmailOrThrow = sender.sendEmailSilent = async () => ({ success: true });
});

test.after(async () => {
  Object.assign(sender, { sendEmail: real.send, sendEmailOrThrow: real.orThrow, sendEmailSilent: real.silent });
  await disconnect();
});

const apply = (role: string, who: string) => inject(app, {
  method: 'POST',
  url: '/api/v1/applications',
  body: {
    applicantId: randomUUID(),
    firstName: who,
    lastName: 'Sup',
    email: `sup-${who.toLowerCase()}-${Date.now()}@example.com`,
    phone: '07700 900123',
    postcode: 'E1 6AN',
    roles: [{ role, experienceLevel: '3-5 years' }],
    source: 'website',
  },
});

test('an Event supervisors application saves, and the Admin filter finds it with the singular and a bare Supervisor', async () => {
  const res = await apply('Event supervisors', 'Esme');
  assert.equal(res.statusCode, 201, res.raw);
  const saved = await prisma.application.findUniqueOrThrow({ where: { id: res.body.id }, include: { roles: { include: { role: true } } } });
  assert.deepEqual(saved.roles.map((r) => r.role.name), ['Event supervisors']);

  assert.equal((await apply('Event supervisor', 'Olly')).statusCode, 201);
  assert.equal((await apply('Supervisor', 'Bram')).statusCode, 201);

  const list = await inject(app, { method: 'GET', url: '/api/v1/applications?role=Event%20supervisors', headers: { 'x-test-as': 'admin' } });
  assert.equal(list.statusCode, 200, list.raw);
  const names = (list.body.data.items || list.body.data.applications || []).map((a: any) => a.firstName || a.applicant?.firstName).sort();
  assert.deepEqual(names, ['Bram', 'Esme', 'Olly']);

  const roles = await inject(app, { method: 'GET', url: '/api/v1/applications/roles', headers: { 'x-test-as': 'admin' } });
  const options = roles.body.roles as Array<{ label: string; count: number }>;
  assert.deepEqual(options.find((o) => o.label === 'Event supervisors'), { label: 'Event supervisors', count: 3 });
  assert.equal(options.find((o) => o.label === 'Supervisor'), undefined, 'no separate Supervisor option');
});
