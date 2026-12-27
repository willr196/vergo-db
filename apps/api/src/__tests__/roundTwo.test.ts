/**
 * Website round 2 (owner's brief, 27 Dec 2026): one price for a booking wherever it's
 * worked out, the review that suits each page, and the three new service pages.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { siteConfig } from '../site/siteConfig';
import { renderView, leadReview, reviewsFor } from '../site/view';
import { defaultTestimonials } from '../site/defaults';
import { sitemapPaths } from '../site/sitemap';

const js = (name: string) => path.join(process.cwd(), 'public', 'pages', 'js', name);
/* eslint-disable @typescript-eslint/no-require-imports */
const engine = require(js('planner-engine.js'));
const calc = require(js('quote-calc.js'));
/* eslint-enable @typescript-eslint/no-require-imports */

const TODAY = '2026-12-27';
type Team = Array<[string, number]>;

function onPlanner(event: string, date: string, start: string, end: string, team: Team) {
  const state = { ...engine.emptyState(), event, date, city: 'london', start, end, roles: team.map(([key, count]) => ({ key, count, source: 'you_asked' })) };
  return engine.buildSheet(state, siteConfig(), calc, TODAY).estimate;
}
/** As book.js estimate() asks for it. */
function onBook(event: string, date: string, start: string, end: string, team: Team) {
  const cfg = siteConfig() as any;
  const lines = team.map(([key, count]) => {
    const role = cfg.planner.roles.find((r: any) => r.key === key);
    return { key, label: role.label, count, senior: role.pricing !== 'standard', rate: role.rateKey ? cfg.rates[role.rateKey] : undefined, premiumRole: role.rateKey === 'premiumRate' };
  });
  const level = cfg.planner.options.events.find((e: any) => e.key === event)?.level || 'standard';
  return calc.priceTeam({ event, date, today: TODAY, level, start, end, lines }, cfg.rates, cfg.terms.earlyBooking);
}

test('the same booking costs the same in the planner and on /book', () => {
  const cases: Array<[string, Parameters<typeof onBook>, number | null]> = [
    ['a wedding 6 months ahead', ['wedding', '2027-07-24', '15:00', '23:00', [['waiting', 5]]], 936],
    ['a wedding, whole team', ['wedding', '2027-07-24', '15:00', '23:00', [['waiting', 5], ['bar', 2], ['kp', 1]]], 1518],
    ['a wedding too soon for the discount', ['wedding', '2027-03-06', '15:00', '23:00', [['waiting', 5]]], 1040],
    ["New Year's Eve", ['private_party', '2026-12-31', '19:00', '01:00', [['waiting', 3], ['bar', 1]]], null],
    ['a finish after midnight', ['corporate', '2027-03-06', '18:00', '01:30', [['waiting', 4], ['chef', 1]]], null],
    ['a wedding past midnight', ['wedding', '2027-08-07', '16:00', '01:00', [['waiting', 6], ['bar', 2]]], null],
    ['a shift under 4 hours', ['corporate', '2027-03-06', '18:00', '20:30', [['waiting', 2]]], 168],
    ['cocktails put it all at Premium', ['private_party', '2027-03-06', '18:00', '23:00', [['cocktail', 1], ['waiting', 2]]], null],
  ];
  for (const [name, args, expected] of cases) {
    const planner = onPlanner(...args);
    const book = onBook(...args);
    assert.equal(book.quote.total, planner.amount, name);
    assert.equal(book.discount?.amount, planner.discount?.amount, `${name}: discount`);
    if (expected !== null) assert.equal(book.quote.total, expected, name);
  }
  const wedding = onBook('wedding', '2027-07-24', '15:00', '23:00', [['waiting', 5]]);
  assert.deepEqual([wedding.lines[0].amount, wedding.discount.amount, wedding.quote.total], [1040, 104, 936]);
});

test('neither page works a price out for itself', () => {
  for (const f of ['book.js', 'planner-engine.js', 'planner.js']) {
    const src = fs.readFileSync(js(f), 'utf8');
    assert.doesNotMatch(src, /quoteShift\(/, f);
  }
  for (const f of ['book.js', 'planner-engine.js']) assert.match(fs.readFileSync(js(f), 'utf8'), /priceTeam\(/, f);
});

test('/book: the planner\'s event types, − and + on every count, and the running total just above the summary', () => {
  const html = renderView('book', { path: '/book' });
  const keys = [...html.matchAll(/<option data-event="(\w+)">([^<]+)</g)].map((m) => m[1]);
  const known = (siteConfig() as any).planner.options.events.map((e: any) => e.key);
  assert.ok(keys.every((k) => known.includes(k)));
  for (const label of ['Festival or outdoor event', 'Trade show or exhibition', 'Brand activation']) assert.ok(html.includes(`>${label}</option>`), label);
  const counts = (html.match(/data-role="|data-custom-count/g) || []).length;
  assert.equal((html.match(/data-step="-1"/g) || []).length, counts);
  assert.equal((html.match(/data-step="1"/g) || []).length, counts);
  const bar = html.indexOf('id="bookRunning"');
  assert.ok(bar > html.indexOf('id="bookNotes"') && bar < html.indexOf('id="bookRecap"') && bar < html.indexOf('id="bookSend"'));
});

test('each page shows the review that suits it, word for word', () => {
  const quoted = (url: string, view = 'service') => [...renderView(view, { path: url }).matchAll(/<figcaption>[\s\S]*?<\/figcaption>/g)]
    .map((m) => m[0].replace(/<[^>]+>/g, '').trim().split(',')[0]).filter((n) => /Dan|Lorraine|Jake/.test(n));
  assert.deepEqual(quoted('/hire/private-parties'), ['Dan Barraclough', 'Lorraine']);
  assert.deepEqual(quoted('/hire/bar-staff'), ['Dan Barraclough']);
  assert.deepEqual(quoted('/hire/waiting-staff'), ['Lorraine']);
  for (const p of ['kitchen-porters', 'production-catering', 'regular-staff']) assert.deepEqual(quoted(`/hire/${p}`), ['Jake'], p);
  assert.deepEqual(quoted('/our-work/kitchen-work', 'our-work-category'), ['Jake']);
  for (const p of ['weddings', 'corporate-events', 'exhibitions', 'baristas']) assert.deepEqual(quoted(`/hire/${p}`), ['Dan Barraclough'], p);
  assert.deepEqual(quoted('/book', 'book'), ['Dan Barraclough']);

  const all = defaultTestimonials();
  assert.deepEqual(reviewsFor(all, 'parties').map((r) => r.line), all.slice(0, 2).map((r) => r.quote));
  // Nothing ticked for a page: a general review, then a homepage one, then none.
  const none = all.map((r) => ({ ...r, forKitchen: false }));
  assert.equal(leadReview(none, 'kitchen')!.name, 'Dan Barraclough');
  assert.equal(leadReview([], 'kitchen'), null);
});

test('the three new pages: linked from /hire, in the sitemap, and each pointing the right way', () => {
  const hire = renderView('hire', { path: '/hire' });
  for (const [slug, main] of [['private-parties', '/?event=private_party#plan'], ['exhibitions', '/?event=exhibition#plan'], ['baristas', '/book']]) {
    const url = `/hire/${slug}`;
    assert.ok(hire.includes(`href="${url}"`), `/hire links ${url}`);
    assert.ok(sitemapPaths().includes(url), `${url} in the sitemap`);
    const html = renderView('service', { path: url });
    assert.match(html, new RegExp(`btn-primary btn-xl" href="${main.replace(/[?#/]/g, '\\$&')}"`), url);
    assert.match(html, /How we work/);
  }
  assert.match(renderView('service', { path: '/hire/baristas' }), /class="svc-alt" href="\/hire\/regular-staff"/);
  assert.match(renderView('index', { path: '/' }), /class="gr-service" href="\/hire\/regular-staff"/);
});
