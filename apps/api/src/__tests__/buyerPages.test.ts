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
const { renderView, renderBlock } = require('../site/view') as typeof import('../site/view');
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
});

test('/hire shows the staff and the reviews ticked for it, with no prices (owner, 30 Dec 2026)', () => {
  const html = renderView('hire', { path: '/hire' });
  assert.ok(html.includes('data-block="testimonials"') && html.includes('Dan Barraclough'));
  for (const [view, path] of [['hire', '/hire'], ['birmingham', '/birmingham']] as const) {
    const page = renderView(view, { path });
    assert.doesNotMatch(page, /data-block="rates"/, path);
    assert.doesNotMatch(strip(page.slice(page.indexOf('<main'), page.indexOf('</main>'))), /£/, path);
  }
  assert.doesNotMatch(renderView('index', { path: '/' }), /hire#rate|>Prices</);
});

test('the rate terms lead with what is free, and leave nothing out', () => {
  const html = renderBlock('rates', {}, { path: '/' })!;
  const list = html.slice(html.indexOf('class="rate-terms"'), html.indexOf('</ul>', html.indexOf('class="rate-terms"')));
  const items = [...list.matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1]);
  assert.equal(items.length, 9);
  assert.equal(items[0], 'No booking or uniform fees');
  assert.equal(items[1], 'Cancellation: free up to 14 days before. 25% inside 14 days, 50% inside 7 days, 100% inside 48 hours.');
  for (const part of ['minimum', 'Overruns', 'after midnight', 'Chefs', 'Payment: 25% deposit to book, the rest 7 days before. Booking within 7 days? Paid in full to confirm.', 'Weddings booked 6 months', 'Travel: No travel charge in London']) assert.ok(items.some((i) => i.includes(part)), part);
});

test('/book gives the cancellation terms in full by the button; its rates come from the config, line by line, and the total is worked in the browser', () => {
  const html = renderView('book', { path: '/book' });
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  const after = strip(main.slice(main.indexOf('id="bookSend"')));
  const terms = SITE_TERMS.cancellation;
  assert.ok(after.includes(`Cancellation: ${terms.charAt(0).toLowerCase()}${terms.slice(1)}`));
  assert.match(main, /id="bookDone"[^>]*hidden/);
  assert.match(main, /id="bookRecapTotal" hidden/);
  // The groups (website brief, 23 Dec 2026), each a <details>, in order.
  assert.deepEqual([...main.matchAll(/<span class="book-group-name">([^<]*)</g)].map((m) => m[1]),
    ['Waiting and front of house', 'Bar', 'Kitchen', 'Event leadership', 'Other requirements']);
  assert.equal((main.match(/<details class="book-group"/g) || []).length, 5);
  // Every role and its rate, as drawn: the level's for the standard roles, their own for the rest, "Quoted" otherwise.
  const rows = [...main.matchAll(/<span class="book-role-name">([^<]*)<\/span><span class="book-role-rate"[^>]*>([^<]*)</g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(rows, [
    ['Waiting staff', '£21/hr'], ['Hosts and front of house', '£21/hr'], ['Runners', '£21/hr'],
    ['Bar staff', '£21/hr'], ['Cocktail specialists', '£26/hr'], ['Baristas', '£22/hr'],
    ['Kitchen porters', '£19/hr'], ['Chefs', '£28/hr'],
    ['Event supervisors', '£26/hr'], ['Event managers', '£32/hr'],
    ['Set-up and pack-down crew', 'Quoted'], ['Cleaners', 'Quoted'], ['Themed staff and characters', 'Quoted'], ['Something else', 'Quoted'],
  ]);
  for (const [, rate] of rows) assert.doesNotMatch(rate, /£0\b/);
  // The roles quoted per booking are marked, so they're never in the total.
  assert.deepEqual([...main.matchAll(/data-role="([^"]*)" data-key="\w+" data-quoted/g)].map((m) => m[1]), ['Set-up and pack-down crew', 'Cleaners', 'Themed staff and characters']);
  // Security came off the standard offering (owner, 23 Dec 2026).
  assert.doesNotMatch(strip(main), /Security/);
  // These have a rate of their own, read from the config by name (chefs priced from 22 Dec 2026).
  assert.deepEqual([...main.matchAll(/data-role="([^"]*)" data-key="\w+" data-rate="(\w+)"/g)].map((m) => [m[1], m[2]]), [['Cocktail specialists', 'premiumRate'], ['Baristas', 'baristaRate'], ['Kitchen porters', 'kitchenPorterRate'], ['Chefs', 'chefFromRate'], ['Event supervisors', 'supervisorRate'], ['Event managers', 'eventManagerRate']]);
  // Ordinary bar versus cocktails, supervisor versus manager, staffing versus supply.
  const text = strip(main);
  assert.match(text, /Ordinary drinks service: beer, wine, spirits and simple mixed drinks\./);
  assert.match(text, /Leads the staff on the floor and works alongside them\./);
  assert.match(text, /Runs the whole team and the timings, and is your one contact on the day\./);
  // Taken off by the owner, 30 Dec 2026.
  assert.doesNotMatch(text, /Kitchen staff work in your kitchen|Open the groups you need|Bar staff serve your drinks|A cocktail menu, made to order/);
  assert.match(text, /Help me choose/);
  assert.match(text, /You asked for[\s\S]*We suggest[\s\S]*We confirm/);
  // The rates it was drawn with, for book.js to compare with the browser's config.
  const drawn = JSON.parse(main.match(/data-rates="([^"]*)"/)![1].replace(/&quot;/g, '"'));
  assert.deepEqual(drawn, { standardRate: 21, premiumRate: 26, chefFromRate: 28, supervisorRate: 26, eventManagerRate: 32, baristaRate: 22, kitchenPorterRate: 19, mixedTeamPricing: false });
  assert.match(main, /name="guestCount"/);
  assert.match(main, /<textarea[^>]*name="notes"/);
  assert.ok(html.indexOf('/pages/js/quote-calc.js') < html.indexOf('/pages/js/book.js'));
});

test('security is off the self-service pages; the live Terms keep their wording, costume commitment included', () => {
  // The website brief (23 Dec 2026): security comes off primary marketing and self-service selection; old
  // URLs, submissions and specialist enquiries stay. Terms changes are proposals only, and themed costume
  // commitments are preserved.
  const text = strip(renderView('terms', { path: '/terms' }));
  assert.ok(text.includes('Cleaners and security are quoted and agreed individually before booking'));
  assert.ok(text.includes('Costumes for themed staff are included in their rate'));
  for (const [view, path] of [['index', '/'], ['birmingham', '/birmingham'], ['book', '/book']] as const) {
    const html = renderView(view, { path });
    assert.doesNotMatch(strip(html.slice(html.indexOf('<main'))), /security/i, path);
    assert.doesNotMatch(html, /cleaners and security/i, path + ' (meta)');
  }
});

test('the Terms carry the deposit the rates advertise', () => {
  assert.ok(strip(renderView('terms', { path: '/terms' })).includes(`A deposit of ${PRICING.depositPct}% of the agreed total confirms your booking and goes towards the total.`));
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
