/**
 * Signing the worker agreement: the pure rules. Name matching, escaping of
 * merged values and of the signing record, and **bold** never opening a door
 * to markup. The flows against a real database are in
 * src/__integration__/workerAgreement.test.ts.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import type { WorkerDocument } from '@prisma/client';
import type { SigningContext } from '../ops/signedAgreement';

// src/env.ts insists on these; CI has no .env. Set them before anything loads it.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://user:pass@localhost:5432/vergo_test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-please-change';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-jwt-refresh-secret-please-change';

/* eslint-disable @typescript-eslint/no-var-requires */
const { normaliseName, sameName } = require('../ops/documentService');
const { DEFAULT_TEMPLATES, renderTemplate, companyValues } = require('../ops/documents');
const { textToHtml } = require('../routes/ops/print');
const { signingRecord, signingRecordHtml, signedAgreementHtml, signedCopyFileName, signedCopyKey } = require('../ops/signedAgreement');
/* eslint-enable @typescript-eslint/no-var-requires */

test('the typed name matches the record whatever the case, spacing or phone punctuation', () => {
  assert.ok(sameName('  ana   SILVA ', 'Ana Silva'));
  assert.ok(sameName('Mary O’Brien', "Mary O'Brien"), 'curly apostrophe from a phone keyboard');
  assert.ok(sameName('Jean‐Luc Picard', 'Jean-Luc Picard'), 'unicode hyphen');
  assert.ok(sameName('Zoë Ball', 'Zoë Ball'), 'accent typed as one character or two');
  assert.ok(!sameName('Ana', 'Ana Silva'), 'first name alone is not a match');
  assert.ok(!sameName('Ana Silvia', 'Ana Silva'));
  assert.equal(normaliseName(' A  B '), 'a b');
});

test('a merged name is escaped when the agreement is shown, however it is written', () => {
  const evil = '<script>alert(1)</script> **<img src=x onerror=alert(2)>**';
  const body = renderTemplate(DEFAULT_TEMPLATES.ZERO_HOURS_AGREEMENT.body, {
    ...companyValues(), 'worker.name': evil, 'worker.number': 'VW-0001', today: 'today', 'doc.version': 1, 'doc.effectiveDate': 'today',
  });
  const html = textToHtml(body);
  assert.ok(!html.includes('<script>'), 'no script tag');
  assert.ok(!html.includes('<img'), 'no img tag, even inside bold markers');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('<strong>Signed for and on behalf of Vergo Ltd</strong>'), 'bold still works');
  assert.ok(!html.includes('[not recorded'), 'every placeholder filled');
});

test('bold markers only ever add <strong>', () => {
  assert.equal(textToHtml('a **b** c'), '<p>a <strong>b</strong> c</p>');
  assert.equal(textToHtml('**<b>x</b>**'), '<p><strong>&lt;b&gt;x&lt;/b&gt;</strong></p>');
  assert.equal(textToHtml('no ** pair'), '<p>no ** pair</p>');
});

const ctx: SigningContext = {
  workerName: 'Ana <b>Silva</b>', workerEmail: 'a@example.com', workerRef: 'VW-0007',
  templateTitle: 'VERGO Casual Worker Agreement', kid: { version: 2, acknowledgedAt: new Date('2026-12-16T09:00:00Z') },
};
const signed = {
  id: 'doc1', userId: 'user1', type: 'ZERO_HOURS_AGREEMENT', version: 3, status: 'ACCEPTED',
  issuedAt: new Date('2026-12-16T08:00:00Z'), acceptedAt: new Date('2026-12-16T10:00:00Z'),
  acceptedName: '<script>x</script>', acceptanceStatement: 'I confirm I have read and agree to the VERGO Casual Worker Agreement.',
  acceptanceMethod: 'Electronic signature via secure link', acceptanceRecordedBy: null,
  acceptanceIp: '203.0.113.9', acceptanceUserAgent: 'Mozilla/5.0 "><svg onload=alert(1)>',
  signerAddress: '1 <i>Test</i> Street, London E1 1AA', workingTimeOptOut: true, signedCopyKey: null,
  bodySha256: 'abc123', renderedBody: '# Casual Worker Agreement\n\nHello **{{x}}**',
} as unknown as WorkerDocument;

test('the signing record holds everything the brief asks for, escaped', () => {
  const labels = signingRecord(signed, ctx).map(([k]: [string, string]) => k);
  for (const label of ['Signed electronically by', 'Home address given', 'Signed at', '48-hour opt-out (Schedule 2)', 'Key Information Document', 'IP address', 'Browser', 'Template', 'Agreement reference', 'Text fingerprint (SHA-256)']) {
    assert.ok(labels.includes(label), label);
  }
  const html = signingRecordHtml(signed, ctx);
  assert.ok(!/<script|<svg|<i>|<b>/.test(html), html);
  assert.ok(html.includes('Yes: opted out of the 48-hour average week'));
  assert.ok(html.includes('VW-0007'));
  assert.ok(html.includes('version 3'));
  const page = signedAgreementHtml(signed, ctx);
  assert.ok(!/<script/i.test(page), 'the archived copy carries no script at all');
  assert.ok(!page.includes('{{worker'), 'no unfilled merge tags');
});

test('nothing is shown as a signing record before signing', () => {
  const issued = { ...signed, status: 'ISSUED', acceptedAt: null } as unknown as WorkerDocument;
  assert.equal(signingRecordHtml(issued, ctx), '');
});

test('the signed copy lives at contracts/{workerId}/{agreementId}.html with a safe file name', () => {
  assert.equal(signedCopyKey(signed), 'contracts/user1/doc1.html');
  assert.equal(signedCopyFileName(ctx, 3), 'VERGO-Casual-Worker-Agreement-v3-Ana-b-Silva-b.html');
});
