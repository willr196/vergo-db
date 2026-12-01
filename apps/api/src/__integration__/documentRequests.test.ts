/**
 * Request documents (Staff profile), against a real database: one email with
 * one link listing everything outstanding, the worker sending files and a
 * share code back through that link, the office alerted, looking at a file and
 * marking it received, reminders, and a link never reaching anyone else's items.
 * Mail goes to a stubbed Resend and files to a stubbed S3.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import { prisma, resetDatabase, disconnect, csrfHeaders, inject } from './helpers';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ADMIN_TEST_SESSION_ID } = require('../testing/csrf');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { env } = require('../env');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const s3 = require('../services/s3');

function createApp() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const opsApi = require('../routes/ops').default;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const links = require('../routes/documentLinks');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const cookieParser = require('cookie-parser');
  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use(cookieParser());
  app.use((req: any, _res: any, next: any) => {
    req.session = req.headers['x-test-as'] === 'admin' ? { id: ADMIN_TEST_SESSION_ID, username: 'will', isAdmin: true } : undefined;
    next();
  });
  app.use('/api/v1/ops', opsApi);
  app.use('/d', links.pages);
  app.use('/api/v1/document-links', links.api);
  return app;
}

const app = createApp();
const admin = (method: string, url: string, body?: unknown) =>
  inject(app, { method, url: `/api/v1/ops${url}`, headers: { ...csrfHeaders(), 'x-test-as': 'admin' }, body });
const worker = (method: string, url: string, body?: unknown) => inject(app, { method, url, body });
const ok = (res: { statusCode: number; body: any }, status = 200) => {
  assert.equal(res.statusCode, status, JSON.stringify(res.body).slice(0, 800));
  return res.body.data;
};

// ── Stubs: mail out to a fake Resend, files into a fake S3 ────────────────

let mail: any[] = [];
const stored = new Map<string, Buffer>();
const real = { fetch: globalThis.fetch, key: env.resendApiKey, s3: env.s3Configured, upload: s3.uploadBuffer, presign: s3.presignDownload };

test.before(() => {
  env.resendApiKey = 're_test_stub';
  process.env.ALLOW_TEST_EMAILS = '1';
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(typeof input === 'string' ? input : input?.url ?? input);
    if (!url.includes('resend.com')) return real.fetch(input, init);
    mail.push(JSON.parse(String(init?.body ?? '{}')));
    return new Response(JSON.stringify({ id: `email_${mail.length}` }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  env.s3Configured = true;
  s3.uploadBuffer = async (key: string, body: Buffer) => { stored.set(key, body); };
  s3.presignDownload = async (key: string) => `https://s3.test/${key}?signed=1`;
});

test.after(async () => {
  globalThis.fetch = real.fetch;
  env.resendApiKey = real.key;
  delete process.env.ALLOW_TEST_EMAILS;
  env.s3Configured = real.s3;
  s3.uploadBuffer = real.upload;
  s3.presignDownload = real.presign;
  await disconnect();
});

test.beforeEach(async () => {
  await resetDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "DocumentRequestFile", "DocumentRequest", "DocumentLink", "WorkerDocument", "DocumentTemplate", "AuditLog", "WorkerProfile" RESTART IDENTITY CASCADE');
  mail = [];
  stored.clear();
});

let n = 0;
async function newWorker(first: string) {
  n += 1;
  return ok(await admin('POST', '/workers', { firstName: first, lastName: 'Test', email: `${first.toLowerCase()}${n}@example.com`, phone: '07700900000' }), 201);
}
const profile = async (id: string) => ok(await admin('GET', `/staff-pay/${id}`));
const tokenIn = (html: string) => {
  const m = /\/d\/([A-Za-z0-9_-]{40,64})/.exec(html);
  assert.ok(m, 'the email carries a secure link');
  return m![1];
};
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(200, 2)]);
const asData = (b: Buffer, type: string) => `data:${type};base64,${b.toString('base64')}`;

// ── Tests ─────────────────────────────────────────────────────────────────

test('one email, one link, everything listed; the worker sends files and a share code back and the office can see them', async () => {
  const w = await newWorker('Rae');

  // Nothing ticked, an unknown person: refused, and nothing sent.
  assert.equal((await admin('POST', `/workers/${w.id}/request-documents`, {})).statusCode, 400);
  assert.equal((await admin('POST', '/workers/nobody/request-documents', { rightToWork: true })).statusCode, 404);
  assert.equal(mail.length, 0);

  const asked = ok(await admin('POST', `/workers/${w.id}/request-documents`, { rightToWork: true, contract: true, other: 'Your food hygiene certificate' }));
  assert.equal(mail.length, 1, 'one email, not three');
  assert.equal(asked.items.length, 3);
  const email = mail[0];
  assert.deepEqual(email.to, [`rae${n}@example.com`]);
  assert.match(email.subject, /documents we need/i);
  for (const text of ['right to work', 'food hygiene certificate', 'Key Information Document', 'share code']) assert.match(email.html, new RegExp(text, 'i'));
  const token = tokenIn(email.html);

  // The contract pack was issued, and two items are waiting on the profile.
  assert.equal(await prisma.workerDocument.count({ where: { userId: w.id } }), 2);
  let p = await profile(w.id);
  assert.deepEqual(p.documents.requests.map((q: any) => [q.kind, q.status]).sort(), [['OTHER', 'REQUESTED'], ['RIGHT_TO_WORK', 'REQUESTED']]);
  const rtw = p.documents.requests.find((q: any) => q.kind === 'RIGHT_TO_WORK');
  const cert = p.documents.requests.find((q: any) => q.kind === 'OTHER');

  // Their page shows what we need first, then the contract.
  const page = await worker('GET', `/d/${token}`);
  assert.equal(page.statusCode, 200);
  assert.ok(page.raw.indexOf('Documents we need') < page.raw.indexOf('Your employment documents'));
  assert.match(page.raw, /food hygiene certificate/);
  assert.match(page.raw, /Share code/);

  // A file that is not a photo or PDF is refused, whatever it calls itself.
  const fake = await worker('POST', `/api/v1/document-links/${token}/requests/${cert.id}/files`, { fileName: 'cert.pdf', dataBase64: asData(Buffer.from('MZ not a pdf at all'), 'application/pdf') });
  assert.equal(fake.statusCode, 400);
  assert.equal(stored.size, 0);

  // A photo, then "send": the office hears about it.
  ok(await worker('POST', `/api/v1/document-links/${token}/requests/${cert.id}/files`, { fileName: 'cert.jpg', dataBase64: asData(JPEG, 'image/jpeg') }), 201);
  ok(await worker('POST', `/api/v1/document-links/${token}/requests/${cert.id}/submit`, { note: 'Level 2' }));
  assert.equal(stored.size, 1);
  assert.match([...stored.keys()][0], new RegExp(`^staff-docs/${w.id}/${cert.id}/.+\\.jpg$`));
  const alert = mail[mail.length - 1];
  assert.match(alert.subject, /Rae Test sent documents/);
  assert.ok(alert.html.includes(`/admin-staff-profile?id=${w.id}`));

  // Right to work by share code: a bad code, a code with no date of birth, then a good one.
  const sub = (body: unknown) => worker('POST', `/api/v1/document-links/${token}/requests/${rtw.id}/submit`, body);
  assert.equal((await sub({})).statusCode, 400);
  assert.equal((await sub({ shareCode: 'ABC' , dateOfBirth: '1990-04-01' })).statusCode, 400);
  assert.equal((await sub({ shareCode: 'w12 345 67x' })).statusCode, 400);
  ok(await sub({ shareCode: 'w12-345-67x', dateOfBirth: '1990-04-01' }));

  p = await profile(w.id);
  const rtwNow = p.documents.requests.find((q: any) => q.id === rtw.id);
  assert.equal(rtwNow.status, 'SUBMITTED');
  assert.equal(rtwNow.responseNote, 'Share code: W12 345 67X\nDate of birth: 1 April 1990');
  const certNow = p.documents.requests.find((q: any) => q.id === cert.id);
  assert.equal(certNow.status, 'SUBMITTED');
  assert.equal(certNow.responseNote, 'Level 2');
  assert.equal(certNow.files.length, 1);

  // The office opens the file through a short-lived signed link.
  const file = ok(await admin('GET', `/document-requests/files/${certNow.files[0].id}`));
  assert.match(file.signedUrl, /^https:\/\/s3\.test\/staff-docs\//);

  // Received: it closes, and the link can no longer add to it.
  ok(await admin('POST', `/document-requests/${cert.id}/receive`));
  assert.equal((await admin('POST', `/document-requests/${cert.id}/receive`)).statusCode, 409);
  const late = await worker('POST', `/api/v1/document-links/${token}/requests/${cert.id}/files`, { fileName: 'more.pdf', dataBase64: asData(PDF, 'application/pdf') });
  assert.equal(late.statusCode, 409);
  const closed = (await profile(w.id)).documents.requests.find((q: any) => q.id === cert.id);
  assert.equal(closed.status, 'RECEIVED');
  assert.equal(closed.closedBy, 'will');
});

test('asking again re-sends rather than duplicating; a reminder lists only what is still waiting', async () => {
  const w = await newWorker('Sam');
  ok(await admin('POST', `/workers/${w.id}/request-documents`, { rightToWork: true }));
  ok(await admin('POST', `/workers/${w.id}/request-documents`, { rightToWork: true, other: 'A P45' }));
  let reqs = (await profile(w.id)).documents.requests;
  assert.equal(reqs.length, 2);
  assert.equal(reqs.find((q: any) => q.kind === 'RIGHT_TO_WORK').sendCount, 2);

  const p45 = reqs.find((q: any) => q.kind === 'OTHER');
  ok(await admin('POST', `/document-requests/${p45.id}/cancel`));
  mail = [];
  const reminded = ok(await admin('POST', `/workers/${w.id}/request-documents/remind`));
  assert.deepEqual(reminded.items, ['Proof of your right to work in the UK']);
  assert.equal(mail.length, 1);
  assert.match(mail[0].subject, /reminder/i);
  assert.doesNotMatch(mail[0].html, /P45/);
  reqs = (await profile(w.id)).documents.requests;
  assert.equal(reqs.find((q: any) => q.kind === 'RIGHT_TO_WORK').sendCount, 3);

  // Nothing left to ask for: a reminder is refused rather than sending an empty email.
  ok(await admin('POST', `/document-requests/${reqs.find((q: any) => q.kind === 'RIGHT_TO_WORK').id}/receive`));
  mail = [];
  assert.equal((await admin('POST', `/workers/${w.id}/request-documents/remind`)).statusCode, 400);
  assert.equal(mail.length, 0);
});

test('a link only ever reaches its own worker\'s items, and the admin routes need an admin session', async () => {
  const a = await newWorker('Ava');
  const b = await newWorker('Ben');
  ok(await admin('POST', `/workers/${a.id}/request-documents`, { other: 'A photo of your SIA badge' }));
  const tokenA = tokenIn(mail[0].html);
  ok(await admin('POST', `/workers/${b.id}/request-documents`, { other: 'A photo of your SIA badge' }));
  const bItem = (await profile(b.id)).documents.requests[0];

  const cross = await worker('POST', `/api/v1/document-links/${tokenA}/requests/${bItem.id}/files`, { fileName: 'x.jpg', dataBase64: asData(JPEG, 'image/jpeg') });
  assert.equal(cross.statusCode, 404);
  assert.equal((await worker('POST', `/api/v1/document-links/${tokenA}/requests/${bItem.id}/submit`, { note: 'hi' })).statusCode, 404);
  assert.equal(stored.size, 0);
  assert.equal((await worker('POST', `/api/v1/document-links/${'x'.repeat(43)}/requests/${bItem.id}/submit`, { note: 'hi' })).statusCode, 404);

  for (const [method, url] of [
    ['POST', `/api/v1/ops/workers/${a.id}/request-documents`],
    ['POST', `/api/v1/ops/workers/${a.id}/request-documents/remind`],
    ['POST', `/api/v1/ops/document-requests/${bItem.id}/receive`],
    ['GET', '/api/v1/ops/document-requests/files/anything'],
  ]) {
    const res = await inject(app, { method, url, headers: csrfHeaders(), body: method === 'POST' ? { other: 'x' } : undefined });
    assert.equal(res.statusCode, 401, `${method} ${url}`);
  }
});

test('when the email does not go, nothing is saved as asked', async () => {
  const w = await newWorker('Sol');
  env.resendApiKey = '';
  try {
    const res = await admin('POST', `/workers/${w.id}/request-documents`, { rightToWork: true, other: 'A P45' });
    assert.equal(res.statusCode, 502);
    assert.match(res.body.error, /did not send/);
  } finally {
    env.resendApiKey = 're_test_stub';
  }
  assert.deepEqual((await profile(w.id)).documents.requests, []);
});
