/**
 * The website brief's prices (23 Dec 2026, section 4 and its tests): one
 * service level for the whole booking, per-role pricing only as a preview
 * behind PRICING.mixedTeamPricing, the deposit 25% rounded once and taken
 * off the total. Every case runs through the server's quoteShift, the
 * browser's copy and the Call Sheet, so the three can't drift.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

process.env.JWT_SECRET ||= 'test-secret-0123456789-abcdefghij';
process.env.SESSION_SECRET ||= 'test-session-0123456789-abcdefghij';
process.env.DATABASE_URL ||= 'postgresql://user:pass@127.0.0.1:1/none';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PRICING, depositFor, quoteShift, bookingLevel } = require('../config/pricing') as typeof import('../config/pricing');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { siteConfigScript } = require('../site/render') as typeof import('../site/render');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const engine = require(path.join(process.cwd(), 'public', 'pages', 'js', 'planner-engine.js'));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const calc = require(path.join(process.cwd(), 'public', 'pages', 'js', 'quote-calc.js'));

function config() {
  const script = siteConfigScript();
  return JSON.parse(script.slice(script.indexOf('= {') + 2, script.lastIndexOf('};') + 1));
}
const R = PRICING;
const W = (count: number) => ({ role: 'Waiting staff', count });
const BAR = (count: number) => ({ role: 'Bar staff', count });
const COCKTAIL = (count: number) => ({ role: 'Cocktail specialists', count, rate: R.premiumRate, premiumRole: true });
type Staff = Parameters<typeof quoteShift>[0]['staff'];

/** Total, deposit and balance from the server and the browser, which must agree. */
function both(input: { start: string; end: string; date?: string; level?: 'standard' | 'premium'; staff: Staff }, mixed = false) {
  const full = { finishesNextDay: input.end <= input.start, date: '2027-02-10', level: 'standard' as const, ...input };
  const was = R.mixedTeamPricing;
  (R as { mixedTeamPricing: boolean }).mixedTeamPricing = mixed;
  try {
    const server = quoteShift(full)!;
    const rates = { ...config().rates, mixedTeamPricing: mixed };
    const browser = calc.quoteShift(full, rates);
    assert.equal(browser.total, server.total, 'browser and server agree');
    assert.equal(browser.level, server.level, 'and on the level');
    const d = depositFor(server.total);
    assert.deepEqual(calc.depositFor(server.total, R.depositPct), d, 'and on the deposit');
    return { total: server.total, deposit: d.deposit, balance: d.balance, level: server.level };
  } finally {
    (R as { mixedTeamPricing: boolean }).mixedTeamPricing = was;
  }
}

test('the customer rates: £21, £22 barista, £19 kitchen porter, £26 cocktail, supervisor and Premium, £28 chef, £32 manager', () => {
  assert.deepEqual(
    [R.standardRate, R.baristaRate, R.premiumRate, R.chefFromRate, R.supervisorRate, R.eventManagerRate, R.kitchenPorterRate],
    [21, 22, 26, 28, 26, 32, 19]);
  assert.equal(R.depositPct, 25);
  assert.equal(R.mixedTeamPricing, false, 'per-role pricing is a preview, off by default');
});

test('the brief\'s seven cases: total / deposit / balance', () => {
  const cases: Array<[string, ReturnType<typeof both>, [number, number, number]]> = [
    ['one waiter for 2 hours, at the 4-hour minimum', both({ start: '10:00', end: '12:00', staff: [W(1)] }), [84, 21, 63]],
    ['three waiters for 6 hours', both({ start: '10:00', end: '16:00', staff: [W(3)] }), [378, 94.5, 283.5]],
    ['three waiters and one ordinary bartender for 5 hours', both({ start: '18:00', end: '23:00', staff: [W(3), BAR(1)] }), [420, 105, 315]],
    ['mixed preview: three waiters and one cocktail specialist for 6 hours', both({ start: '10:00', end: '16:00', staff: [W(3), COCKTAIL(1)] }, true), [534, 133.5, 400.5]],
    ['four Premium for 6 hours', both({ start: '10:00', end: '16:00', level: 'premium', staff: [W(4)] }), [624, 156, 468]],
    ['one waiter 20:00 to 01:00, +25% after midnight', both({ start: '20:00', end: '01:00', date: '2027-01-20', staff: [W(1)] }), [110.25, 27.56, 82.69]],
    ['four standard on New Year\'s Eve 18:00 to 01:00, +50% from 22:00', both({ start: '18:00', end: '01:00', date: '2026-12-31', staff: [W(4)] }), [714, 178.5, 535.5]],
  ];
  for (const [name, got, [total, deposit, balance]] of cases) {
    assert.deepEqual([got.total, got.deposit, got.balance], [total, deposit, balance], name);
    assert.equal(Math.round((got.deposit + got.balance) * 100), Math.round(got.total * 100), `${name}: adds back to the total`);
  }
});

test('one level for the whole booking: a cocktail specialist makes it Premium; per role only in the preview', () => {
  const team = { start: '10:00', end: '16:00', staff: [W(3), COCKTAIL(1)] };
  assert.deepEqual(both(team), { total: 624, deposit: 156, balance: 468, level: 'premium' });
  assert.equal(both(team, true).total, 534);
  assert.equal(both(team, true).level, 'standard');
  assert.equal(bookingLevel('standard', [W(3)]), 'standard');
  assert.equal(bookingLevel(undefined, [W(3), COCKTAIL(1)]), 'premium');
  assert.equal(bookingLevel('standard', [{ ...COCKTAIL(1), count: 0 }]), 'standard', 'a zero line changes nothing');
});

test('chefs, supervisors, managers, baristas and kitchen porters keep their own rate under Premium', () => {
  const four = (role: string, rate: number) => both({ start: '10:00', end: '14:00', level: 'premium', staff: [{ role, count: 1, rate }] }).total;
  assert.equal(four('Chefs', R.chefFromRate), 112);
  assert.equal(four('Event supervisors', R.supervisorRate), 104);
  assert.equal(four('Kitchen porters', R.kitchenPorterRate), 76, 'a kitchen porter stays £19 at Premium');
  assert.equal(four('Event managers', R.eventManagerRate), 128);
  // A barista stays £22 at Premium too (owner, 23 Dec 2026: "Keep it 22").
  assert.equal(four('Baristas', R.baristaRate), 88);
  // Chef plus supervisor, standard: £28 and £26 for four hours.
  assert.equal(both({ start: '10:00', end: '14:00', staff: [{ role: 'Chefs', count: 1, rate: R.chefFromRate }, { role: 'Event supervisors', count: 1, rate: R.supervisorRate }] }).total, 216);
  // Each standard role alone, four hours.
  for (const role of ['Waiting staff', 'Bar staff', 'Hosts and front of house', 'Runners']) {
    assert.equal(both({ start: '10:00', end: '14:00', staff: [{ role, count: 1 }] }).total, 84, role);
  }
  assert.equal(both({ start: '10:00', end: '14:00', staff: [{ role: 'Baristas', count: 1, rate: R.baristaRate }] }).total, 88);
});

test('half hours are billed in started 30-minute blocks past the minimum; invalid times price nothing', () => {
  assert.equal(both({ start: '10:00', end: '14:30', staff: [W(1)] }).total, 94.5);
  assert.equal(both({ start: '10:00', end: '14:10', staff: [W(1)] }).total, 94.5, '10 minutes over is a started block');
  assert.equal(quoteShift({ start: '25:00', end: '14:00', staff: [W(1)] }), null);
  assert.equal(calc.quoteShift({ start: '10:00', end: 'later', staff: [W(1)] }, config().rates), null);
  assert.equal(quoteShift({ start: '10:00', end: '10:00', staff: [W(1)] }), null, 'no length, no price');
  // A quoted role is never priced: it's left out, not £0.
  const quoted = both({ start: '10:00', end: '14:00', staff: [W(1), { role: 'Cleaners', count: 2, senior: true }] });
  assert.equal(quoted.total, 84);
});

test('the Call Sheet: the same team at one level, and a quoted line keeps the deposit waiting', () => {
  const cfg = config();
  const state = (roles: Array<[string, number]>) => ({ ...engine.emptyState(), event: 'private_party', level: 'standard', city: 'london', date: '2027-02-10', start: '10:00', end: '16:00',
    roles: roles.map(([key, count]) => ({ key, count, source: 'you_asked' })) });
  const premium = engine.buildSheet(state([['waiting', 3], ['cocktail', 1]]), cfg, calc, '2027-01-04');
  assert.equal(premium.estimate.amount, 624);
  assert.equal(premium.estimate.deposit.deposit, 156);
  const quoted = engine.buildSheet(state([['waiting', 3], ['cleaner', 1]]), cfg, calc, '2027-01-04');
  assert.equal(quoted.estimate.label, 'Estimated subtotal');
  assert.equal(quoted.estimate.deposit.deferred, true);
  assert.doesNotMatch(JSON.stringify(quoted.team.filter((t: { key: string }) => t.key === 'cleaner')), /"amount":0\b/);
});
