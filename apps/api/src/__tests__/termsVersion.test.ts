/**
 * The published terms of business (src/site/termsVersion.ts) and the migration
 * that publishes them: the JSON in the SQL is exactly what the code builds, so
 * a booking records the same terms the /terms page shows.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.JWT_SECRET ||= 'test-secret-0123456789-abcdefghij';
process.env.SESSION_SECRET ||= 'test-session-0123456789-abcdefghij';
process.env.DATABASE_URL ||= 'postgresql://user:pass@127.0.0.1:1/none';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { TERMS_VERSION, TERMS_EFFECTIVE_DATE, termsSections } = require('../site/termsVersion') as typeof import('../site/termsVersion');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PRICING, BOOKING_TERMS } = require('../config/pricing') as typeof import('../config/pricing');

const sql = fs.readFileSync(path.join(process.cwd(), 'prisma', 'migrations', '20261230110000_terms_v11', 'migration.sql'), 'utf8');

test('the v11 migration publishes exactly the sections the code builds', () => {
  assert.equal(TERMS_VERSION, 'v11');
  const m = sql.match(/'(\[\{"key":"rates-and-charges"[\s\S]*?\])'::jsonb/);
  assert.ok(m, 'the sections JSON is in the migration');
  assert.deepEqual(JSON.parse(m![1].replace(/''/g, "'")), termsSections());
  assert.match(sql, /'v11', CURRENT_DATE/, 'dated the day it is deployed');
  assert.ok(TERMS_EFFECTIVE_DATE >= BOOKING_TERMS.from);
  assert.match(sql, /ON CONFLICT \("version"\) DO NOTHING/);
});

test('v11 has the 30 December rates and carries the deposit, the balance date and the cancellation scale', () => {
  const all = JSON.stringify(termsSections());
  assert.match(all, /Chefs and cooks: £28\.00 per hour/);
  assert.match(all, /Event supervisors: £26\.00 per hour/);
  assert.match(all, /Kitchen porters: £19\.00 per hour/);
  assert.doesNotMatch(all, /for waiting staff, bar staff, kitchen porters/);
  assert.match(all, /deposit of 25% of the agreed total/);
  assert.doesNotMatch(all, /£18\.50|plus VAT|from £28/);
  assert.equal(PRICING.depositPct, 25);
  assert.match(all, /The rest is due 7 days before your event/);
  assert.match(all, /Less than 48 hours: 100% of the total/);
  assert.doesNotMatch(all, /first booking|upfront|48h/i);
  assert.deepEqual(termsSections().map((s) => s.key), ['rates-and-charges', 'changes-and-cancellation', 'payment']);
});
