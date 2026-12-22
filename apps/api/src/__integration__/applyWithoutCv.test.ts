/**
 * /work/apply without a CV (Dec 2026): the application saves with no CV, takes
 * the new roles, tells admin "None sent", and nothing tries to read a CV.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { randomUUID } from 'node:crypto';

import { prisma, resetDatabase, disconnect, inject } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const sender = require('../services/email/sender');

const app = express();
app.use(express.json());
// eslint-disable-next-line @typescript-eslint/no-var-requires
app.use('/api/v1/applications', require('../routes/applications').default);
app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ ok: false, error: String(err?.message ?? err) }));

const sent: any[] = [];
const real = { send: sender.sendEmail, orThrow: sender.sendEmailOrThrow, silent: sender.sendEmailSilent };

test.before(async () => {
  await resetDatabase();
  // Never a real email from a test.
  sender.sendEmail = sender.sendEmailOrThrow = sender.sendEmailSilent = async (o: any) => { sent.push(o); return { success: true }; };
});
test.after(async () => {
  Object.assign(sender, { sendEmail: real.send, sendEmailOrThrow: real.orThrow, sendEmailSilent: real.silent });
  await disconnect();
});

const body = (over: Record<string, unknown> = {}) => ({
  applicantId: randomUUID(),
  firstName: 'Nia',
  lastName: 'NoCv',
  email: `no-cv-${Date.now()}@example.com`,
  phone: '07700 900123',
  postcode: 'E1 6AN',
  roles: [
    { role: 'Event managers', experienceLevel: '3-5 years' },
    { role: 'Themed staff and scare actors', experienceLevel: 'Entry level' },
  ],
  source: 'website',
  ...over,
});

test('an application with no CV is saved, with the new roles, and admin is told none was sent', async () => {
  const res = await inject(app, { method: 'POST', url: '/api/v1/applications', body: body() });
  assert.equal(res.statusCode, 201, res.raw);
  const saved = await prisma.application.findUniqueOrThrow({
    where: { id: res.body.id },
    include: { roles: { include: { role: true } }, cvAssessment: true },
  });
  assert.equal(saved.cvKey, '');
  assert.equal(saved.cvUploadedAt, null);
  assert.equal(saved.cvAssessment, null, 'no CV to read');
  assert.deepEqual(saved.roles.map((r) => r.role.name).sort(), ['Event managers', 'Themed staff and scare actors']);
  await new Promise((r) => setTimeout(r, 50));
  const toAdmin = sent.find((o) => /New job application/.test(o.subject));
  assert.ok(toAdmin, 'admin emailed');
  assert.match(toAdmin.html, /None sent/);
});

test('a CV that was sent still has to be one we verified', async () => {
  const res = await inject(app, { method: 'POST', url: '/api/v1/applications', body: body({ email: `bad-cv-${Date.now()}@example.com`, cvKey: 'cv/2026/12/x/forged.pdf' }) });
  assert.equal(res.statusCode, 400, res.raw);
  assert.match(res.body.error, /CV must be verified/);
});
