import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
// Nothing listens here, so every query fails fast: the "database is down" case.
process.env.DATABASE_URL = 'postgresql://nobody:nothing@127.0.0.1:1/vergo_test';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { PRICING, SITE_TERMS } = require('../config/pricing');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { SITE } = require('../site/content');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { applySettings, defaultSettings, parseSettings, SETTING_SCHEMAS } = require('../site/settings');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { builtInContent, loadContentForTests, nextReloadAt, refreshContent, resetContentForTests, siteContent, startContentRefresh } = require('../site/store');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { defaultPromos } = require('../site/defaults');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { applyRates, defaultRates, publicRateList, rateBody, toPence } = require('../site/rates');

test.afterEach(() => {
  loadContentForTests();
  resetContentForTests();
});

test('the defaults are today\'s values', () => {
  const s = defaultSettings();
  assert.equal(s.rates.afterMidnightUpliftPct, 25);
  assert.deepEqual(
    defaultRates().map((r: { key: string; amountPence: number }) => [r.key, r.amountPence]),
    [['standard', 2100], ['premium', 2600], ['themed_hospitality', 2500], ['character_performer', 2600], ['santa_claus', 3500], ['makeup_artist', 3500], ['face_painting', 5500], ['event_chef', 2800], ['event_manager', 3200], ['barista', 2200], ['event_supervisor', 2800]],
  );
  assert.equal(s.contact.phoneDisplay, SITE.phoneDisplay);
  for (const key of Object.keys(SETTING_SCHEMAS)) {
    assert.ok(SETTING_SCHEMAS[key].safeParse(s[key]).success, `${key} defaults must pass their own schema`);
  }
});

test('rates are whole pence, hourly £12.71 to £100, and uplifts outside 0 to 100% are refused', () => {
  const santa = { key: 'santa', label: 'Santa', amountPence: 4500, unit: 'hour', category: 'seasonal', visibility: 'public', active: true };
  assert.equal(rateBody.safeParse(santa).success, true);
  assert.equal(rateBody.safeParse({ ...santa, amountPence: 1270 }).success, false);
  assert.equal(rateBody.safeParse({ ...santa, amountPence: 1271 }).success, true);
  assert.equal(rateBody.safeParse({ ...santa, amountPence: 10_001 }).success, false);
  assert.equal(rateBody.safeParse({ ...santa, amountPence: 45.5 }).success, false, 'pence are whole');
  assert.equal(rateBody.safeParse({ ...santa, unit: 'day', amountPence: 60_000 }).success, true);
  assert.equal(rateBody.safeParse({ ...santa, unit: 'quote', amountPence: null }).success, true);
  assert.equal(rateBody.safeParse({ ...santa, unit: 'quote', amountPence: 4500 }).success, false);
  assert.equal(rateBody.safeParse({ ...santa, unit: 'hour', amountPence: null }).success, false);
  assert.equal(toPence(19.99), 1999);
  assert.equal(toPence(0.29), 29);

  const rates = defaultSettings().rates;
  assert.equal(SETTING_SCHEMAS.rates.safeParse({ ...rates, afterMidnightUpliftPct: 101 }).success, false);
});

test('a bad row keeps its default; a good one is applied everywhere', () => {
  // A rates row saved before the rate card had amounts in it: they're ignored, the rest applies.
  const legacy = { ...defaultSettings().rates, standardRate: 30, afterMidnightUpliftPct: 50 };
  const settings = parseSettings([
    { key: 'rates', value: legacy },
    { key: 'promises', value: { confirmationPromise: '' } },
    { key: 'unknown', value: 1 },
  ]);
  assert.equal(settings.rates.afterMidnightUpliftPct, 50);
  assert.equal(settings.promises.confirmationPromise, SITE_TERMS.confirmationPromise);
  applySettings(settings);
  assert.equal(PRICING.standardRate, 21);
  assert.equal(PRICING.afterMidnightMultiplier, 1.5);

  // The rate card: a good core row applies; a bad one keeps the default.
  const card = defaultRates().map((r: any) => (r.key === 'standard' ? { ...r, amountPence: 2000 } : r.key === 'premium' ? { ...r, amountPence: 5 } : r));
  applyRates(card);
  assert.equal(PRICING.standardRate, 20);
  assert.equal(PRICING.premiumRate, 26);
});

test('only active, public rates reach the tokens and the public API', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { siteTokens } = require('../site/content');
  const base = { category: 'seasonal', active: true, sortOrder: 9 };
  applyRates([
    ...defaultRates(),
    { ...base, key: 'santa', label: 'Santa', amountPence: 4500, unit: 'hour', visibility: 'public' },
    { ...base, key: 'reindeer', label: 'Reindeer handler', amountPence: 60000, unit: 'day', visibility: 'public' },
    { ...base, key: 'secret', label: 'Trade rate', amountPence: 1500, unit: 'hour', visibility: 'quote_only' },
    { ...base, key: 'old', label: 'Retired', amountPence: 2000, unit: 'hour', visibility: 'public', active: false },
    { ...base, key: 'grotto', label: 'Grotto build', amountPence: null, unit: 'quote', visibility: 'public' },
  ]);
  const keys = publicRateList().map((r: { key: string }) => r.key);
  assert.deepEqual(keys, ['standard', 'premium', 'themed_hospitality', 'character_performer', 'santa_claus', 'makeup_artist', 'face_painting', 'event_chef', 'event_manager', 'barista', 'santa', 'reindeer', 'event_supervisor']);
  const t = siteTokens();
  assert.equal(t.RATE_SANTA, '£45');
  assert.equal(t.RATE_SANTA_NUMBER, '45.00');
  assert.equal(t.RATE_REINDEER, '£600 a day');
  assert.equal(t.RATE_STANDARD, '£21');
  assert.equal(t.RATE_SECRET, undefined);
  assert.equal(t.RATE_OLD, undefined);
  assert.equal(t.RATE_GROTTO, undefined);
});

test('with the database down, a refresh keeps the site on its last good copy', async () => {
  const started = Date.now();
  await refreshContent();
  assert.ok(Date.now() - started < 2000, 'a failed refresh must not hang');
  assert.equal(siteContent().source, 'defaults');
  assert.equal(PRICING.standardRate, 21);
});

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** A database copy, told apart by its one recent-work title. */
const dbCopy = (title: string) => ({ ...builtInContent(), recentWork: [{ title, detail: '' }], source: 'database' });
const recentTitle = () => siteContent().recentWork.map((w: { title: string }) => w.title).join();

// The live site in November 2026: a database waking from sleep, or a new
// machine's first connections, took over 500ms, and the reload was dropped.
test('a reload slower than its wait still goes in when it arrives', async () => {
  loadContentForTests(() => delay(150).then(() => [dbCopy('late'), []]));
  await refreshContent(20);
  assert.equal(siteContent().source, 'defaults', 'the caller stops waiting at 20ms');
  await delay(250);
  assert.equal(siteContent().source, 'database');
  assert.equal(recentTitle(), 'late');
});

test('a slow reload never overwrites the copy from a later one', async () => {
  loadContentForTests(() => delay(150).then(() => [dbCopy('older'), []]));
  await refreshContent(10);
  loadContentForTests(() => delay(10).then(() => [dbCopy('newer'), []]));
  await refreshContent(200);
  assert.equal(recentTitle(), 'newer');
  await delay(250);
  assert.equal(recentTitle(), 'newer', 'the older reload arrived last and was dropped');
});

test('after a failed reload a visit may try again in a minute; after a good one, in ten', async () => {
  loadContentForTests(() => Promise.reject(new Error('database asleep')));
  await refreshContent(100);
  assert.equal(siteContent().source, 'defaults');
  const retryIn = nextReloadAt() - Date.now();
  assert.ok(retryIn > 50_000 && retryIn <= 60_000, `retry in ${retryIn}ms`);

  loadContentForTests(async () => [dbCopy('good'), []]);
  await refreshContent(100);
  assert.equal(recentTitle(), 'good');
  const nextIn = nextReloadAt() - Date.now();
  assert.ok(nextIn > 9 * 60_000 && nextIn <= 10 * 60_000, `next reload in ${nextIn}ms`);
});

test('a new machine waits for its first copy, but no longer than its limit', async () => {
  loadContentForTests(() => delay(30).then(() => [dbCopy('boot'), []]));
  let t = Date.now();
  await startContentRefresh(2000);
  assert.ok(Date.now() - t < 1000, 'done as soon as the copy is in');
  assert.equal(recentTitle(), 'boot');

  resetContentForTests();
  loadContentForTests(() => delay(300).then(() => [dbCopy('slow boot'), []]));
  t = Date.now();
  await startContentRefresh(50);
  assert.ok(Date.now() - t < 250, 'stops waiting at the limit');
  assert.equal(siteContent().source, 'defaults');
  await delay(350);
  assert.equal(recentTitle(), 'slow boot');
});

test('season windows are London days', () => {
  const [christmas] = defaultPromos(2026);
  // 1 September is BST, so midnight in London is 23:00 UTC the day before.
  assert.equal(christmas.startsAt.toISOString(), '2026-08-31T23:00:00.000Z');
  // 20 December is after the clocks go back: GMT.
  assert.equal(christmas.endsAt.toISOString(), '2026-12-20T23:59:59.999Z');
  // The header item shows for the banner's dates.
  assert.equal(christmas.navStartsAt, null);
});

test('the season decides the banner, the header item and the homepage section', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { seasonState, renderBlock } = require('../site/view');
  const at = (iso: string) => {
    const s = seasonState(new Date(iso));
    return { banner: s.banner.map((p: { key: string }) => p.key).join('+'), header: s.header ? s.header.key : '' };
  };
  assert.deepEqual(at('2026-08-31T22:59:59Z'), { banner: '', header: '' }); // 31 Aug, 11:59pm BST
  assert.deepEqual(at('2026-08-31T23:00:00Z'), { banner: 'christmas', header: 'christmas' }); // 1 Sep
  assert.deepEqual(at('2026-10-30T12:00:00Z'), { banner: 'christmas', header: 'christmas' });
  // New Year's Eve joins the banner on 1 November (GMT by then); Christmas,
  // ending first, keeps the homepage section until its banner ends.
  assert.deepEqual(at('2026-10-31T23:59:59Z'), { banner: 'christmas', header: 'christmas' });
  assert.deepEqual(at('2026-11-01T00:00:00Z'), { banner: 'christmas+new-years-eve', header: 'christmas' });
  assert.deepEqual(at('2026-12-20T23:59:59Z'), { banner: 'christmas+new-years-eve', header: 'christmas' });
  assert.deepEqual(at('2026-12-21T00:00:00Z'), { banner: 'new-years-eve', header: 'new-years-eve' });
  // Boxing Day: nothing Christmas in the banner, the header or the homepage section.
  assert.deepEqual(at('2026-12-26T12:00:00Z'), { banner: 'new-years-eve', header: 'new-years-eve' });
  assert.deepEqual(at('2026-12-31T23:59:59Z'), { banner: 'new-years-eve', header: 'new-years-eve' });
  // From 1 January: weddings and summer, a banner only (Weddings is in the header all year).
  assert.deepEqual(at('2027-01-01T00:00:00Z'), { banner: 'weddings-summer-2027', header: '' });
  assert.deepEqual(at('2027-08-31T22:59:59Z'), { banner: 'weddings-summer-2027', header: '' });
  assert.deepEqual(at('2027-08-31T23:00:00Z'), { banner: '', header: '' });

  // Outside a season the blocks render nothing, rather than an empty shell.
  const realNow = Date.now;
  Date.now = () => Date.parse('2027-10-02T12:00:00Z');
  const RealDate = Date;
  // seasonState() defaults to new Date(); pin it for the block renders.
  (global as any).Date = class extends RealDate {
    constructor(...args: any[]) { super(...(args.length ? args : [RealDate.parse('2027-10-02T12:00:00Z')]) as []); }
  };
  try {
    assert.equal(renderBlock('season-feature', {}, { path: '/' }), '');
    const header = renderBlock('header', {}, { path: '/' });
    assert.doesNotMatch(header, /season-banner|nav-link--season/);
    // Out of season the header has no season link at all, just the links and Book staff.
    assert.doesNotMatch(header, /href="\/special-events/);
    assert.match(header, /href="\/book">Book staff</);
    // The event pages stay linked from the footer all year.
    const footer = renderBlock('footer', {}, { path: '/' });
    assert.match(footer, /href="\/special-events\/christmas"/);
    assert.match(footer, /href="\/special-events\/new-years-eve"/);
  } finally {
    (global as any).Date = RealDate;
    Date.now = realNow;
  }
  assert.match(renderBlock('header', {}, { path: '/terms' }) || '', /data-shared-header/);
});

test('booking terms and company details are validated, then reach the pricing, the tokens and the calculator', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { siteTokens } = require('../site/content');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { quoteShift } = require('../config/pricing');
  const s = defaultSettings();
  assert.equal(s.terms.minimumChargeHours, 4);
  assert.equal(s.company.companyNumber, '16627585');
  assert.equal(SETTING_SCHEMAS.terms.safeParse({ ...s.terms, minimumChargeHours: 0 }).success, false);
  assert.equal(SETTING_SCHEMAS.terms.safeParse({ ...s.terms, overrunBlockMinutes: 20 }).success, false);
  assert.equal(SETTING_SCHEMAS.terms.safeParse({ ...s.terms, newYearsEveFromHour: 24 }).success, false);
  assert.equal(SETTING_SCHEMAS.company.safeParse({ ...s.company, companyNumber: '1234' }).success, false);
  assert.equal(SETTING_SCHEMAS.company.safeParse({ ...s.company, registeredOffice: 'London' }).success, false);

  applySettings({
    ...s,
    terms: { ...s.terms, minimumChargeHours: 5, overrunBlockMinutes: 15, newYearsEveFromHour: 20 },
    company: { ...s.company, companyNumber: 'SC123456' },
  });
  assert.equal(PRICING.minimumChargeHours, 5);
  assert.equal(PRICING.specialEvents.minimumChargeHours, 5);
  // A row saved before 27 Dec 2026 still loads, and its old wording is ignored.
  const saved = parseSettings([{ key: 'terms', value: { ...s.terms, minimumChargeHours: 6, cancellation: 'Free 48h+ before.', paymentTerms: 'First booking paid upfront.' } }]);
  assert.equal(saved.terms.minimumChargeHours, 6);
  assert.ok(!('cancellation' in saved.terms) && !('paymentTerms' in saved.terms));
  assert.match(SITE_TERMS.cancellation, /^Free up to 14 days before\./);
  const t = siteTokens();
  assert.equal(t.MIN_HOURS, '5');
  assert.equal(t.MIN_HOURS_WORD, 'five');
  assert.equal(t.OVERRUN_MINUTES, '15');
  assert.equal(t.NYE_FROM, '8pm');
  assert.equal(t.COMPANY_NUMBER, 'SC123456');
  // A 3-hour shift bills the new 5-hour minimum; 5h10m rounds to the next 15 minutes.
  assert.equal(quoteShift({ start: '18:00', end: '21:00', staff: [{ role: 'Waiting staff', count: 1 }] }).billedMinutes, 300);
  assert.equal(quoteShift({ start: '18:00', end: '23:10', staff: [{ role: 'Waiting staff', count: 1 }] }).billedMinutes, 315);
});

test('event pages switch to next year once their season has passed, and stay up', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { eventSeason, renderView } = require('../site/view');
  const at = (key: string, iso: string) => eventSeason(key, key, new Date(iso));

  // Christmas's page runs past its banner (20 December) to New Year's Eve.
  assert.equal(at('christmas', '2026-12-21T12:00:00Z').inSeason, true);
  assert.equal(at('christmas', '2026-12-31T23:59:59Z').inSeason, true);
  assert.deepEqual(at('christmas', '2027-01-01T00:00:00Z'), { inSeason: false, year: 2027, label: 'Christmas', line: 'Now booking Christmas 2027.' });
  assert.equal(at('new-years-eve', '2026-12-31T23:59:59Z').inSeason, true);
  assert.equal(at('new-years-eve', '2027-01-01T00:00:00Z').line, 'Now booking New Year’s Eve 2027.');
  // No promo: the page shows as it is, with no dates line.
  assert.deepEqual(at('festival', '2026-11-01T00:00:00Z'), { inSeason: true, year: 2026, label: 'festival', line: null });

  const RealDate = Date;
  const render = (iso: string) => {
    (global as any).Date = class extends RealDate {
      constructor(...args: any[]) { super(...(args.length ? args : [RealDate.parse(iso)]) as []); }
      static now() { return RealDate.parse(iso); }
    };
    try {
      return renderView('special-events/christmas', { path: '/special-events/christmas' });
    } finally {
      (global as any).Date = RealDate;
    }
  };
  const inSeason = render('2026-12-01T12:00:00Z');
  assert.doesNotMatch(inSeason, /data-block="event-season"/);

  const after = render('2027-01-02T12:00:00Z');
  assert.match(after, /data-block="event-season"/);
  assert.match(after, /<h2 id="season-heading">Now booking Christmas 2027<\/h2>/);
  // Everything else stays, so the page keeps its rankings.
  assert.match(after, /<h1>Christmas Party Staff<\/h1>/);
  assert.match(after, /id="christmasForm"/);

  (global as any).Date = class extends RealDate {
    constructor(...args: any[]) { super(...(args.length ? args : [RealDate.parse('2027-01-02T12:00:00Z')]) as []); }
    static now() { return RealDate.parse('2027-01-02T12:00:00Z'); }
  };
  let nye: string;
  try {
    nye = renderView('special-events/new-years-eve', { path: '/special-events/new-years-eve' });
  } finally {
    (global as any).Date = RealDate;
  }
  assert.match(nye, /<h2 id="season-heading">Now booking New Year’s Eve 2027<\/h2>/);
  assert.match(nye, /id="nyeForm"/);
  // The form dates the brief to next year's 31 December.
  assert.match(nye, /name="eventDate" value="2027-12-31"/);
});

test('a page the stored content breaks renders from the built-in content; the 500 page stands on its own', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { renderView } = require('../site/view');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { builtInContent, withContent } = require('../site/store');
  const broken = { ...siteContent(), faqs: null };
  assert.throws(() => withContent(broken, () => renderView('special-events/christmas', { path: '/special-events/christmas' })));
  const fallback = withContent(builtInContent(), () => renderView('special-events/christmas', { path: '/special-events/christmas' }));
  assert.equal(fallback, renderView('special-events/christmas', { path: '/special-events/christmas' }), 'the fallback is today\'s page');

  const page = withContent(builtInContent(), () => renderView('500', { path: '/500' }));
  assert.match(page, /<h1>This page didn't load<\/h1>/);
  assert.match(page, /noindex, nofollow/);
  assert.match(page, new RegExp(SITE.phoneDisplay));
  assert.match(page, /data-shared-header/);
});
