/**
 * Inbox > Screening and the Monday email, against a real database: a flagged CV
 * stays out of Pipeline until a person decides, whatever happens to a re-read,
 * and the week's email goes once.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { prisma, resetDatabase, truncate, disconnect, inject } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ADMIN_TEST_SESSION_ID } = require('../testing/csrf');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const cv = require('../services/cvAssessment');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const sender = require('../services/email/sender');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const digest = require('../services/weeklyDigest');

function createApp() {
  const app = express();
  app.use(express.json());
  app.use((req: any, _res: any, next: any) => {
    req.session = { id: ADMIN_TEST_SESSION_ID, isAdmin: true, username: 'will', loginTime: Date.now(), lastActivity: Date.now(), destroy: (cb: () => void) => cb() };
    next();
  });
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  app.use('/api/v1/applications', require('../routes/cvAssessments').default);
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  app.use('/api/v1/applications', require('../routes/applications').default);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ ok: false, error: String(err?.message ?? err) }));
  return app;
}

const app = createApp();
const get = async (url: string) => {
  const res = await inject(app, { method: 'GET', url });
  assert.equal(res.statusCode, 200, res.raw);
  return res.body;
};
const pipelineIds = async () => (await get('/api/v1/applications?group=pipeline')).applications.map((a: any) => a.id);
const screeningIds = async () => (await get('/api/v1/applications/cv-assessments/screening')).applications.map((a: any) => a.id);

let n = 0;
/** An application whose CV file doesn't exist, so reading it again always fails (and calls nobody). */
async function flaggedApplication() {
  const cvKey = `cv/local/none/missing-${++n}.pdf`;
  return prisma.application.create({
    data: {
      cvKey,
      applicant: { create: { firstName: 'Flagged', lastName: `Test ${n}`, email: `flagged-${Date.now()}-${n}@example.com` } },
      cvAssessment: {
        create: {
          cvKey, status: 'DONE', score: 5, level: 'New', suggestReject: true,
          flags: [{ code: 'tooVague', reason: 'No employer or dates.' }],
        },
      },
    },
  });
}

async function readAgain(applicationId: string) {
  const before = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'not-a-key';
  try {
    assert.equal(await cv.queueCvAssessment(applicationId), true);
    for (const until = Date.now() + 10_000; Date.now() < until;) {
      const row = await prisma.cvAssessment.findUniqueOrThrow({ where: { applicationId } });
      if (row.status !== 'PENDING') return row;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('still PENDING after 10s');
  } finally {
    if (before === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = before;
  }
}

test.before(async () => {
  await resetDatabase();
  await truncate('TRUNCATE TABLE "Application", "Applicant", "AdminTodo" RESTART IDENTITY CASCADE');
});
test.after(async () => { await disconnect(); });

test('a flagged CV waits in Screening, out of Pipeline, and a failed re-read keeps it there', async () => {
  const a = await flaggedApplication();
  assert.deepEqual(await screeningIds(), [a.id]);
  assert.deepEqual(await pipelineIds(), []);

  const row = await readAgain(a.id);
  assert.equal(row.status, 'FAILED');
  assert.equal(row.suggestReject, true);
  assert.deepEqual(row.flags, [{ code: 'tooVague', reason: 'No employer or dates.' }]);
  assert.deepEqual(await screeningIds(), [a.id]);
  assert.deepEqual(await pipelineIds(), []);

  // Keep puts it back in Pipeline, and a failed re-read doesn't undo that either.
  assert.equal(await cv.keepFlagged([a.id], 'will'), 1);
  assert.deepEqual(await screeningIds(), []);
  assert.deepEqual(await pipelineIds(), [a.id]);
  const kept = await readAgain(a.id);
  assert.equal(kept.reviewDecision, 'KEPT');
  assert.equal(kept.reviewedBy, 'will');
  assert.deepEqual(await pipelineIds(), [a.id]);
});

test('rejecting from Screening only touches CVs still waiting there', async () => {
  const a = await flaggedApplication();
  const b = await flaggedApplication();
  await cv.keepFlagged([b.id], 'will');
  assert.equal(await cv.rejectFlagged([a.id, b.id], 'will'), 1);
  const status = async (id: string) => (await prisma.application.findUniqueOrThrow({ where: { id } })).status;
  assert.equal(await status(a.id), 'REJECTED');
  assert.equal(await status(b.id), 'RECEIVED');
});

test('the Monday email goes once a week: a failed send is retried, a sent one never repeats', async () => {
  const monday = new Date('2026-12-21T08:05:00Z');
  const key = 'weeklyDigest:2026-12-21';
  const realSend = sender.sendEmailSilent;
  const realUpdate = prisma.siteSetting.update;
  let sends = 0;
  try {
    sender.sendEmailSilent = async () => { sends++; return { success: false, error: 'down' }; };
    await assert.rejects(digest.sendDueDigest(monday), /down/);
    assert.equal(await prisma.siteSetting.findUnique({ where: { key } }), null, 'the week is given back');

    // Sent, then the database drops out before that can be recorded.
    sender.sendEmailSilent = async () => { sends++; return { success: true }; };
    prisma.siteSetting.update = async () => { throw new Error('connection lost'); };
    assert.equal(await digest.sendDueDigest(monday), true);
    prisma.siteSetting.update = realUpdate;
    assert.ok(await prisma.siteSetting.findUnique({ where: { key } }), 'the week stays claimed');

    assert.equal(await digest.sendDueDigest(new Date('2026-12-21T09:05:00Z')), false);
    assert.equal(sends, 2);
  } finally {
    sender.sendEmailSilent = realSend;
    prisma.siteSetting.update = realUpdate;
  }
});
