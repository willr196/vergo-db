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
    ['Kitchen porters', '£21/hr'], ['Chefs', '£28/hr'],
    ['Event supervisors', '£28/hr'], ['Event managers', '£32/hr'],
    ['Set-up and pack-down crew', 'Quoted'], ['Cleaners', 'Quoted'], ['Themed staff and characters', 'Quoted'], ['Something else', 'Quoted'],
  ]);
  for (const [, rate] of rows) assert.doesNotMatch(rate, /£0\b/);
  // The roles quoted per booking are marked, so they're never in the total.
  assert.deepEqual([...main.matchAll(/data-role="([^"]*)" data-key="\w+" data-quoted/g)].map((m) => m[1]), ['Set-up and pack-down crew', 'Cleaners', 'Themed staff and characters']);
  // Security came off the standard offering (owner, 23 Dec 2026).
  assert.doesNotMatch(strip(main), /Security/);
  // These have a rate of their own, read from the config by name (chefs priced from 22 Dec 2026).
  assert.deepEqual([...main.matchAll(/data-role="([^"]*)" data-key="\w+" data-rate="(\w+)"/g)].map((m) => [m[1], m[2]]), [['Cocktail specialists', 'premiumRate'], ['Baristas', 'baristaRate'], ['Chefs', 'chefFromRate'], ['Event supervisors', 'supervisorRate'], ['Event managers', 'eventManagerRate']]);
  // Ordinary bar versus cocktails, supervisor versus manager, staffing versus supply.
  const text = strip(main);
  assert.match(text, /Ordinary drinks service: beer, wine, spirits and simple mixed drinks\./);
  assert.match(text, /A cocktail menu, made to order/);
  assert.match(text, /Leads the staff on the floor and works alongside them\./);
  assert.match(text, /Runs the whole team and the timings, and is your one contact on the day\./);
  assert.match(text, /The bar, the stock and the glasses are yours unless a written quote says otherwise\./);
  assert.match(text, /Food, ingredients and equipment aren't included unless a written quote says so\./);
  assert.match(text, /Help me choose/);
  assert.match(text, /You asked for[\s\S]*We suggest[\s\S]*We confirm/);
  // The rates it was drawn with, for book.js to compare with the browser's config.
  const drawn = JSON.parse(main.match(/data-rates="([^"]*)"/)![1].replace(/&quot;/g, '"'));
  assert.deepEqual(drawn, { standardRate: 21, premiumRate: 26, chefFromRate: 28, supervisorRate: 28, eventManagerRate: 32, baristaRate: 22, mixedTeamPricing: false });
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

test('/hire/weddings leads with 30, 75 and 150 guests, seated or buffet; 250 and over is a conversation; one example is worked in full', () => {
  const html = renderView('service', { path: '/hire/weddings' });
  const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
  const text = strip(main);
  assert.deepEqual([...main.matchAll(/<h3 class="svc-example-guests">(\d+) guests<\/h3>/g)].map((m) => Number(m[1])), [30, 75, 150]);
  assert.doesNotMatch(text, /450/);
  assert.match(html, /<meta name="description" content="[^"]*30, 75 and 150 guests/);
  // Seated or buffet, each a plan to open.
  assert.match(text, /Seated or a buffet, it's the same team\./);
  assert.equal((main.match(/Plan it as a buffet/g) || []).length, 2);
  assert.match(text, /250 guests or more\? Let's talk it through/);
  assert.match(main, /href="\/message\?context=Large%20wedding"/);
  // The worked example adds up, and says what it assumes.
  const worked = main.slice(main.indexOf('class="svc-worked"'), main.indexOf('</details>', main.indexOf('class="svc-worked"')));
  const amounts = [...worked.matchAll(/<li><span>[^<]*<\/span> <span>£([\d,.]+)<\/span><\/li>/g)].map((m) => Number(m[1].replace(/,/g, '')));
  const total = Number(worked.match(/Estimated total<\/span> <span>£([\d,.]+)/)![1].replace(/,/g, ''));
  assert.equal(amounts.length, 3);
  assert.equal(amounts.reduce((a, b) => a + b, 0), total);
  assert.equal(total, 1664);
  assert.match(strip(worked), /25% deposit £416, balance £1,248\./);
  assert.match(strip(worked), /Assumes: 15:00 to 23:00[^.]*Premium rate[^.]*seated meal, one waiting staff per 15 guests[^.]*no early-booking discount/);
  // No contradiction: an event manager from 100 guests, as the 150-guest team has and the 75 doesn't.
  assert.match(text, /with an event manager from 100 guests/);
  // The early-booking discount stays.
  assert.match(text, /Weddings booked 6 months or more ahead: 10% off waiting and bar staff\./);
});

test('the proposed payment policy is a local preview only: the live Terms stay the default, and production ignores the switch', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { paymentPolicy, PROPOSED_PAYMENT } = require('../config/pricing') as typeof import('../config/pricing');
  const was = { policy: process.env.VERGO_PAYMENT_POLICY, env: process.env.NODE_ENV };
  try {
    delete process.env.VERGO_PAYMENT_POLICY;
    assert.equal(paymentPolicy(), 'live');
    const live = strip(renderView('terms', { path: '/terms' }));
    assert.match(live, /Your first booking is paid in advance once we have confirmed it; after that, invoices are payable within 14 days of the invoice date\./);
    assert.ok(!live.includes(PROPOSED_PAYMENT.termsParagraph));
    process.env.VERGO_PAYMENT_POLICY = 'proposed';
    assert.equal(paymentPolicy(), 'proposed');
    assert.ok(strip(renderView('terms', { path: '/terms' })).includes(PROPOSED_PAYMENT.termsParagraph));
    process.env.NODE_ENV = 'production';
    assert.equal(paymentPolicy(), 'live', 'never in production');
  } finally {
    if (was.policy === undefined) delete process.env.VERGO_PAYMENT_POLICY; else process.env.VERGO_PAYMENT_POLICY = was.policy;
    if (was.env === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = was.env;
  }
});
