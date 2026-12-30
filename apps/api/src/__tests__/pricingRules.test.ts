/**
 * The review of 22 Dec 2026: chefs and event managers above a Premium waiter,
 * big-booking terms that stay off until the solicitor has read them, and the
 * worker pay line that follows the National Living Wage each April.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET ||= 'test-secret-0123456789-abcdefghij';
process.env.SESSION_SECRET ||= 'test-session-0123456789-abcdefghij';
process.env.DATABASE_URL ||= 'postgresql://user:pass@127.0.0.1:1/none';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PRICING, LARGE_BOOKINGS, nationalLivingWage } = require('../config/pricing') as typeof import('../config/pricing');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { renderView } = require('../site/view') as typeof import('../site/view');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { siteConfig } = require('../site/siteConfig') as typeof import('../site/siteConfig');

const strip = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');

test('chefs start and event managers sit above a Premium waiter', () => {
  assert.ok(PRICING.chefFromRate > PRICING.premiumRate);
  assert.ok(PRICING.eventManagerRate > PRICING.chefFromRate);
});

test('big-booking terms show nowhere until approved, then on the terms, the rates, the planner and the booking form', () => {
  assert.equal(LARGE_BOOKINGS.approved, false, 'off until the solicitor has checked them');
  const pages = () => [strip(renderView('terms', { path: '/terms' })), strip(renderView('service', { path: '/hire/bar-staff' }))];
  for (const p of pages()) assert.doesNotMatch(p, /Bookings of £/);
  assert.equal(siteConfig().terms.largeBookings, null);
  try {
    LARGE_BOOKINGS.approved = true;
    const [terms, rates] = pages();
    assert.match(terms, /Bookings of £2,000 or more: 25% to book, and the balance 30 days before the event\./);
    assert.match(terms, /Bookings of £2,000 or more: free 60\+ days before\./);
    assert.match(rates, /Bookings of £2,000 or more: 25% to book/);
    assert.equal(siteConfig().terms.largeBookings?.fromGBP, 2000);
  } finally {
    LARGE_BOOKINGS.approved = false;
  }
});

test('the worker pay line follows the National Living Wage, £13.21 from 1 April 2027', () => {
  assert.equal(nationalLivingWage('2027-03-31'), 12.71);
  assert.equal(nationalLivingWage('2027-04-01'), 13.21);
  const now = nationalLivingWage();
  assert.ok(strip(renderView('work', { path: '/work' })).includes(`From £${now.toFixed(2)}/hr plus 12.07% holiday pay`));
});
