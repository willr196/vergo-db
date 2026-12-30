/**
 * The event planner (public/pages/js/planner-engine.js), run in Node against
 * the same /vergo-site-config.js the browser gets, so the rules, options and
 * rates under test are the real ones. Prices go through quote-calc.js, the
 * browser calculator pricing.test.ts already holds to the server's.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { PRICING, SITE_TERMS } from '../config/pricing';
import { PLANNER_RULES } from '../config/planner-rules';
import { siteConfigScript } from '../site/render';
import { renderView } from '../site/view';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const engine = require(path.join(process.cwd(), 'public', 'pages', 'js', 'planner-engine.js'));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const calc = require(path.join(process.cwd(), 'public', 'pages', 'js', 'quote-calc.js'));

function config() {
  const script = siteConfigScript();
  return JSON.parse(script.slice(script.indexOf('= {') + 2, script.lastIndexOf('};') + 1));
}

const TODAY = '2026-12-01';

function state(over: Record<string, unknown> = {}) {
  return { ...engine.emptyState(), ...over };
}

function sheetFor(over: Record<string, unknown> = {}, cfg = config()) {
  return engine.buildSheet(state(over), cfg, calc, TODAY);
}

/** Every string a share link carries, decoded. */
function decodedLink(fragment: string): string {
  const raw = fragment.slice(fragment.indexOf('.') + 1).replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(raw, 'base64').toString('utf8');
}

test('the config the browser gets carries the planner and its suggestion rules', () => {
  const cfg = config();
  assert.equal(cfg.planner.rules.approved, true);
  assert.ok(cfg.planner.options.events.length >= 9);
  assert.ok(cfg.planner.roles.some((r: { key: string }) => r.key === 'bar'));
  assert.equal(cfg.rates.vatRegistered, PRICING.vatRegistered);
  // Every ratio is for a real role, and every occasion it names is one you can pick.
  const roles = cfg.planner.roles.map((r: { key: string }) => r.key);
  const events = ['*', ...cfg.planner.options.events.map((e: { key: string }) => e.key)];
  for (const [event, ratios] of Object.entries(PLANNER_RULES.ratios)) {
    assert.ok(events.includes(event), event);
    for (const key of Object.keys(ratios as object)) assert.ok(roles.includes(key), `${event}: ${key}`);
  }
  // A role with its own rate names one the config carries.
  for (const r of cfg.planner.roles) if (r.rateKey) assert.ok(cfg.rates[r.rateKey] > 0, r.key);
});

type Line = { key: string; count: number; max: number | null; source: string };

test('a wedding for 251 to 300 guests gets a team and a price range at Premium, straight away (owner, 21 Dec 2026)', () => {
  const sheet = sheetFor({ event: 'wedding', guests: { band: '251_300' } });
  const waiting = sheet.team.find((t: Line) => t.key === 'waiting');
  assert.deepEqual([waiting.count, waiting.max, waiting.source], [Math.ceil(251 / 15), Math.ceil(300 / 15), 'we_suggest']);
  assert.ok(sheet.team.some((t: Line) => t.key === 'bar') && sheet.team.some((t: Line) => t.key === 'manager'));
  assert.equal(sheet.level, 'premium');
  assert.equal(sheet.estimate.state, 'priced');
  assert.match(sheet.estimate.text, /^£[\d,]+–£[\d,]+$/);
  assert.ok(sheet.estimate.amountMax > sheet.estimate.amount);

  // Both ends are the calculator's: the smaller team and the larger, over the hours it says it assumed.
  const shift = config().planner.rules.typicalShift.wedding;
  const price = (n: 'count' | 'max') => calc.quoteShift({
    start: shift.start, end: shift.end, level: 'premium',
    staff: sheet.team.map((t: Line & { rate?: number }) => ({ role: t.key, count: t[n], rate: t.rate })),
  }, config().rates).total;
  assert.equal(sheet.estimate.amount, price('count'));
  assert.equal(sheet.estimate.amountMax, price('max'));

  // An exact number narrows it to one price, and one team.
  const exact = sheetFor({ event: 'wedding', guests: { exact: 300 } });
  assert.ok(exact.team.every((t: Line) => t.count === t.max));
  assert.doesNotMatch(exact.estimate.text, /–| to /);
});

test('every occasion and guest band gives a team and a figure, bar the open-ended one, "not sure" and a custom brief', () => {
  const cfg = config();
  for (const event of cfg.planner.options.events) {
    if (event.key === 'custom') continue;
    for (const band of cfg.planner.options.guests) {
      if (band.key === 'unsure' || band.retired) continue;
      const sheet = sheetFor({ event: event.key, guests: { band: band.key } });
      assert.ok(sheet.team.length, `${event.key} ${band.key}: a team`);
      assert.ok(sheet.team.every((t: Line) => t.count >= 1 && (t.max === null || t.max >= t.count)), `${event.key} ${band.key}`);
      if (sheet.estimate.state === 'priced') assert.ok(sheet.estimate.amount > 0, `${event.key} ${band.key}: a figure`);
      else assert.equal(band.max, null, `${event.key} ${band.key}: ${sheet.estimate.state}`);
    }
  }
});

test('weddings are always Premium, with no switch, even from an old Standard link; nothing else is fixed', () => {
  const guests = { band: '51_100' };
  assert.equal(sheetFor({ event: 'wedding', guests }).level, 'premium');
  assert.equal(sheetFor({ event: 'wedding', guests, level: 'standard' }).level, 'premium');
  assert.equal(sheetFor({ event: 'wedding', guests }).levelFixed, true);
  assert.equal(sheetFor({ event: 'corporate', guests }).levelFixed, false);
  assert.equal(sheetFor({ event: 'corporate', guests, level: 'premium' }).level, 'premium');
  // A link as the planner wrote it before 27 Dec 2026, switched to Standard ("l":"s").
  const old = 'v1.' + Buffer.from(JSON.stringify({ e: 'wedding', g: 75, d: '2027-07-24', c: 'london', n: 'right_team', s: '15:00', f: '23:00', l: 's' })).toString('base64url');
  const opened = engine.decodeState('#' + old, config());
  const plan = engine.buildSheet(opened, config(), calc, '2027-03-01');
  assert.equal(plan.level, 'premium');
  assert.equal(plan.estimate.amount, 1608);
  assert.ok(!plan.estimate.notes.join(' ').includes('switch'));
  for (const event of ['private_party', 'corporate', 'christmas_party']) assert.equal(sheetFor({ event, guests }).level, 'standard', event);
});

test('event managers and cocktail specialists are priced at their own rate; set-up crew are left to us', () => {
  const role = (key: string) => sheetFor({ roles: [{ key, count: 1, source: 'you_asked' }], start: '18:00', end: '23:00' });
  assert.equal(role('manager').estimate.amount, 5 * PRICING.eventManagerRate);
  assert.equal(role('cocktail').estimate.amount, 5 * PRICING.premiumRate);
  assert.equal(role('crew').team[0].amount, null);
  const mixed = sheetFor({ roles: [{ key: 'waiting', count: 2, source: 'you_asked' }, { key: 'manager', count: 1, source: 'you_asked' }], start: '18:00', end: '23:00' });
  assert.equal(mixed.estimate.amount, 5 * (2 * PRICING.standardRate + PRICING.eventManagerRate));
  assert.ok(mixed.estimate.notes.some((n: string) => /event managers at their own rate/.test(n)));
});

test('a team the visitor sets is used exactly as given and priced by the calculator (4-hour minimum)', () => {
  const sheet = sheetFor({ event: 'private_party', need: 'bar', roles: [{ key: 'bar', count: 2, source: 'you_asked' }], start: '19:00', end: '23:00' });
  assert.equal(sheet.team.length, 1);
  assert.deepEqual([sheet.team[0].key, sheet.team[0].count, sheet.team[0].source], ['bar', 2, 'you_asked']);
  const expected = calc.quoteShift({ start: '19:00', end: '23:00', staff: [{ role: 'bar', count: 2 }] }, config().rates).total;
  assert.equal(expected, 2 * 4 * PRICING.standardRate);
  assert.equal(sheet.estimate.state, 'priced');
  assert.equal(sheet.estimate.amount, expected);

  // A three-hour shift is billed at the minimum, and says so.
  const short = sheetFor({ roles: [{ key: 'bar', count: 2, source: 'you_asked' }], start: '19:00', end: '22:00' });
  assert.equal(short.estimate.amount, expected);
  assert.ok(short.estimate.notes.some((n: string) => /minimum/.test(n)));
});

test('security is off the standard offering: not a planner role, and an old link\'s security is dropped', () => {
  const cfg = config();
  assert.ok(!cfg.planner.roles.some((r: { key: string }) => r.key === 'security'));
  assert.ok(!cfg.planner.options.needs.some((n: { roles: string[] }) => n.roles.includes('security')));
  const link = engine.encodeState(state({ event: 'corporate', roles: [{ key: 'bar', count: 2, source: 'you_asked' }] })).replace(/^#?/, '#');
  const json = JSON.parse(Buffer.from(link.split('.')[1], 'base64url').toString());
  json.r = [...(json.r || []), ['security', 1, 0]];
  const old = engine.decodeState('#v1.' + Buffer.from(JSON.stringify(json)).toString('base64url'), cfg);
  assert.deepEqual(old.roles.map((r: { key: string }) => r.key), ['bar']);
});

test('an unpriced line makes the figure a subtotal; "total" only when every line is priced', () => {
  const sheet = sheetFor({ roles: [{ key: 'bar', count: 2, source: 'you_asked' }, { key: 'cleaner', count: 1, source: 'you_asked' }], start: '18:00', end: '23:00' });
  assert.equal(sheet.estimate.label, 'Estimated subtotal');
  assert.match(sheet.estimate.excludes, /cleaner/);
  const cleaner = sheet.team.find((t: { key: string }) => t.key === 'cleaner');
  assert.equal(cleaner.amount, null, 'a role with no hourly public rate never gets a figure');
  // Setup timing is never charged, so an all-staff plan is a total even while it's "VERGO to confirm" (22 Dec 2026, for the deposit breakdown).
  assert.equal(sheetFor({ roles: [{ key: 'bar', count: 2, source: 'you_asked' }], start: '18:00', end: '23:00' }).estimate.label, 'Estimated total');
});

test('an approved rule gives a total once every line is priced', () => {
  const cfg = config();
  cfg.planner.rules = { ...cfg.planner.rules, approved: true, setupMinutesBeforeStart: 30, breakdownMinutesAfterEnd: 30 };
  const sheet = sheetFor({ roles: [{ key: 'bar', count: 2, source: 'you_asked' }], start: '18:00', end: '23:00' }, cfg);
  assert.equal(sheet.estimate.label, 'Estimated total');
  assert.equal(sheet.setup.source, 'we_suggest');
});

test('after midnight and New Year\'s Eve carry their uplift, and say so in words', () => {
  const late = sheetFor({ roles: [{ key: 'waiting', count: 1, source: 'you_asked' }], start: '20:00', end: '01:00' });
  assert.ok(late.times.endsNextDay);
  assert.ok(late.estimate.notes.some((n: string) => /after-midnight/.test(n)));
  const plain = sheetFor({ roles: [{ key: 'waiting', count: 1, source: 'you_asked' }], start: '19:00', end: '00:00' });
  assert.ok(late.estimate.amount > plain.estimate.amount);

  const nye = sheetFor({ date: '2026-12-31', roles: [{ key: 'waiting', count: 1, source: 'you_asked' }], start: '18:00', end: '23:00' });
  assert.ok(nye.estimate.notes.some((n: string) => /New Year's Eve rate from 10pm/.test(n)));
});

test('nothing chosen still gives a sheet: what is missing, in one group, and no figure', () => {
  const sheet = sheetFor();
  assert.equal(sheet.empty, true);
  assert.equal(sheet.estimate, null);
  assert.deepEqual(sheet.team, []);
  assert.ok(sheet.toConfirm.includes('The occasion'));
  assert.ok(sheet.toConfirm.includes('Team size'));
  assert.ok(sheet.notProvided.includes('Food and drink'));
});

test('with the rules switched off, "the right team" suggests no numbers: team size is VERGO to confirm', () => {
  const cfg = config();
  cfg.planner.rules = { ...cfg.planner.rules, approved: false };
  const sheet = sheetFor({ event: 'christmas_party', guests: { band: '51_100' }, city: 'london', need: 'right_team' }, cfg);
  assert.deepEqual(sheet.team, []);
  assert.equal(sheet.teamToConfirm, true);
  assert.equal(sheet.setup.source, 'vergo_to_confirm');
  assert.ok(sheet.summary.length >= 3, 'the sheet leads with what they told us');
  assert.equal(sheet.toConfirm.filter((t: string) => /Team size/.test(t)).length, 1);
});

test('an approved ratio suggests a team; the visitor\'s own team is never added to', () => {
  const cfg = config();
  cfg.planner.rules = { ...cfg.planner.rules, approved: true, ratios: { '*': { waiting: { guestsPerStaff: 20 }, bar: { guestsPerStaff: null } } } };
  const suggested = sheetFor({ guests: { band: '51_100' }, need: 'right_team' }, cfg);
  assert.equal(suggested.team.length, 1, 'a null rule suggests nothing');
  assert.deepEqual([suggested.team[0].key, suggested.team[0].count, suggested.team[0].source], ['waiting', 3, 'we_suggest']);

  // Specific need: what they asked for, nothing more.
  const own = sheetFor({ guests: { exact: 300 }, need: 'bar', roles: [{ key: 'bar', count: 2, source: 'you_asked' }] }, cfg);
  assert.deepEqual(own.team.map((t: { key: string; count: number }) => [t.key, t.count]), [['bar', 2]]);

  // A removed suggestion stays removed.
  const removed = sheetFor({ guests: { band: '51_100' }, need: 'right_team', dismissed: ['waiting'] }, cfg);
  assert.deepEqual(removed.team, []);

  // A band is a range: the team for 51 guests up to the team for 100.
  assert.deepEqual([suggested.team[0].count, suggested.team[0].max], [Math.ceil(51 / 20), Math.ceil(100 / 20)]);
});

test('a placeholder the visitor never picked is not a requirement', () => {
  const sheet = sheetFor({});
  assert.ok(!JSON.stringify(sheet.summary).includes('Christmas'));
  const link = engine.encodeState(state());
  assert.equal(decodedLink(link), '{}');
  const payload = engine.buildEnquiry(state(), sheet, { email: 'a@example.com' }, config(), '');
  assert.equal(payload.eventType, undefined);
  assert.equal(payload.guestCount, undefined);
  assert.doesNotMatch(payload.message, /Christmas|London/);
});

test('"Something different" anywhere makes a custom brief with no estimate', () => {
  const custom = sheetFor({ event: 'custom', eventText: 'A murder mystery dinner', roles: [{ key: 'waiting', count: 2, source: 'you_asked' }], start: '19:00', end: '23:00' });
  assert.equal(custom.kind, 'custom');
  assert.equal(custom.estimate.state, 'custom');
  assert.equal(sheetFor({ need: 'custom', needText: 'Fire breathers' }).kind, 'custom');
  assert.equal(sheetFor({ city: 'elsewhere' }).kind, 'custom');
});

test('the share link carries structured choices only: no free text, contact details, venue or prices', () => {
  const s = state({
    event: 'custom', eventText: 'Secret launch at 10 Downing Street', guests: { band: '101_250' }, date: '2026-12-19',
    city: 'london', need: 'custom', needText: 'call me on 07700 900123',
    roles: [{ key: 'bar', count: 2, source: 'you_asked' }], start: '18:00', end: '23:00', level: 'premium',
    idea: 'my email is me@example.com', followUps: { when: 'soon', people: 'lots', budget: 'u500', where: 'Leeds' },
  });
  const link = engine.encodeState(s);
  assert.match(link, /^v1\.[A-Za-z0-9_-]+$/);
  const text = decodedLink(link);
  for (const secret of ['Downing', '07700', 'example.com', 'Leeds', 'soon', 'lots', 'u500', '£']) {
    assert.ok(!text.includes(secret), `the link must not carry "${secret}"`);
  }
  const sheet = engine.buildSheet(s, config(), calc, TODAY);
  assert.ok(!text.includes(String(sheet.estimate.amount ?? 'none')), 'no price in the link');

  // And it reopens to the same structured sheet.
  const back = engine.decodeState('#' + link, config());
  assert.equal(back.event, 'custom');
  assert.equal(back.eventText, '');
  assert.deepEqual(back.guests, { band: '101_250' });
  assert.deepEqual(back.roles, [{ key: 'bar', count: 2, source: 'you_asked' }]);
  assert.equal(back.start, '18:00');
});

test('a corrupted or unknown link is refused, and unknown values are dropped', () => {
  const cfg = config();
  assert.equal(engine.decodeState('#v1.not-base64!!', cfg), null);
  assert.equal(engine.decodeState('#v9.e30', cfg), null);
  assert.equal(engine.decodeState('', cfg), null);
  const odd = 'v1.' + Buffer.from(JSON.stringify({ e: 'rocket_launch', g: 1e9, r: [['astronaut', 2], ['bar', -1], ['bar', 3]], s: '25:00' })).toString('base64url');
  const s = engine.decodeState(odd, cfg);
  assert.equal(s.event, null);
  assert.equal(s.guests, null);
  assert.deepEqual(s.roles, [{ key: 'bar', count: 3, source: 'you_asked' }]);
  assert.equal(s.start, null);
});

test('the enquiry is an ENQUIRY with context "Call sheet", a band sent as text, and the link', () => {
  const s = state({ event: 'christmas_party', guests: { band: '51_100' }, date: '2026-12-19', city: 'london', need: 'bar', roles: [{ key: 'bar', count: 2, source: 'you_asked' }], start: '19:00', end: '23:00' });
  const sheet = engine.buildSheet(s, config(), calc, TODAY);
  const link = 'https://vergoltd.com/plan#' + engine.encodeState(s);
  const payload = engine.buildEnquiry(s, sheet, { name: 'Sam Test', email: 'sam@example.com', venue: 'The Hall', dressCode: 'All black' }, config(), link);
  assert.equal(payload.intent, 'ENQUIRY');
  assert.equal(payload.context, 'Call sheet');
  assert.ok(payload.context.length <= 60);
  assert.equal(payload.eventType, 'Christmas party');
  assert.equal(payload.eventDate, '2026-12-19');
  assert.equal(payload.city, 'London');
  assert.equal(payload.guestCount, undefined, 'a band is never an exact count');
  assert.match(payload.message, /Guests: 51–100 \(estimate\)/);
  assert.match(payload.message, /\[you asked\]/);
  assert.ok(payload.message.endsWith(link), 'the link survives at the end');
  assert.equal(payload.staffNeeded, 2);
  assert.deepEqual(payload.staffByRole, [{ role: 'Bar staff', count: 2 }]);
  assert.equal(payload.estimatedTotal, sheet.estimate.amount);
  assert.equal(payload.venue, 'The Hall');
  assert.equal(payload.serviceLevel, 'STANDARD');

  // Exact numbers go in guestCount; somewhere else never becomes a city.
  const exact = state({ guests: { exact: 80 }, city: 'elsewhere', followUps: { when: '', people: '', budget: '', where: 'Manchester' } });
  const p2 = engine.buildEnquiry(exact, engine.buildSheet(exact, config(), calc, TODAY), { phone: '07700 900123' }, config(), '');
  assert.equal(p2.guestCount, 80);
  assert.equal(p2.city, undefined);
  assert.equal(p2.context, 'Call sheet · custom');
  assert.match(p2.message, /Location: Manchester/);
});

test('a long brief is trimmed to the message limit and keeps its link', () => {
  const s = state({ event: 'custom', eventText: 'x'.repeat(120), idea: 'y'.repeat(600), need: 'custom', needText: 'z'.repeat(300) });
  const sheet = engine.buildSheet(s, config(), calc, TODAY);
  const link = 'https://vergoltd.com/plan#' + engine.encodeState(s);
  const payload = engine.buildEnquiry(s, sheet, { email: 'a@example.com', message: 'm'.repeat(800) }, config(), link);
  assert.ok(payload.message.length <= 2000);
  assert.ok(payload.message.endsWith(link));
});

test('the payload passes the quotes route\'s own schema rules', () => {
  const s = state({ event: 'wedding', guests: { exact: 120 }, roles: [{ key: 'waiting', count: 6, source: 'you_asked' }], start: '12:00', end: '18:00' });
  const sheet = engine.buildSheet(s, config(), calc, TODAY);
  const payload = engine.buildEnquiry(s, sheet, { email: 'a@example.com' }, config(), '');
  // The limits in src/routes/quotes.ts.
  assert.ok(!payload.name || (payload.name.length >= 2 && payload.name.length <= 100));
  assert.ok(payload.message.length <= 3200);
  assert.ok(payload.staffByRole.length <= 20);
  assert.ok(payload.estimatedTotal > 0);
  assert.equal(payload.honeypot, '');
});

/* ------------------------------------------- planner round 1 (2 Dec 2026) */

test('an untouched sentence opens the first picker instead of an empty sheet (fix 1)', () => {
  // Nothing chosen: every word in the sentence is an example, so See my plan opens "What you're planning".
  assert.equal(engine.blankToOpen(state()), 'event');
  // The examples are never values: nothing in the link, the sheet or the enquiry.
  assert.equal(decodedLink(engine.encodeState(state())), '{}');
  assert.equal(sheetFor().summary.length, 0);
  // Any one blank chosen, wherever it is, and See my plan draws the sheet.
  for (const over of [{ event: 'wedding' }, { guests: { band: '20_50' } }, { guests: { exact: 80 } }, { date: '2026-12-19' }, { date: 'tbc' }, { city: 'london' }, { need: 'right_team' }, { need: 'custom' }]) {
    assert.equal(engine.blankToOpen(state(over)), null, JSON.stringify(over));
  }
});

test('with no guests and nobody on the team, See my plan asks for the guests every time, keeping the choices', () => {
  const cfg = config();
  // An event type only: the team would be empty, so the guest picker opens first.
  const eventOnly = state({ event: 'wedding' });
  assert.equal(engine.teamFor(eventOnly, cfg).length, 0);
  assert.equal(engine.blankToOpen(eventOnly, cfg), 'guests');
  assert.equal(eventOnly.event, 'wedding', 'what they chose is kept');
  // Every time (owner, 23 Dec 2026): pressing again asks again; "Not sure yet" is the way on.
  assert.equal(engine.blankToOpen(eventOnly, cfg), 'guests');
  assert.equal(engine.blankToOpen(state({ event: 'wedding', guests: { band: 'unsure' } }), cfg), null);
  // With guests, a team and a price appear.
  const withGuests = state({ event: 'wedding', guests: { exact: 80 } });
  assert.equal(engine.blankToOpen(withGuests, cfg), null);
  assert.ok(engine.teamFor(withGuests, cfg).length > 0);
  const priced = sheetFor({ event: 'wedding', guests: { exact: 80 } }).estimate;
  assert.ok(priced && priced.state === 'priced' && priced.amount > 0, 'a price on the sheet: ' + JSON.stringify(priced));
  // Not asked: a role that adds someone, performers, a custom event, "not sure" guests.
  assert.equal(engine.blankToOpen(engine.chooseNeed(state({ event: 'wedding' }), 'bar', cfg), cfg), null);
  assert.equal(engine.blankToOpen(state({ event: 'wedding', need: 'performers' }), cfg), null);
  assert.equal(engine.blankToOpen(state({ event: 'custom', eventText: 'A murder mystery' }), cfg), null);
  assert.equal(engine.blankToOpen(state({ event: 'wedding', guests: { band: 'unsure' } }), cfg), null);
  // Nothing chosen still opens the event picker first; the examples are never choices.
  assert.equal(engine.blankToOpen(state(), cfg), 'event');
});

test('choosing a need that stands for one role puts that role on as 1, "you asked" (fix 4)', () => {
  const cfg = config();
  const pick = (key: string, from: Record<string, unknown> = {}) => engine.chooseNeed(state(from), key, cfg);
  const roles = (s: { roles: Array<{ key: string; count: number; source: string }> }) => s.roles.map((r) => [r.key, r.count, r.source]);

  assert.deepEqual(roles(pick('bar')), [['bar', 1, 'you_asked']]);
  assert.deepEqual(roles(pick('waiting')), [['waiting', 1, 'you_asked']]);
  assert.deepEqual(roles(pick('kitchen')), [['chef', 1, 'you_asked']]);
  // The right team, a mixed team, performers and something different behave as before: nothing added.
  for (const key of ['right_team', 'mixed', 'performers', 'custom']) assert.deepEqual(roles(pick(key)), [], key);

  // A count the visitor already set for that need is kept, never reset to 1.
  assert.deepEqual(roles(pick('bar', { roles: [{ key: 'bar', count: 4, source: 'you_asked' }] })), [['bar', 4, 'you_asked']]);
  // Picking the same need again changes nothing (they may have stepped it down to 0 on purpose).
  assert.deepEqual(roles(pick('bar', { need: 'bar', roles: [] })), []);
  // Switching need drops the old group's counts, keeps roles added on the sheet, and adds the new role.
  const switched = pick('bar', { need: 'kitchen', roles: [{ key: 'chef', count: 2, source: 'you_asked' }, { key: 'cleaner', count: 1, source: 'you_asked', addedOnSheet: true }] });
  assert.deepEqual(roles(switched), [['cleaner', 1, 'you_asked'], ['bar', 1, 'you_asked']]);
  // A role they removed earlier comes back when they choose it again.
  assert.deepEqual(pick('bar', { dismissed: ['bar'] }).dismissed, []);
  // Every role a need adds is a real role in its own group.
  for (const n of cfg.planner.options.needs) {
    if (n.adds) assert.ok(n.roles.includes(n.adds) && cfg.planner.roles.some((r: { key: string }) => r.key === n.adds), n.key);
  }
});

test('bar staff, then 18:00 to 23:00: 1 bar staff and a £105 estimated subtotal at Standard (acceptance)', () => {
  const cfg = config();
  const s = engine.chooseNeed(state(), 'bar', cfg);
  s.start = '18:00';
  s.end = '23:00';
  const sheet = engine.buildSheet(s, cfg, calc, TODAY);
  assert.deepEqual(sheet.team.map((t: { key: string; count: number; source: string }) => [t.key, t.count, t.source]), [['bar', 1, 'you_asked']]);
  assert.equal(sheet.level, 'standard');
  assert.equal(sheet.estimate.label, 'Estimated total');
  assert.equal(sheet.estimate.amount, 5 * PRICING.standardRate);
  assert.equal(sheet.estimate.text, '£105', 'at the current Standard rate');
});

test('payment terms are one value: the sheet, the staff pages and /book all read SITE_TERMS.paymentTerms (fix 5)', () => {
  const original = SITE_TERMS.paymentTerms;
  const probe = 'Probe terms: paid on the night.';
  try {
    // Worked from BOOKING_TERMS (config/pricing.ts); every reader follows.
    SITE_TERMS.paymentTerms = probe;
    assert.equal(config().terms.paymentTerms, probe, 'the Call Sheet');
    // The staff pages and /book carry it as their Payment line.
    for (const [view, path] of [['service', '/hire/bar-staff'], ['book', '/book']]) {
      assert.ok(renderView(view, { path }).includes('Payment: probe terms: paid on the night.'), path);
    }
  } finally {
    SITE_TERMS.paymentTerms = original;
  }
});

/* ------------------------------------------------- the examples (Dec 2026 audit) */

test('the example date is the first Saturday at least three days away, never in the past', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { exampleDate, plannerExamples } = require('../config/planner-rules');
  const cases: Array<[string, string]> = [
    ['2026-12-09', '2026-12-12'], // Wednesday: Saturday is three days on
    ['2026-12-10', '2026-12-19'], // Thursday: Saturday is two days on, so the next one
    ['2026-12-12', '2026-12-19'], // Saturday itself
    ['2026-12-20', '2026-12-26'], // past "Sat 19 Dec"
    ['2026-12-30', '2027-01-02'], // over the new year
  ];
  for (const [today, expected] of cases) {
    assert.equal(exampleDate(today), expected, `server, ${today}`);
    assert.equal(engine.exampleDate(today), expected, `browser, ${today}`);
  }
  // Shown as "Sat 26 Dec"; the year stays in dateIso.
  const ex = plannerExamples('2026-12-20', []);
  assert.equal(ex.date, 'Sat 26 Dec');
  assert.equal(ex.dateIso, '2026-12-26');
  assert.equal(engine.dateLabel(ex.dateIso, '2026-12-20'), ex.date);
  // London's day, not the visitor's clock: 00:30 on 1 June in London is still 31 May in UTC.
  assert.equal(engine.londonToday(new Date('2026-05-31T23:30:00Z')), '2026-06-01');
});

test('the example occasion is Christmas only while the Christmas banner is live', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { plannerExamples } = require('../config/planner-rules');
  assert.equal(plannerExamples('2026-12-09', ['christmas', 'new-years-eve']).event, 'a Christmas party');
  assert.equal(plannerExamples('2026-12-26', ['new-years-eve']).event, 'a private party');
  // Banner still up, but the example date has reached Sat 26 Dec: nobody plans a Christmas party for Boxing Day.
  assert.equal(plannerExamples('2026-12-16', ['christmas']).event, 'a Christmas party');
  assert.equal(plannerExamples('2026-12-17', ['christmas']).event, 'a private party');
  assert.equal(plannerExamples('2027-03-01', []).event, 'a private party');
  // The page names the example, so the browser shows the same one.
  const { seasonState } = require('../site/view');
  const live = seasonState().banner.map((p: { key: string }) => p.key);
  const html = renderView('index', { path: '/' });
  const expected = plannerExamples(require('../config/planner-rules').londonToday(), live);
  assert.match(html, new RegExp(`data-example-event="${expected.eventKey}"`));
});

/* ------------------------------------------- the review of 22 Dec 2026 */

test('narrower guest bands: none wider than 100 below 500, and the old wide ones still open from a link', () => {
  const cfg = config();
  const live = cfg.planner.options.guests.filter((g: { retired?: boolean; max?: number }) => !g.retired && g.max);
  for (const g of live) assert.ok(g.max - g.min < 100 || g.min < 100, g.key);
  // An old share link with "251–500" still opens, and is still priced.
  const old = engine.decodeState('#' + engine.encodeState(state({ event: 'wedding', guests: { band: '251_500' } })), cfg);
  assert.deepEqual(old.guests, { band: '251_500' });
  assert.equal(engine.buildSheet(old, cfg, calc, TODAY).estimate.state, 'priced');
  // The sentence's own form offers only the new bands.
  const html = renderView('index', { path: '/' });
  assert.doesNotMatch(html, /value="251_500"/);
  assert.match(html, /value="251_300"/);
});

test('"How is the food served?" sizes the waiting staff: a wedding starts seated, a buffet needs fewer', () => {
  const seated = sheetFor({ event: 'wedding', guests: { exact: 120 } });
  const waiters = (sheet: { team: Line[] }) => sheet.team.find((t) => t.key === 'waiting')!.count;
  assert.deepEqual(seated.style, { value: 'seated', chosen: false });
  assert.equal(waiters(seated), Math.ceil(120 / 15));
  assert.ok(seated.estimate.notes.some((n: string) => /sized for a seated meal/.test(n)));
  const buffet = sheetFor({ event: 'wedding', guests: { exact: 120 }, style: 'buffet' });
  assert.equal(waiters(buffet), Math.ceil(120 / 20));
  // 450 seated 30 (one per 15); a buffet one per 20 (owner, 22 Dec 2026).
  assert.equal(waiters(sheetFor({ event: 'wedding', guests: { exact: 450 } })), 30);
  assert.equal(waiters(sheetFor({ event: 'wedding', guests: { exact: 450 }, style: 'buffet' })), 23);
  // Not sure: seated numbers, and says a buffet needs fewer.
  const unsure = sheetFor({ event: 'wedding', guests: { exact: 120 }, style: 'unsure' });
  assert.equal(waiters(unsure), 8);
  assert.ok(unsure.estimate.notes.some((n: string) => /A buffet usually needs fewer/.test(n)));
  // Drinks and canapés: sized on its own number.
  const canapes = sheetFor({ event: 'wedding', guests: { exact: 120 }, style: 'canapes' });
  assert.equal(waiters(canapes), Math.ceil(120 / config().planner.rules.ratios.wedding.waiting.canapes));
  assert.equal(canapes.pending.length, 0);
  assert.equal(engine.decodeState('#' + engine.encodeState(state({ event: 'wedding', guests: { exact: 120 }, style: 'canapes' })), config()).style, 'canapes');
  assert.ok(buffet.estimate.amount < seated.estimate.amount);
  // A party starts as a buffet, and can be seated.
  assert.equal(sheetFor({ event: 'private_party', guests: { exact: 120 } }).style.value, 'buffet');
  assert.equal(waiters(sheetFor({ event: 'private_party', guests: { exact: 120 } })), 6);
  assert.equal(waiters(sheetFor({ event: 'private_party', guests: { exact: 120 }, style: 'seated' })), 10);
  // Not asked where the food doesn't size anyone (an exhibition), or for a team they set themselves.
  assert.equal(sheetFor({ event: 'exhibition', guests: { exact: 120 } }).style, null);
  assert.equal(sheetFor({ event: 'wedding', guests: { exact: 120 }, need: 'bar', roles: [{ key: 'bar', count: 2, source: 'you_asked' }] }).style, null);
  // It travels in the link and the enquiry.
  const s = state({ event: 'wedding', guests: { exact: 120 }, style: 'buffet' });
  assert.equal(engine.decodeState('#' + engine.encodeState(s), config()).style, 'buffet');
  const payload = engine.buildEnquiry(s, engine.buildSheet(s, config(), calc, TODAY), { email: 'a@example.com' }, config(), '');
  assert.equal(payload.serviceStyle, 'Buffet');
});

test('each role can have its own hours, priced on them, and they travel in the link', () => {
  const team = [{ key: 'waiting', count: 4, source: 'you_asked' }, { key: 'bar', count: 2, source: 'you_asked' }];
  const same = sheetFor({ roles: team, start: '18:00', end: '23:00' });
  const own = sheetFor({ roles: team, start: '18:00', end: '23:00', hours: { bar: { start: '18:00', end: '01:00' } } });
  const rates = config().rates;
  const bar = calc.quoteShift({ start: '18:00', end: '01:00', finishesNextDay: true, staff: [{ role: 'bar', count: 2 }] }, rates).total;
  assert.equal(own.estimate.amount, 4 * 5 * PRICING.standardRate + bar);
  assert.ok(own.estimate.amount > same.estimate.amount);
  assert.match(own.estimate.covers, /each role for its own hours/);
  assert.ok(own.estimate.notes.some((n: string) => /after-midnight/.test(n)));
  assert.deepEqual(own.team.find((t: { key: string }) => t.key === 'bar').hours, { start: '18:00', end: '01:00' });
  // Half set is not set: priced on the team's hours.
  assert.equal(sheetFor({ roles: team, start: '18:00', end: '23:00', hours: { bar: { start: '20:00', end: null } } }).estimate.amount, same.estimate.amount);
  const s = state({ roles: team, start: '18:00', end: '23:00', hours: { bar: { start: '18:00', end: '01:00' } } });
  assert.deepEqual(engine.decodeState('#' + engine.encodeState(s), config()).hours, { bar: { start: '18:00', end: '01:00' } });
  const payload = engine.buildEnquiry(s, engine.buildSheet(s, config(), calc, TODAY), { email: 'a@example.com' }, config(), '');
  assert.match(payload.message, /Bar staff \(18:00 to 01:00\)/);
});

test('a wedding booked 6 months ahead shows 10% off waiting and bar staff, as its own line', () => {
  const team = [{ key: 'waiting', count: 10, source: 'you_asked' }, { key: 'bar', count: 2, source: 'you_asked' }, { key: 'manager', count: 1, source: 'you_asked' }];
  const base = { event: 'wedding', roles: team, start: '15:00', end: '23:00' };
  const near = sheetFor({ ...base, date: '2027-03-01' });
  const far = sheetFor({ ...base, date: '2027-07-01' });
  assert.equal(near.estimate.discount, null);
  const off = (near.team.find((t: Line) => t.key === 'waiting').amount + near.team.find((t: Line) => t.key === 'bar').amount) / 10;
  assert.equal(far.estimate.discount.amount, Math.round(off));
  assert.equal(far.estimate.amount, near.estimate.amount - Math.round(off));
  assert.match(far.estimate.discount.text, /^Early booking: 10% off waiting staff and bar staff, −£/);
  // Only weddings.
  assert.equal(sheetFor({ ...base, event: 'private_party', date: '2027-07-01' }).estimate.discount, null);
  // And in the enquiry.
  const s = state({ ...base, date: '2027-07-01' });
  const payload = engine.buildEnquiry(s, engine.buildSheet(s, config(), calc, TODAY), { email: 'a@example.com' }, config(), '');
  assert.match(payload.message, /Early booking: 10% off/);
});

test('baristas are on the planner at their own rate', () => {
  const sheet = sheetFor({ roles: [{ key: 'barista', count: 2, source: 'you_asked' }], start: '09:00', end: '13:00' });
  assert.equal(sheet.estimate.amount, 2 * 4 * PRICING.baristaRate);
});
