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
const { PRICING, SITE_TERMS } = require('../config/pricing') as typeof import('../config/pricing');

const sql = fs.readFileSync(path.join(process.cwd(), 'prisma', 'migrations', '20261222180000_terms_v9', 'migration.sql'), 'utf8');

test('the v9 migration publishes exactly the sections the code builds', () => {
  assert.equal(TERMS_VERSION, 'v9');
  const m = sql.match(/'(\[\{"key":"rates-and-charges"[\s\S]*?\])'::jsonb/);
  assert.ok(m, 'the sections JSON is in the migration');
  assert.deepEqual(JSON.parse(m![1].replace(/''/g, "'")), termsSections());
  assert.ok(sql.includes(`'${TERMS_EFFECTIVE_DATE}'`));
  assert.match(sql, /ON CONFLICT \("version"\) DO NOTHING/);
});

test('v9 carries the 22 December rates, the 25% deposit, and payment terms that put the deposit inside the upfront payment', () => {
  const all = JSON.stringify(termsSections());
  assert.match(all, /Chefs and cooks: £28\.00 per hour/);
  assert.match(all, /Event supervisors: £28\.00 per hour/);
  assert.match(all, /deposit of 25% of the agreed total/);
  assert.doesNotMatch(all, /£18\.50|plus VAT|from £28/);
  assert.equal(PRICING.depositPct, 25);
  assert.match(SITE_TERMS.paymentTerms, /25% deposit counts towards it/);
  // The migration only replaces the payment wording where it is still the old default.
  assert.match(sql, /->> 'paymentTerms' = 'First booking upfront, then invoices due within 14 days\.'/);
  assert.ok(sql.includes(SITE_TERMS.paymentTerms), 'the new wording is the default');
  assert.deepEqual(termsSections().map((s) => s.key), ['rates-and-charges', 'changes-and-cancellation', 'payment']);
});
