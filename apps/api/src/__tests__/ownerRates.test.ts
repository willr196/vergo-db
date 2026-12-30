/**
 * The owner's rates and deposit of 22 Dec 2026 (VERGO-Joint-Build-Prompt.md, Run W):
 * standard £21, cocktail £26, chefs £28 flat, event supervisors £28 (£26 from 30 Dec); the deposit 25%
 * of the total, worked once in pence and rounded half up, counting towards the total.
 * Every figure here is the brief's own; the planner, /book's calculator and the
 * server's quoteShift must all reach it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

process.env.JWT_SECRET ||= 'test-secret-0123456789-abcdefghij';
process.env.SESSION_SECRET ||= 'test-session-0123456789-abcdefghij';
process.env.DATABASE_URL ||= 'postgresql://user:pass@127.0.0.1:1/none';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PRICING, depositFor, quoteShift } = require('../config/pricing') as typeof import('../config/pricing');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PLANNER_OPTIONS, PLANNER_ROLES } = require('../config/planner-rules') as typeof import('../config/planner-rules');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { siteConfigScript } = require('../site/render') as typeof import('../site/render');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { renderView } = require('../site/view') as typeof import('../site/view');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const engine = require(path.join(process.cwd(), 'public', 'pages', 'js', 'planner-engine.js'));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const calc = require(path.join(process.cwd(), 'public', 'pages', 'js', 'quote-calc.js'));

const strip = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
function config() {
  const script = siteConfigScript();
  return JSON.parse(script.slice(script.indexOf('= {') + 2, script.lastIndexOf('};') + 1));
}
const TODAY = '2027-01-04';
/** A plain weekday in February, daytime: no special date, no night hours. */
const DAY = { date: '2027-02-10', start: '10:00', end: '14:00' };
const sheet = (roles: Array<[string, number]>, over: Record<string, unknown> = {}, mixed = false) => {
  const cfg = config();
  cfg.rates.mixedTeamPricing = mixed;
  return engine.buildSheet({ ...engine.emptyState(), event: 'corporate', level: 'standard', city: 'london', ...DAY, ...over,
    roles: roles.map(([key, count]) => ({ key, count, source: 'you_asked' })) }, cfg, calc, TODAY);
};

test("the owner's table: four daytime hours of each service", () => {
  assert.equal(PRICING.standardRate, 21);
  assert.equal(PRICING.premiumRate, 26);
  assert.equal(PRICING.chefFromRate, 28);
  assert.equal(PRICING.supervisorRate, 26);
  assert.equal(PRICING.kitchenPorterRate, 19);
  const four: Array<[string, number]> = [['waiting', 84], ['bar', 84], ['cocktail', 104], ['chef', 112], ['supervisor', 104], ['kp', 76]];
  for (const [key, total] of four) assert.equal(sheet([[key, 1]]).estimate.amount, total, key);
  // Event managers keep their own rate: no new price was inferred for them.
  assert.equal(sheet([['manager', 1]]).estimate.amount, 4 * PRICING.eventManagerRate);
  // Distinct keys even where the price is the same.
  assert.notEqual(PLANNER_ROLES.find((r) => r.key === 'chef')!.rateKey, PLANNER_ROLES.find((r) => r.key === 'supervisor')!.rateKey);
});

test('one of each of the four services for four hours: £424 at one level (a cocktail specialist makes it Premium), £404 per role', () => {
  // One service level for the whole booking (website brief, 23 Dec 2026): the waiter goes to £26, the chef stays £28 and the supervisor £26.
  const team = sheet([['waiting', 1], ['cocktail', 1], ['chef', 1], ['supervisor', 1]]);
  assert.equal(team.estimate.amount, 424);
  assert.equal(team.estimate.level, 'premium');
  assert.equal(team.estimate.label, 'Estimated total');
  assert.ok(team.estimate.notes.includes('Cocktail specialists put the whole booking at our Premium rate.'));
  assert.equal(sheet([['waiting', 1], ['cocktail', 1]], { start: '10:00', end: '16:00' }).estimate.amount, 312);
  // The per-role preview (PRICING.mixedTeamPricing): the 22 Dec table's figures.
  assert.equal(sheet([['waiting', 1], ['cocktail', 1], ['chef', 1], ['supervisor', 1]], {}, true).estimate.amount, 404);
  assert.equal(sheet([['waiting', 1], ['cocktail', 1]], { start: '10:00', end: '16:00' }, true).estimate.amount, 282);
  // The brief's daytime checks.
  assert.equal(sheet([['waiting', 2]], { start: '10:00', end: '15:00' }).estimate.amount, 210);
  assert.equal(sheet([['waiting', 3]], { start: '10:00', end: '16:00' }).estimate.amount, 378);
  assert.equal(sheet([['bar', 4]], { start: '10:00', end: '16:00' }).estimate.amount, 504);
  assert.equal(sheet([['cocktail', 4]], { start: '10:00', end: '16:00' }).estimate.amount, 624);
});

test('a short shift is billed at the four-hour minimum', () => {
  const s = sheet([['waiting', 1]], { start: '10:00', end: '12:00' });
  assert.equal(s.estimate.amount, 84);
  assert.ok(s.estimate.notes.some((n: string) => /4-hour minimum applied/.test(n)));
});

test('20:00 to 01:00 on a winter night is £110.25 (+25% after midnight); New Year\'s Eve follows its own rule', () => {
  const night = { date: '2027-01-20', start: '20:00', end: '01:00' };
  assert.equal(sheet([['waiting', 1]], night).estimate.amount, 110.25);
  const nye = sheet([['waiting', 1]], { date: '2026-12-31', start: '20:00', end: '01:00' });
  const fromNye = 24 + 1 - PRICING.newYearsEveFromHour;
  const expected = (5 - fromNye) * 21 + fromNye * 21 * PRICING.newYearsEveMultiplier;
  assert.equal(nye.estimate.amount, expected);
  assert.ok(nye.estimate.notes.some((n: string) => /New Year's Eve rate/.test(n)));
});

test('the browser calculator and the server agree on the four-role team, the night shift and New Year\'s Eve', () => {
  const rates = config().rates;
  const staff = [{ role: 'w', count: 1 }, { role: 'c', count: 1, rate: rates.premiumRate }, { role: 'ch', count: 1, rate: rates.chefFromRate }, { role: 's', count: 1, rate: rates.supervisorRate }];
  const cases = [
    { start: '10:00', end: '14:00', finishesNextDay: false, date: DAY.date, level: 'standard' as const, staff },
    { start: '20:00', end: '01:00', finishesNextDay: true, date: '2027-01-20', level: 'standard' as const, staff: [{ role: 'w', count: 1 }] },
    { start: '20:00', end: '01:00', finishesNextDay: true, date: '2026-12-31', level: 'standard' as const, staff: [{ role: 'w', count: 3 }] },
  ];
  for (const c of cases) assert.equal(calc.quoteShift(c, rates).total, quoteShift(c)!.total, `${c.start}-${c.end} ${c.date}`);
  assert.equal(quoteShift(cases[0])!.total, 404);
  assert.equal(quoteShift({ ...cases[1], staff: [{ role: 'w', count: 3 }] })!.total, 330.75);
});

test('the deposit: 25% of the total, worked once in pence, rounded half up, the balance the rest', () => {
  assert.equal(PRICING.depositPct, 25);
  const cases: Array<[number, number, number]> = [[84, 21, 63], [378, 94.5, 283.5], [330.75, 82.69, 248.06], [412, 103, 309], [0.02, 0.01, 0.01]];
  for (const [total, deposit, balance] of cases) {
    assert.deepEqual(depositFor(total), { deposit, balance }, `server £${total}`);
    assert.deepEqual(calc.depositFor(total, 25), { deposit, balance }, `browser £${total}`);
    assert.equal(Math.round((deposit + balance) * 100), Math.round(total * 100), 'never more than the total');
  }
});

test('the call sheet shows total, deposit and balance on a complete estimate, and waits where anything is unpriced or ranged', () => {
  const s = sheet([['waiting', 3]], { start: '10:00', end: '16:00' });
  assert.deepEqual(
    { deposit: s.estimate.deposit.deposit, balance: s.estimate.deposit.balance, total: s.estimate.deposit.total },
    { deposit: 94.5, balance: 283.5, total: 378 });
  assert.equal(s.estimate.deposit.note, "Your deposit comes off the total. We'll check availability and confirm the details in writing.");
  // With a role still priced by us, the figure is a subtotal and the deposit waits.
  const open = sheet([['waiting', 3], ['cleaner', 1]], { start: '10:00', end: '16:00' });
  assert.equal(open.estimate.label, 'Estimated subtotal');
  assert.equal(open.estimate.deposit.deferred, true);
  // A guest band gives a range: no deposit figure until the total is agreed.
  const ranged = engine.buildSheet({ ...engine.emptyState(), event: 'private_party', guests: { band: '51_100' }, city: 'london', ...DAY, start: '18:00', end: '23:00' }, config(), calc, TODAY);
  if (ranged.estimate && ranged.estimate.state === 'priced' && ranged.estimate.ranged) assert.equal(ranged.estimate.deposit.deferred, true);
  // The enquiry carries the breakdown for the team.
  const enquiry = engine.buildEnquiry({ ...engine.emptyState(), event: 'corporate', level: 'standard', city: 'london', ...DAY, start: '10:00', end: '16:00', roles: [{ key: 'waiting', count: 3, source: 'you_asked' }] }, s, { name: 'Test Person', email: 't@example.com' }, config(), '');
  assert.match(JSON.stringify(enquiry), /25% deposit: £94\.50\. Balance due [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2} 20\d\d: £283\.50\./);
});

test('every role keeps its own name on the sheet and in the enquiry: none becomes a waiter', () => {
  const keys = PLANNER_OPTIONS.needs.find((n) => n.key === 'mixed')!.roles;
  assert.ok(keys.includes('supervisor') && keys.includes('chef'));
  const s = sheet(keys.map((k) => [k, 1] as [string, number]));
  const enquiry = JSON.stringify(engine.buildEnquiry({ ...engine.emptyState(), event: 'corporate', city: 'london', ...DAY, roles: keys.map((key) => ({ key, count: 1, source: 'you_asked' })) }, s, { name: 'Test Person', email: 't@example.com' }, config(), ''));
  for (const key of keys) {
    const label = PLANNER_ROLES.find((r) => r.key === key)!.label;
    assert.ok(s.team.some((t: { key: string }) => t.key === key), key);
    assert.ok(enquiry.includes(`"role":"${label}"`), label);
  }
});

test('the public pages agree: chefs a flat £28, event supervisors £26, kitchen porters £19, the deposit 25% of the total, no £50 deposit', () => {
  const rates = strip(renderView('service', { path: '/hire/kitchen-porters' }));
  const terms = strip(renderView('terms', { path: '/terms' }));
  for (const page of [rates, terms]) {
    assert.doesNotMatch(page, /[Ff]rom £28/);
    assert.doesNotMatch(page, /deposit of £50|Deposit: £50/);
  }
  assert.match(rates, /Staff from £19\.00\/hr each, no booking or uniform fees/);
  assert.match(rates, /event supervisors £26\/hr/);
  assert.match(rates, /Payment: 25% deposit to book, the rest 7 days before\./);
  assert.match(terms, /Chefs and cooks: £28\.00 per hour, per person/);
  assert.match(terms, /Event supervisors: £26\.00 per hour, per person/);
  assert.match(terms, /Kitchen porters: £19\.00 per hour, per person/);
  assert.match(terms, /deposit of 25% of the agreed total confirms your booking and goes towards the total/);
  const book = renderView('book', { path: '/book' });
  assert.match(book, /data-role="Event supervisors"[^>]*data-rate="supervisorRate"/);
  assert.match(book, /data-role="Chefs"[^>]*data-rate="chefFromRate"/);
  assert.doesNotMatch(book, /data-role="Chefs" data-quoted/);
});
