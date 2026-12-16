/**
 * Signing the Casual Worker Agreement, against a real database: the checks in
 * the contract-signing brief (December 2026). An unsigned worker sees the
 * form; signing before the KID is acknowledged, with a name that does not
 * match, or a second time, is refused; merged values are escaped; a signed
 * agreement keeps its text when the template changes; the office can
 * download the signed copy and nobody else can; a double click never sends
 * the signing link twice.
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
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { afterSigning } = require('../ops/signedAgreement');

// ── Stubs: mail out to a fake Resend, the signed copy into a fake S3 that,
// like the real one with If-None-Match, refuses a second write to a key ──

let mail: any[] = [];
let sent = 0;
const stored = new Map<string, string>();
const real = { fetch: globalThis.fetch, key: env.resendApiKey, s3: env.s3Configured, once: s3.uploadOnce, presign: s3.presignAttachment };

test.before(() => {
  env.resendApiKey = 're_test_stub';
  process.env.ALLOW_TEST_EMAILS = '1';
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(typeof input === 'string' ? input : input?.url ?? input);
    if (!url.includes('resend.com')) return real.fetch(input, init);
    mail.push(JSON.parse(String(init?.body ?? '{}')));
    sent += 1;
    return new Response(JSON.stringify({ id: `agreement_email_${Date.now()}_${sent}` }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  env.s3Configured = true;
  s3.uploadOnce = async (key: string, body: Buffer) => {
    if (stored.has(key)) throw Object.assign(new Error('At least one of the pre-conditions you specified did not hold'), { name: 'PreconditionFailed', $metadata: { httpStatusCode: 412 } });
    stored.set(key, body.toString('utf8'));
  };
  s3.presignAttachment = async (key: string, fileName: string, expiresIn: number) => `https://s3.test/${key}?name=${fileName}&expires=${expiresIn}`;
});

function createApp() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const opsApi = require('../routes/ops').default;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const links = require('../routes/documentLinks');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const cookieParser = require('cookie-parser');
  const app = express();
  app.use(express.json());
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
const anon = (method: string, url: string, body?: unknown) => inject(app, { method, url, headers: { 'user-agent': 'AgreementTest/1.0' }, body });
const ok = (res: { statusCode: number; body: any }, status = 200) => {
  assert.equal(res.statusCode, status, JSON.stringify(res.body).slice(0, 500));
  return res.body.data;
};
const ADDRESS = '1 Test Street, London E1 1AA';

test.beforeEach(async () => {
  await resetDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "DocumentLink", "ClientDocument", "WorkerDocument", "DocumentTemplate", "OpsSetting", "AuditLog", "WorkerProfile", "Applicant", "RightToWorkCheck" RESTART IDENTITY CASCADE');
});

test.beforeEach(() => { mail = []; stored.clear(); });

test.after(async () => {
  globalThis.fetch = real.fetch;
  env.resendApiKey = real.key;
  delete process.env.ALLOW_TEST_EMAILS;
  env.s3Configured = real.s3;
  s3.uploadOnce = real.once;
  s3.presignAttachment = real.presign;
  await disconnect();
});

let n = 0;
async function newWorker(firstName = 'Ana', lastName = 'Silva') {
  n += 1;
  const w = ok(await admin('POST', '/workers', { firstName: 'Temp', lastName: 'Name', email: `worker${n}@example.com`, phone: '07700900000' }), 201);
  // Straight onto the record, so a name the admin form might tidy is kept exactly.
  await prisma.user.update({ where: { id: w.id }, data: { firstName, lastName } });
  return w;
}

async function issuePack(workerId: string) {
  const pack = ok(await admin('POST', `/workers/${workerId}/documents/pack`, {}), 201);
  const token = pack.link.path.replace('/d/', '');
  const state = ok(await anon('GET', `/api/v1/document-links/${token}`));
  return { token, api: `/api/v1/document-links/${token}`, kidId: state.kid.id as string, agreementId: state.pending.id as string };
}

test('an unsigned worker sees the KID first, then the signing form', async () => {
  const w = await newWorker();
  const p = await issuePack(w.id);
  const before = await anon('GET', `/d/${p.token}`);
  assert.equal(before.statusCode, 200);
  assert.match(before.raw, /Please read and confirm your Key Information Document first/);
  assert.ok(!before.raw.includes('data-sign'), 'no signing form before the KID is confirmed');

  ok(await anon('POST', `${p.api}/kid/${p.kidId}/acknowledge`, { acknowledged: true }));
  const page = await anon('GET', `/d/${p.token}`);
  assert.match(page.raw, /<form data-action="[^"]+\/agreement\/[^"]+\/accept" data-sign>/);
  assert.match(page.raw, /Casual Worker Agreement/);
  assert.match(page.raw, /name="address"/);
  assert.match(page.raw, /name="optOut"/);
  assert.match(page.raw, /<button class="btn btn-primary" type="submit" disabled>Sign the agreement<\/button>/, 'Sign starts disabled');
  assert.match(page.raw, /class="doc-end"/, 'the end marker the scroll check waits for');
  assert.match(page.raw, /Type your full name to sign \(Ana Silva\)/);
});

test('signing before the KID is acknowledged is refused', async () => {
  const w = await newWorker();
  const p = await issuePack(w.id);
  const res = await anon('POST', `${p.api}/agreement/${p.agreementId}/accept`, { agree: true, typedName: 'Ana Silva', address: ADDRESS });
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /Key Information Document/);
  assert.equal((await prisma.workerDocument.findUniqueOrThrow({ where: { id: p.agreementId } })).status, 'ISSUED');
});

test('a name that does not match the record, or no address, is refused', async () => {
  const w = await newWorker();
  const p = await issuePack(w.id);
  ok(await anon('POST', `${p.api}/kid/${p.kidId}/acknowledge`, { acknowledged: true }));
  const wrong = await anon('POST', `${p.api}/agreement/${p.agreementId}/accept`, { agree: true, typedName: 'Anna Silver', address: ADDRESS });
  assert.equal(wrong.statusCode, 400);
  assert.match(wrong.body.error, /must match the name we have for you: Ana Silva/);
  const noAddress = await anon('POST', `${p.api}/agreement/${p.agreementId}/accept`, { agree: true, typedName: 'Ana Silva' });
  assert.equal(noAddress.statusCode, 400);
  assert.match(noAddress.body.error, /home address/);
  const doc = await prisma.workerDocument.findUniqueOrThrow({ where: { id: p.agreementId } });
  assert.equal(doc.status, 'ISSUED');
  assert.equal(doc.acceptedName, null);
});

test('signing records the name, time, address, opt-out, IP and browser, and cannot be done twice', async () => {
  const w = await newWorker();
  const p = await issuePack(w.id);
  ok(await anon('POST', `${p.api}/kid/${p.kidId}/acknowledge`, { acknowledged: true }));
  ok(await anon('POST', `${p.api}/agreement/${p.agreementId}/accept`, { agree: true, typedName: ' ana  SILVA ', address: `${ADDRESS}\n`, optOut: true }));

  const signed = await prisma.workerDocument.findUniqueOrThrow({ where: { id: p.agreementId } });
  assert.equal(signed.status, 'ACCEPTED');
  assert.equal(signed.acceptedName, 'ana SILVA', 'the name as typed, spacing tidied');
  assert.equal(signed.signerAddress, ADDRESS);
  assert.equal(signed.workingTimeOptOut, true);
  assert.equal(signed.acceptanceUserAgent, 'AgreementTest/1.0');
  assert.ok(signed.acceptanceIp);
  assert.equal(signed.acceptanceStatement, 'I confirm I have read and agree to the VERGO Casual Worker Agreement.');
  assert.equal(signed.signedCopyKey, `contracts/${w.id}/${p.agreementId}.html`);
  const archived = stored.get(signed.signedCopyKey!)!;
  assert.match(archived, /Signing record/);
  assert.ok(!/\{\{[a-z_.]+\}\}/i.test(archived), 'every merge tag filled in the archived copy');

  // Emailed to the worker and to the office, each with the signed copy attached.
  const toWorker = mail.find((m) => JSON.stringify(m.to).includes(w.email));
  const toOffice = mail.find((m) => m !== toWorker);
  assert.ok(toWorker && toOffice, JSON.stringify(mail.map((m) => m.to)));
  for (const m of [toWorker, toOffice]) {
    assert.equal(m.attachments?.length, 1);
    assert.match(m.attachments[0].filename, /^VERGO-Casual-Worker-Agreement-v\d+-ana-SILVA\.html$|^VERGO-Casual-Worker-Agreement-v\d+-Ana-Silva\.html$/);
  }
  assert.match(toOffice.subject, /Agreement signed: Ana Silva/);

  const again = await anon('POST', `${p.api}/agreement/${p.agreementId}/accept`, { agree: true, typedName: 'Ana Silva', address: 'Somewhere else 2', optOut: false });
  assert.equal(again.statusCode, 409);
  const after = await prisma.workerDocument.findUniqueOrThrow({ where: { id: p.agreementId } });
  assert.deepEqual(
    [after.acceptedAt, after.acceptedName, after.signerAddress, after.workingTimeOptOut, after.renderedBody, after.signedCopyKey],
    [signed.acceptedAt, signed.acceptedName, signed.signerAddress, signed.workingTimeOptOut, signed.renderedBody, signed.signedCopyKey],
    'the first signature is untouched',
  );

  // The archived copy is never written twice: not on a retry, and not even if the key were lost.
  await afterSigning(p.agreementId);
  await prisma.workerDocument.update({ where: { id: p.agreementId }, data: { signedCopyKey: null } });
  const retry = await afterSigning(p.agreementId);
  assert.equal(retry.archived, true, 'the copy already in S3 counts');
  assert.equal(stored.get(signed.signedCopyKey!), archived, 'the first snapshot is untouched');
  assert.equal((await prisma.workerDocument.findUniqueOrThrow({ where: { id: p.agreementId } })).signedCopyKey, signed.signedCopyKey);

  // The worker's own view shows the signing record.
  const view = await anon('GET', `/d/${p.token}/doc/${p.agreementId}`);
  assert.match(view.raw, /Signing record/);
  assert.match(view.raw, /Yes: opted out of the 48-hour average week/);
  assert.ok(view.raw.includes(ADDRESS));
});

test('signing without the opt-out works and records No', async () => {
  const w = await newWorker();
  const p = await issuePack(w.id);
  ok(await anon('POST', `${p.api}/kid/${p.kidId}/acknowledge`, { acknowledged: true }));
  ok(await anon('POST', `${p.api}/agreement/${p.agreementId}/accept`, { agree: true, typedName: 'Ana Silva', address: ADDRESS }));
  assert.equal((await prisma.workerDocument.findUniqueOrThrow({ where: { id: p.agreementId } })).workingTimeOptOut, false);
});

test('merged values are escaped on every page that shows the agreement', async () => {
  const w = await newWorker('<script>alert(1)</script>', '**<img src=x onerror=alert(2)>**');
  const p = await issuePack(w.id);
  ok(await anon('POST', `${p.api}/kid/${p.kidId}/acknowledge`, { acknowledged: true }));
  const issued = await prisma.workerDocument.findUniqueOrThrow({ where: { id: p.agreementId } });
  assert.ok(issued.renderedBody.includes('<script>alert(1)</script>'), 'the record keeps the name as it is');
  for (const url of [`/d/${p.token}`, `/d/${p.token}/doc/${p.agreementId}`]) {
    const page = await anon('GET', url);
    assert.ok(!page.raw.includes('<script>alert(1)'), `${url}: script tag escaped`);
    assert.ok(!page.raw.includes('<img src=x'), `${url}: img tag escaped`);
    assert.ok(page.raw.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), url);
  }
  const print = await admin('GET', `/documents/${p.agreementId}/signed-copy`);
  assert.equal(print.statusCode, 409, 'no signed copy before signing');
});

test('a signed agreement keeps its exact text when the template moves on', async () => {
  const w = await newWorker();
  const p = await issuePack(w.id);
  ok(await anon('POST', `${p.api}/kid/${p.kidId}/acknowledge`, { acknowledged: true }));
  ok(await anon('POST', `${p.api}/agreement/${p.agreementId}/accept`, { agree: true, typedName: 'Ana Silva', address: ADDRESS }));
  const signed = await prisma.workerDocument.findUniqueOrThrow({ where: { id: p.agreementId }, include: { template: true } });

  ok(await admin('POST', '/templates', {
    type: 'ZERO_HOURS_AGREEMENT', title: 'VERGO Casual Worker Agreement',
    body: `${signed.template.body}\n\n## 21. A new clause\n21.1 Added in the next version.`, changeNote: 'Version for the test',
  }), 201);

  const after = await prisma.workerDocument.findUniqueOrThrow({ where: { id: p.agreementId } });
  assert.equal(after.renderedBody, signed.renderedBody);
  assert.equal(after.version, signed.version);
  assert.equal(after.status, 'ACCEPTED', 'a non-material new version leaves the signature in force');
  const copy = await admin('GET', `/documents/${p.agreementId}/signed-copy`);
  assert.ok(!copy.raw.includes('A new clause'), 'the signed copy is the signed text');
});

test('only the office can download the signed copy, and it carries the signing record', async () => {
  const w = await newWorker();
  const p = await issuePack(w.id);
  ok(await anon('POST', `${p.api}/kid/${p.kidId}/acknowledge`, { acknowledged: true }));
  ok(await anon('POST', `${p.api}/agreement/${p.agreementId}/accept`, { agree: true, typedName: 'Ana Silva', address: ADDRESS }));

  // Archived: a short-lived signed S3 link, never a public object.
  const redirect = await admin('GET', `/documents/${p.agreementId}/signed-copy`);
  assert.equal(redirect.statusCode, 302);
  assert.equal(redirect.headers.location, `https://s3.test/contracts/${w.id}/${p.agreementId}.html?name=${redirect.headers.location!.toString().split('name=')[1].split('&')[0]}&expires=300`);

  // Not archived (S3 down when they signed): rebuilt from the database record.
  env.s3Configured = false;
  const copy = await admin('GET', `/documents/${p.agreementId}/signed-copy`);
  env.s3Configured = true;
  assert.equal(copy.statusCode, 200);
  assert.match(String(copy.headers['content-disposition']), /attachment; filename="VERGO-Casual-Worker-Agreement-v\d+-Ana-Silva\.html"/);
  assert.match(copy.raw, /Signing record/);
  assert.match(copy.raw, /Text fingerprint \(SHA-256\)/);
  assert.ok(!/<script/i.test(copy.raw));
  assert.ok(!/\{\{[a-z_.]+\}\}/i.test(copy.raw), 'every merge tag filled');
  assert.ok((await prisma.auditLog.findFirst({ where: { action: 'SIGNED_AGREEMENT_DOWNLOADED', entityId: w.id } })), 'download audited');

  const nobody = await anon('GET', `/api/v1/ops/documents/${p.agreementId}/signed-copy`);
  assert.equal(nobody.statusCode, 401);

  const rows = ok(await admin('GET', '/documents-terms')).workers;
  const row = rows.find((r: any) => r.id === w.id);
  assert.equal(row.signed.documentId, p.agreementId);
  assert.equal(row.signed.optOut, false);
  assert.match(row.workerRef, /^VW-\d{4}$/);
});

test('a double click never emails the signing link twice', async () => {
  const w = await newWorker();
  await issuePack(w.id);
  // As if the first click's email had just gone.
  await prisma.documentLink.updateMany({ where: { userId: w.id }, data: { emailedAt: new Date() } });
  const second = await admin('POST', `/workers/${w.id}/document-link`, { email: true });
  assert.equal(second.statusCode, 429);
  assert.match(second.body.error, /Wait a minute/);
  ok(await admin('POST', `/workers/${w.id}/document-link`, { email: false }), 201);
});
