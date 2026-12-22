/**
 * What a buyer is told where they decide: a whole night's price, a client's
 * words, the way out. All of it worked from config or Admin > Site content.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

process.env.JWT_SECRET ||= 'test-secret-0123456789-abcdefghij';
process.env.SESSION_SECRET ||= 'test-session-0123456789-abcdefghij';
process.env.DATABASE_URL ||= 'postgresql://user:pass@127.0.0.1:1/none';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { renderView } = require('../site/view') as typeof import('../site/view');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PRICING, SITE_TERMS } = require('../config/pricing') as typeof import('../config/pricing');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { exampleBooking } = require('../site/content') as typeof import('../site/content');

const strip = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test("the rates show a whole night's price, worked from the rate card, with no guest count", () => {
  const ex = exampleBooking();
  // 4 people x 5 hours.
  assert.equal(ex.standard, `£${20 * PRICING.standardRate}`);
  assert.equal(ex.premium, PRICING.premiumEnabled ? `£${20 * PRICING.premiumRate}` : null);
  assert.doesNotMatch(ex.team, /guest/i);
  const was = PRICING.standardRate;
  try {
    PRICING.standardRate = 30;
    assert.equal(exampleBooking().standard, '£600');
  } finally {
    PRICING.standardRate = was;
  }
  for (const [view, path] of [['hire', '/hire'], ['birmingham', '/birmingham']] as const) {
    const html = renderView(view, { path });
    assert.ok(strip(html).includes(`${ex.team}: ${ex.standard}`), path);
  }
});

test('/hire shows the reviews ticked for it, before the rates', () => {
  const html = renderView('hire', { path: '/hire' });
  const reviews = html.indexOf('data-block="testimonials"');
  assert.ok(reviews > 0 && reviews < html.indexOf('data-block="rates"'));
  assert.ok(html.includes('Dan Barraclough'));
});

test('the rate terms lead with what is free, and leave nothing out', () => {
  const html = renderView('hire', { path: '/hire' });
  const list = html.slice(html.indexOf('class="rate-terms"'), html.indexOf('</ul>', html.indexOf('class="rate-terms"')));
  const items = [...list.matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1]);
  assert.equal(items.length, 10);
  assert.equal(items[0], 'No booking or uniform fees');
  assert.equal(items[1], `Cancellation: ${SITE_TERMS.cancellation}`);
  for (const part of ['minimum', 'Overruns', 'after midnight', 'Chefs', 'Deposit', 'Payment', 'Weddings booked 6 months', 'Travel: No travel charge in London']) assert.ok(items.some((i) => i.includes(part)), part);
});

test('/book gives the cancellation terms in full by the button, and no typed price: the total is worked in the browser', () => {
  const html = renderView('book', { path: '/book' });
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  const after = strip(main.slice(main.indexOf('id="bookSend"')));
  const terms = SITE_TERMS.cancellation;
  assert.ok(after.includes(`Cancellation: ${terms.charAt(0).toLowerCase()}${terms.slice(1)}`));
  assert.doesNotMatch(strip(main), /£/);
  assert.match(main, /id="bookDone"[^>]*hidden/);
  assert.match(main, /id="bookRecapTotal" hidden/);
  // The roles quoted per booking are marked, so they're never in the total.
  assert.deepEqual([...main.matchAll(/data-role="([^"]*)" data-quoted/g)].map((m) => m[1]), ['Set-up and pack-down crew', 'Cleaners', 'Security']);
  // These have a rate of their own, read from the config by name (chefs priced from 22 Dec 2026).
  assert.deepEqual([...main.matchAll(/data-role="([^"]*)" data-rate="(\w+)"/g)].map((m) => [m[1], m[2]]), [['Cocktail specialists', 'premiumRate'], ['Baristas', 'baristaRate'], ['Event supervisors', 'supervisorRate'], ['Event managers', 'eventManagerRate'], ['Chefs', 'chefFromRate']]);
  assert.match(main, /name="guestCount"/);
  assert.match(main, /<textarea[^>]*name="notes"/);
  assert.ok(html.indexOf('/pages/js/quote-calc.js') < html.indexOf('/pages/js/book.js'));
});

test('the Terms carry the deposit the rates advertise', () => {
  assert.ok(strip(renderView('terms', { path: '/terms' })).includes(`A refundable deposit of ${PRICING.depositPct}% of the agreed total confirms your booking and goes towards the total.`));
});

test("New Year's Eve is priced: the usual rates, the surcharge and a worked night", () => {
  const text = strip(renderView('special-events/new-years-eve', { path: '/special-events/new-years-eve' }));
  // 4 people x 7 hours, with half as much again on the 3 hours from 10pm.
  assert.ok(text.includes(`6pm to 1am: £${4 * (7 * PRICING.standardRate + 3 * PRICING.standardRate * (PRICING.newYearsEveMultiplier - 1))}`));
  assert.ok(text.includes('From 10pm to the end of the shift: +50%'));
  assert.doesNotMatch(text, /quoted on request/i);
});

test('the homepage gives the Google rating with its count', () => {
  assert.match(strip(renderView('index', { path: '/' })), /5\.0 (★ )?from 3 Google reviews/); // The star is Google yellow, beside its G.
});

test('no page pushes with a countdown, a fake queue or made-up scarcity', () => {
  for (const [view, path] of [['index', '/'], ['hire', '/hire'], ['book', '/book'], ['birmingham', '/birmingham']] as const) {
    assert.doesNotMatch(strip(renderView(view, { path })), /only \d+ (left|remaining)|people (are )?(viewing|looking)|hurry|offer ends|last chance/i, path);
  }
});

test('every Our work page carries a client and prices you can read on Paper', () => {
  const css = readFileSync(join(process.cwd(), 'public/pages/css/service.css'), 'utf8');
  assert.match(css, /\.on-paper \.svc-role-price \{ color: var\(--vg-link-on-paper\)/);
  assert.ok(renderView('our-work', { path: '/our-work' }).includes('class="lead-review"'));
});

test('the Call Sheet and the confirmation email use the reply time and cancellation terms from settings', () => {
  const planner = readFileSync(join(process.cwd(), 'public/pages/js/planner.js'), 'utf8');
  assert.match(planner, /cfg\.terms\.cancellation/);
  assert.doesNotMatch(readFileSync(join(process.cwd(), 'src/routes/quotes.ts'), 'utf8'), /We'll reply as soon as we can/);
});

test('the apply form checks every box it calls needed, the age and privacy ticks included', () => {
  const html = renderView('work/apply', { path: '/work/apply' });
  const js = readFileSync(join(process.cwd(), 'public/pages/js/work-apply.js'), 'utf8');
  const form = html.slice(html.indexOf('id="applyForm"'), html.indexOf('</form>'));
  const needed = [...form.matchAll(/<input[^>]*name="(\w+)"[^>]*\srequired/g)].map((m) => m[1]);
  assert.deepEqual(needed, ['firstName', 'lastName', 'email', 'phone', 'postcode', 'ageConfirm', 'consent']); // The CV is optional (Dec 2026).
  const checks = js.slice(js.indexOf('function findProblems'), js.indexOf('function markProblem'));
  for (const name of needed) assert.ok(checks.includes(name === 'cvFile' ? 'cvFileInput' : name), name);
});
