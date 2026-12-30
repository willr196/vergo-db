/**
 * Payment and cancellation for one-off events (owner, 27 Dec 2026): the brief's
 * own checks, on the 75-guest seated wedding, 15:00 to 23:00, £1,608.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { BOOKING_TERMS, SITE_TERMS, cancellationCharge, cancellationSummary, depositFor, paymentSchedule, paymentSummary } from '../config/pricing';
import { SITE } from '../site/content';
import { siteConfig } from '../site/siteConfig';
import { renderView } from '../site/view';

/* eslint-disable @typescript-eslint/no-require-imports */
const engine = require(path.join(process.cwd(), 'public', 'pages', 'js', 'planner-engine.js'));
const calc = require(path.join(process.cwd(), 'public', 'pages', 'js', 'quote-calc.js'));
/* eslint-enable @typescript-eslint/no-require-imports */

const TOTAL = 160800;
const START = '2027-07-24T15:00';
// Booked under six months ahead, so there's no early-booking discount.
const TODAY = '2027-03-01';
const wedding = (date: string | null, today = TODAY) => {
  const state = { ...engine.emptyState(), event: 'wedding', guests: { exact: 75 }, date, city: 'london', need: 'right_team', start: '15:00', end: '23:00' };
  const cfg = siteConfig();
  return { state, cfg, sheet: engine.buildSheet(state, cfg, calc, today) };
};

test('the short lines read as the brief has them', () => {
  assert.equal(SITE_TERMS.paymentTerms, '25% deposit to book, the rest 7 days before. Booking within 7 days? Paid in full to confirm.');
  assert.equal(SITE_TERMS.cancellation, 'Free up to 14 days before. 25% inside 14 days, 50% inside 7 days, 100% inside 48 hours.');
  // Every figure follows the config.
  const other = { ...BOOKING_TERMS, depositPct: 30, balanceDaysBefore: 10, cancellation: [{ noticeHours: 240, pct: 40 }, { noticeHours: 24, pct: 90 }] };
  assert.equal(paymentSummary(other), '30% deposit to book, the rest 10 days before. Booking within 10 days? Paid in full to confirm.');
  assert.equal(cancellationSummary(other), 'Free up to 10 days before. 40% inside 10 days, 90% inside 24 hours.');
});

test('deposit £402, balance £1,206', () => {
  assert.deepEqual(depositFor(1608), { deposit: 402, balance: 1206 });
  assert.equal(wedding('2027-07-24').sheet.estimate.amount, 1608);
});

test('what cancelling costs, by notice, to the minute at each edge', () => {
  const cases: Array<[string, string, number]> = [
    ['14 days before', '2027-07-10T15:00', 0],
    ['a minute inside 14 days', '2027-07-10T15:01', 40200],
    ['10 days before', '2027-07-14T15:00', 40200],
    ['exactly 7 days before', '2027-07-17T15:00', 40200],
    ['a minute inside 7 days', '2027-07-17T15:01', 80400],
    ['3 days before', '2027-07-21T15:00', 80400],
    ['exactly 48 hours before', '2027-07-22T15:00', 80400],
    ['a minute inside 48 hours', '2027-07-22T15:01', 160800],
    ['the day before', '2027-07-23T15:00', 160800],
    ['after it started', '2027-07-24T16:00', 160800],
  ];
  for (const [name, at, pence] of cases) assert.equal(cancellationCharge(TOTAL, START, at).chargePence, pence, name);
  // The clocks go forward on 28 March 2027: 7 days is still the same time a week earlier.
  assert.equal(cancellationCharge(TOTAL, '2027-03-30T12:00', '2027-03-23T12:00').pct, 25);
  assert.throws(() => cancellationCharge(TOTAL, START, 'yesterday'));
});

test('the balance date, on the server and in the browser', () => {
  for (const [event, today] of [['2027-07-24', TODAY], ['2027-07-24', '2027-07-16'], ['2027-07-24', '2027-07-17'], ['2027-01-03', '2026-12-20'], ['2028-03-01', '2028-01-01']]) {
    const server = paymentSchedule(event, today);
    const browser = calc.paymentSchedule(event, today, BOOKING_TERMS.balanceDaysBefore);
    assert.deepEqual({ full: browser.full, due: browser.due }, server, `${event} from ${today}`);
  }
  assert.equal(calc.paymentSchedule('2027-07-24', TODAY, 7).dueLabel, 'Sat 17 Jul 2027');
  assert.equal(paymentSchedule('2027-07-24', '2027-07-16').full, false, '8 days away');
  assert.equal(paymentSchedule('2027-07-24', '2027-07-17').full, true, 'exactly 7 days away');
});

test('the Call Sheet: deposit, balance and its date; the full amount when close; words with no date', () => {
  const far = wedding('2027-07-24');
  const d = far.sheet.estimate.deposit;
  assert.deepEqual([d.deposit, d.balance, d.due], [402, 1206, 'Balance due Sat 17 Jul 2027']);
  assert.match(engine.summaryText(far.state, far.sheet, far.cfg, ''), /25% deposit: £402\. Balance due Sat 17 Jul 2027: £1,206\./);
  // The year is on the sheet and in the WhatsApp message.
  assert.match(far.sheet.headline, /Sat 24 Jul 2027/);
  assert.equal(far.sheet.summary.find((s: { key: string }) => s.key === 'date').value, 'Sat 24 Jul 2027');
  assert.match(engine.whatsappText(far.state, far.sheet, 'https://vergoltd.com/plan#x'), /Sat 24 Jul 2027/);

  const near = wedding('2027-03-06');
  assert.equal(near.sheet.estimate.deposit.full, true);
  assert.equal(near.sheet.estimate.deposit.text, 'Full amount due to confirm');
  assert.equal(near.sheet.estimate.deposit.deposit, undefined);
  assert.match(engine.summaryText(near.state, near.sheet, near.cfg, ''), /Full amount due to confirm: £1,608\./);

  for (const none of [null, 'tbc']) assert.equal(wedding(none).sheet.estimate.deposit.due, 'Balance due 7 days before your event');
});

test('/terms sets out sections 3 and 4, and /work gives an address that exists', () => {
  const text = renderView('terms', { path: '/terms' }).replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ');
  for (const line of [
    'The rest is due 7 days before your event. If your event is 7 days away or less when we confirm it, the full amount is due to confirm the booking.',
    "we'll remind you and give you 24 hours to pay",
    'Regular staffing is invoiced on the terms we agree with you in writing.',
    '14 days or more: nothing, and we refund your deposit in full',
    'Less than 14 days but at least 7 days: 25% of the total',
    'Less than 7 days but at least 48 hours: 50% of the total',
    'Less than 48 hours: 100% of the total',
    'the same scale applies to the people you remove',
    "If we have to cancel, we refund everything you've paid.",
    'the cancellation charges in section 4 still apply',
    'statutory rights',
    'Late Payment of Commercial Debts',
    'Travel:',
  ]) assert.ok(text.includes(line), line);
  // jobs@vergoltd.com has no mailbox yet, so applicants get the main address.
  const work = renderView('work', { path: '/work' });
  assert.ok(work.includes(`href="mailto:${SITE.publicEmail}"`));
  assert.ok(!work.includes('jobs@vergoltd.com'));
});
