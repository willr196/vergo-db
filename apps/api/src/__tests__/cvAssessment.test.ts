import test from 'node:test';
import assert from 'node:assert/strict';
import { CV_DIMENSIONS, scoreFromRatings, levelForScore } from '../config/cvAssessment';

process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://user:pass@localhost:5432/vergo_test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-please-change-123456';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-jwt-refresh-secret-please-change-123456';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { needsAssessment, cvContentFromBytes } = require('../services/cvAssessment');

const all = (rating: number) => Object.fromEntries(CV_DIMENSIONS.map((d) => [d.key, { rating }]));

test('the weights add up to 100', () => {
  assert.equal(CV_DIMENSIONS.reduce((sum, d) => sum + d.weight, 0), 100);
});

test('score runs 0 to 100 from the ratings, weighted', () => {
  assert.equal(scoreFromRatings(all(0)), 0);
  assert.equal(scoreFromRatings(all(5)), 100);
  assert.equal(scoreFromRatings(all(3)), 60);
  // Only the heaviest dimension at 5: its weight is the score.
  const heaviest = [...CV_DIMENSIONS].sort((a, b) => b.weight - a.weight)[0];
  assert.equal(scoreFromRatings({ [heaviest.key]: { rating: 5 } }), heaviest.weight);
});

test('out-of-range and missing ratings are clamped, not trusted', () => {
  assert.equal(scoreFromRatings(all(9)), 100);
  assert.equal(scoreFromRatings(all(-2)), 0);
  assert.equal(scoreFromRatings({}), 0);
  assert.equal(scoreFromRatings({ roleExperience: { rating: Number.NaN } }), 0);
});

test('levels follow the score bands', () => {
  assert.equal(levelForScore(0), 'New');
  assert.equal(levelForScore(24), 'New');
  assert.equal(levelForScore(25), 'Some');
  assert.equal(levelForScore(50), 'Experienced');
  assert.equal(levelForScore(75), 'Senior');
  assert.equal(levelForScore(100), 'Senior');
});

test('which CVs still need reading', () => {
  const now = Date.now();
  const base = { id: 'a', cvKey: 'cv/2026/12/x.pdf' };
  assert.equal(needsAssessment({ ...base, cvAssessment: null }, now), true);
  assert.equal(needsAssessment({ ...base, cvKey: '', cvAssessment: null }, now), false, 'no CV');
  assert.equal(needsAssessment({ ...base, cvKey: 'none', cvAssessment: null }, now), false, 'placeholder key');
  const done = { cvKey: base.cvKey, status: 'DONE', startedAt: new Date(now) };
  assert.equal(needsAssessment({ ...base, cvAssessment: done }, now), false);
  assert.equal(needsAssessment({ ...base, cvAssessment: { ...done, cvKey: 'cv/old.pdf' } }, now), true, 'new CV');
  assert.equal(needsAssessment({ ...base, cvAssessment: { ...done, status: 'FAILED' } }, now), true);
  assert.equal(needsAssessment({ ...base, cvAssessment: { ...done, status: 'UNREADABLE' } }, now), false);
  assert.equal(needsAssessment({ ...base, cvAssessment: { ...done, status: 'PENDING' } }, now), false, 'being read');
  const old = new Date(now - 60 * 60 * 1000);
  assert.equal(needsAssessment({ ...base, cvAssessment: { ...done, status: 'PENDING', startedAt: old } }, now), true, 'cut off by a restart');
});

test('file types: PDF goes as a document, old .doc and junk are unreadable', async () => {
  const pdf = await cvContentFromBytes(Buffer.from('%PDF-1.7\n...'));
  assert.equal(pdf.kind, 'pdf');
  const doc = await cvContentFromBytes(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]));
  assert.equal(doc.kind, 'unreadable');
  assert.match(doc.reason, /\.doc/);
  const junk = await cvContentFromBytes(Buffer.from('hello'));
  assert.equal(junk.kind, 'unreadable');
  const brokenZip = await cvContentFromBytes(Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]));
  assert.equal(brokenZip.kind, 'unreadable');
});

/** A one-file zip, stored uncompressed. claimed: the unpacked size its index gives. */
function zipOf(name: string, body: string, claimed = Buffer.byteLength(body)) {
  const data = Buffer.from(body);
  const crc = require('node:zlib').crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18); local.writeUInt32LE(claimed, 22); local.writeUInt16LE(name.length, 26);
  const index = Buffer.alloc(46);
  index.writeUInt32LE(0x02014b50, 0); index.writeUInt16LE(20, 4); index.writeUInt16LE(20, 6); index.writeUInt32LE(crc, 16);
  index.writeUInt32LE(data.length, 20); index.writeUInt32LE(claimed, 24); index.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(30 + name.length + data.length, 16);
  return Buffer.concat([local, Buffer.from(name), data, index, Buffer.from(name), end]);
}

test('a Word CV is read as text; one that unpacks to a huge size is never opened', async () => {
  const xml = '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Bar staff, 2024</w:t></w:r></w:p></w:body></w:document>';
  assert.deepEqual(await cvContentFromBytes(zipOf('word/document.xml', xml)), { kind: 'text', data: 'Bar staff, 2024' });
  const bomb = await cvContentFromBytes(zipOf('word/document.xml', xml, 2_000_000_000));
  assert.deepEqual(bomb, { kind: 'unreadable', reason: 'The Word document is too big to open.' });
});

test('a role score swaps in that role\'s rating; the rest count the same', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { roleScoreFor } = require('../services/cvAssessment');
  const a = {
    status: 'DONE',
    ratings: all(3),
    facts: { roles: [{ role: 'Bar staff', rating: 5 }, { role: 'Kitchen porters', rating: 0 }, { role: 'Waiter' }] }
  };
  assert.equal(roleScoreFor(a, ['Bartender', 'bar  staff']), 72, 'bar: 30 for the role + 42 shared');
  assert.equal(roleScoreFor(a, ['Kitchen porters']), 42, 'kitchen: 0 for the role');
  assert.equal(roleScoreFor(a, ['Waiter']), null, 'read before per-role ratings: falls back');
  assert.equal(roleScoreFor({ ...a, status: 'PENDING' }, ['Bar staff']), null);
});

test('screening: only the checks Claude answered true become flags', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { flagsFromScreening } = require('../services/cvAssessment');
  assert.deepEqual(flagsFromScreening({
    noRelevantExperience: { flagged: true, reason: 'Only office work.' },
    tooVague: { flagged: false, reason: '' },
    poorPresentation: { flagged: true, reason: '  ' }
  }), [
    { code: 'noRelevantExperience', reason: 'Only office work.' },
    { code: 'poorPresentation', reason: 'Poor presentation' }
  ]);
  assert.deepEqual(flagsFromScreening(undefined), []);
  // 'unreadable' is the server's call, never Claude's.
  assert.deepEqual(flagsFromScreening({ unreadable: { flagged: true, reason: 'x' } }), []);
});
