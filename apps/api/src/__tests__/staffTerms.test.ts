/**
 * The staff area's "Your pay and terms" (config/staffTerms.ts): built from
 * config and Ops > Settings, never typed. Pure, no database.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { staffTerms } from '../config/staffTerms';
import { ON_COSTS, PRICING } from '../config/pricing';

test('monthly pay on a set day names the next pay day', () => {
  const t = staffTerms({ payFrequency: 'monthly', payDayOfMonth: 29 }, '2026-12-13');
  assert.equal(t.nextPayDay, '2026-12-29');
  assert.match(t.lines.find((l) => l.key === 'pay')!.text, /monthly\. Your next pay day is Tue 29 Dec\./);
});

test('after this month\'s pay day the next is next month\'s; February pays by the 28th', () => {
  assert.equal(staffTerms({ payFrequency: 'monthly', payDayOfMonth: 29 }, '2026-12-30').nextPayDay, '2027-01-29');
  assert.equal(staffTerms({ payFrequency: 'monthly', payDayOfMonth: 31 }, '2027-02-01').nextPayDay, '2027-02-28');
});

test('other pay frequencies say how often, with no date', () => {
  const t = staffTerms({ payFrequency: 'weekly', payDayOfMonth: null }, '2026-12-13');
  assert.equal(t.nextPayDay, null);
  assert.equal(t.lines.find((l) => l.key === 'pay')!.text, 'You are paid weekly.');
});

test('holiday pay and the minimum come from config', () => {
  const t = staffTerms({ payFrequency: 'monthly', payDayOfMonth: 29 }, '2026-12-13');
  const pct = String(Math.round(ON_COSTS.holidayAccrualRate * 10000) / 100);
  assert.ok(t.lines.find((l) => l.key === 'holiday')!.text.includes(`(${pct}%)`));
  assert.ok(PRICING.minimumChargeHours === 4 ? t.lines.find((l) => l.key === 'minimum')!.text.includes('usually four') : true);
  for (const l of t.lines) assert.ok(!/£\s?\d/.test(l.text), `no typed price: ${l.text}`);
});
