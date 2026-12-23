/**
 * The event planner's logic, with no DOM: turns what a visitor chose in the
 * sentence into a Call Sheet, prices it through VergoQuoteCalc, writes and
 * reads the share link, and builds the enquiry sent to VERGO.
 *
 * Loaded in the browser as window.VergoPlanner (pages/js/planner.js draws it)
 * and in Node by src/__tests__/planner.test.ts, which runs it against the real
 * config the server builds. No rate, rule or option lives here: they all
 * arrive in `cfg` = { planner: { options, roles, rules }, rates, terms }.
 *
 * The state:
 *   event      option key, 'custom', or null      eventText  free text (custom)
 *   guests     { band: key } | { exact: n } | null
 *   date       'YYYY-MM-DD' | 'tbc' | null
 *   city       option key | null
 *   need       option key | 'custom' | null        needText   free text (custom)
 *   roles      [{ key, count, source, auto }]      source: you_asked | we_suggest;
 *              auto: put on as 1 by choosing a need, not counted by the visitor
 *   dismissed  role keys whose suggestion was removed
 *   start, end 'HH:MM' | null                      level 'standard' | 'premium' | null (the occasion's own)
 *   extras     extra keys                          idea  free text
 *   followUps  { when, people, budget, where }     free text / band keys
 *
 * Free text never leaves memory except in the enquiry itself: it is not in
 * the share link, analytics or the draft's structured part.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VergoPlanner = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var FORMAT = 'v1';
  var MESSAGE_LIMIT = 1990; // the quotes route keeps 2,000 characters of a message
  var BUDGETS = [
    { key: 'u500', label: 'Under £500' },
    { key: '500_1500', label: '£500–£1,500' },
    { key: '1500_5000', label: '£1,500–£5,000' },
    { key: '5000_plus', label: '£5,000+' },
    { key: 'unsaid', label: 'Prefer not to say' }
  ];

  /* ------------------------------------------------------------ helpers */

  function find(list, key) {
    for (var i = 0; i < (list || []).length; i++) if (list[i].key === key) return list[i];
    return null;
  }

  function clockMinutes(value) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(value || ''));
    if (!m) return null;
    var n = Number(m[1]) * 60 + Number(m[2]);
    return n >= 0 && n < 1440 ? n : null;
  }

  /** 'YYYY-MM-DD' that many months on, as a string to compare (day not clamped: it only orders). */
  function addMonths(day, months) {
    var y = Number(String(day).slice(0, 4)), m = Number(String(day).slice(5, 7)) - 1 + months;
    var mm = m % 12;
    return (y + Math.floor(m / 12)) + '-' + (mm < 9 ? '0' : '') + (mm + 1) + String(day).slice(7, 10);
  }

  function isDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
    var d = new Date(value + 'T12:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
  }

  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /** "Sat 19 Dec" (and the year, when it isn't this one or next). */
  function dateLabel(value, today) {
    if (value === 'tbc') return 'Date not fixed yet';
    if (!isDate(value)) return '';
    var d = new Date(value + 'T12:00:00Z');
    var label = DAYS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()];
    var thisYear = Number(String(today || '').slice(0, 4)) || new Date().getFullYear();
    if (d.getUTCFullYear() !== thisYear && d.getUTCFullYear() !== thisYear + 1) label += ' ' + d.getUTCFullYear();
    return label;
  }

  /** "2026-12-09": today in London, whatever the visitor's clock is set to. */
  function londonToday(now) {
    var d = now || new Date();
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
    } catch (e) {
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
  }

  /**
   * The example date in the sentence: the first Saturday at least three days
   * from today, yyyy-mm-dd. config/planner-rules.ts exampleDate() is the server's copy.
   */
  function exampleDate(today) {
    var d = new Date(today + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + 3);
    d.setUTCDate(d.getUTCDate() + ((6 - d.getUTCDay() + 7) % 7));
    return d.toISOString().slice(0, 10);
  }

  function money(value) {
    var whole = Math.round(value * 100) % 100 === 0;
    return '£' + value.toLocaleString('en-GB', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
  }

  function clean(text, max) {
    return String(text || '').replace(/\s+/g, ' ').trim().slice(0, max || 600);
  }

  /** "£5,208", "£5,208–£9,912", or "From £5,208" when there's no top. */
  function moneyRange(low, high) {
    if (high === null) return 'From ' + money(low);
    return high > low ? money(low) + '–' + money(high) : money(low);
  }

  /** A line's count as shown: "4", "21–42", "42+". */
  function countText(t) {
    if (t.max === null) return t.count + '+';
    return t.max > t.count ? t.count + '–' + t.max : String(t.count);
  }

  /* --------------------------------------------------------------- state */

  function emptyState() {
    return {
      event: null, eventText: '', guests: null, date: null, city: null,
      need: null, needText: '', roles: [], dismissed: [],
      start: null, end: null, level: null, style: null, hours: {}, extras: [],
      idea: '', followUps: { when: '', people: '', budget: '', where: '' }
    };
  }

  function isCustom(state) {
    return state.event === 'custom' || state.need === 'custom' || state.city === 'elsewhere';
  }

  /** Whether the visitor has chosen anything at all. */
  function hasAnything(state) {
    return Boolean(state.event || state.guests || state.date || state.city || state.need || (state.roles || []).length);
  }

  var BLANK_ORDER = ['event', 'guests', 'date', 'city', 'need'];

  /**
   * What the main button should do. With nothing chosen in the sentence, the
   * name of the blank to open first, so an untouched sentence (all examples)
   * never becomes an empty sheet. Given the config: with no guest number and
   * nobody on the team so far, 'guests', every time (owner, 23 Dec 2026), so
   * the sheet never opens with no team and no price; "Not sure yet" in the
   * picker is the way on without a number. Never for performers or a custom
   * event. Otherwise null: draw the sheet.
   */
  function blankToOpen(state, cfg) {
    var any = false;
    for (var i = 0; i < BLANK_ORDER.length; i++) if (state[BLANK_ORDER[i]]) any = true;
    if (!any) return BLANK_ORDER[0];
    if (!cfg) return null;
    if (state.guests || state.event === 'custom' || state.need === 'performers') return null;
    return teamFor(state, cfg).length ? null : 'guests';
  }

  /**
   * The visitor picks who they need (a key from options.needs, or 'custom').
   * Counts for roles outside the new need go; roles added on the sheet stay.
   * A need that stands for one role (its `adds`: bar staff, waiting, kitchen)
   * puts that role on as 1 person they asked for, unless one of the need's
   * roles is already counted. "The right team", "a mixed team" and
   * performers add nothing. Picking the same need again changes nothing.
   * Changes and returns `state`.
   */
  function chooseNeed(state, key, cfg) {
    if (key === 'custom') { state.need = 'custom'; return state; }
    var need = find(cfg.planner.options.needs, key);
    if (!need || state.need === key) return state;
    var group = need.roles || [];
    state.roles = (state.roles || []).filter(function (r) { return group.indexOf(r.key) !== -1 || r.addedOnSheet; });
    state.need = key;
    state.needText = '';
    var counted = state.roles.some(function (r) { return group.indexOf(r.key) !== -1 && r.count > 0; });
    if (need.adds && find(cfg.planner.roles, need.adds) && !counted) {
      state.roles.push({ key: need.adds, count: 1, source: 'you_asked', auto: true });
      state.dismissed = (state.dismissed || []).filter(function (k) { return k !== need.adds; });
    }
    return state;
  }

  /** The guests a team may be sized for: { min, max }, max null for "500+". Null with no number to work from. */
  function guestRange(state, cfg) {
    if (!state.guests) return null;
    if (state.guests.exact) return { min: state.guests.exact, max: state.guests.exact };
    var band = find(cfg.planner.options.guests, state.guests.band);
    return band && band.min ? { min: band.min, max: band.max || null } : null;
  }

  /**
   * The team we'd suggest, by role key, from the approved ratios. A sentence
   * left at "the right team" gets the occasion's whole team; a need that names
   * its roles gets only those. A guest band gives a range from both its ends.
   */
  function suggestionsFor(state, cfg) {
    var p = cfg.planner;
    var rules = p.rules;
    var range = guestRange(state, cfg);
    var out = {};
    if (!rules.approved || !range || range.min > (rules.maxGuests || Infinity) || isCustom(state)) return out;
    var style = styleFor(state, cfg);
    var all = rules.ratios['*'] || {};
    var byEvent = rules.ratios[state.event] || all;
    var need = find(p.options.needs, state.need);
    var keys = need && need.roles.length ? need.roles : Object.keys(byEvent);
    keys.forEach(function (key) {
      var rule = byEvent[key] || all[key];
      if (!rule || !rule.guestsPerStaff || !find(p.roles, key)) return;
      if (rule.fromGuests && range.min < rule.fromGuests) return;
      if ((state.dismissed || []).indexOf(key) !== -1) return;
      var sized = rule.seated || rule.buffet || rule.canapes;
      // Drinks and canapés with no number of its own: left for VERGO to confirm (pendingByStyle).
      if (sized && style && style.value === 'canapes' && !rule.canapes) return;
      var per = (style && sized && rule[style.value === 'unsure' ? 'seated' : style.value]) || rule.guestsPerStaff;
      var staff = function (guests) { return Math.max(1, Math.ceil(guests / per)); };
      out[key] = { key: key, count: staff(range.min), max: range.max === null ? null : staff(range.max), source: 'we_suggest' };
    });
    return out;
  }

  /**
   * How the food is served, when it changes the team: the visitor's choice, or
   * the occasion's usual way (a wedding is a seated meal, a party a buffet).
   * Null when no suggested role is sized by it. { value, chosen }.
   */
  function styleFor(state, cfg) {
    var p = cfg.planner;
    if (!p.rules.approved || !guestRange(state, cfg) || isCustom(state)) return null;
    var all = p.rules.ratios['*'] || {};
    var byEvent = p.rules.ratios[state.event] || all;
    var need = find(p.options.needs, state.need);
    var keys = need && need.roles.length ? need.roles : Object.keys(byEvent);
    var asked = keys.some(function (key) {
      var rule = byEvent[key] || all[key];
      return rule && (rule.seated || rule.buffet) && (state.dismissed || []).indexOf(key) === -1 && !(find(state.roles, key) && !find(state.roles, key).auto);
    });
    if (!asked) return null;
    var event = find(p.options.events, state.event);
    var value = state.style || (event && event.style) || 'buffet';
    return { value: value, chosen: Boolean(state.style) };
  }

  /** Roles the way the food is served leaves for VERGO to confirm: drinks and canapés, before it has a number. */
  function pendingByStyle(state, cfg) {
    var style = styleFor(state, cfg);
    if (!style || style.value !== 'canapes') return [];
    var all = cfg.planner.rules.ratios['*'] || {};
    var byEvent = cfg.planner.rules.ratios[state.event] || all;
    var need = find(cfg.planner.options.needs, state.need);
    var keys = need && need.roles.length ? need.roles : Object.keys(byEvent);
    return keys.filter(function (key) {
      var rule = byEvent[key] || all[key];
      return rule && (rule.seated || rule.buffet) && !rule.canapes && (state.dismissed || []).indexOf(key) === -1;
    });
  }

  /** The hours a role works when the visitor set its own: { start, end }, or null. */
  function ownHours(state, key) {
    var h = state.hours && state.hours[key];
    return h && clockMinutes(h.start) !== null && clockMinutes(h.end) !== null && h.start !== h.end ? { start: h.start, end: h.end } : null;
  }

  /** The service level: the visitor's choice, or the one their occasion starts at (weddings are Premium). */
  function levelFor(state, cfg) {
    if (!cfg.rates.premiumEnabled) return 'standard';
    if (state.level) return state.level;
    var event = find(cfg.planner.options.events, state.event);
    return (event && event.level) || 'standard';
  }

  /**
   * The roles on the sheet. What the visitor counted is used exactly as given;
   * suggestions fill in the roles they haven't counted or removed.
   */
  function teamFor(state, cfg) {
    var p = cfg.planner;
    var suggested = suggestionsFor(state, cfg);
    var out = [];
    // In the roles' own order, so a line doesn't jump when its count is changed.
    p.roles.forEach(function (role) {
      var r = find(state.roles, role.key);
      // A 1 that only stands for "bar staff" gives way to a number worked from the guests.
      if (r && r.auto && suggested[role.key]) r = null;
      if (r && r.source === 'we_suggest' && !p.rules.approved) return;
      if (r) out.push({ key: r.key, count: r.count, max: r.count, source: r.source === 'we_suggest' ? 'we_suggest' : 'you_asked' });
      else if (suggested[role.key]) out.push(suggested[role.key]);
    });
    return out;
  }

  /* ---------------------------------------------------------- the sheet */

  /**
   * The Call Sheet for a state. Pure: the same state and config always give
   * the same sheet. `calc` is VergoQuoteCalc; `today` is 'YYYY-MM-DD'.
   */
  function buildSheet(state, cfg, calc, today) {
    var p = cfg.planner;
    var o = p.options;
    var custom = isCustom(state);
    var event = state.event === 'custom' ? null : find(o.events, state.event);
    var city = find(o.cities, state.city);
    var need = state.need === 'custom' ? null : find(o.needs, state.need);

    var summary = [];
    if (state.event === 'custom') summary.push({ key: 'event', label: 'Event', value: clean(state.eventText, 120) || 'Something different' });
    else if (event) summary.push({ key: 'event', label: 'Event', value: event.label });
    if (state.guests && state.guests.exact) summary.push({ key: 'guests', label: 'Guests', value: String(state.guests.exact), big: true });
    else if (state.guests) {
      var band = find(o.guests, state.guests.band);
      if (band) summary.push({ key: 'guests', label: 'Guests', value: band.label, big: band.key !== 'unsure' });
    }
    if (state.date) summary.push({ key: 'date', label: 'Date', value: dateLabel(state.date, today) });
    if (city) summary.push({ key: 'city', label: 'Where', value: city.label });
    if (state.need === 'custom') summary.push({ key: 'need', label: 'You need', value: clean(state.needText, 300) || 'Something different' });
    else if (need) summary.push({ key: 'need', label: 'You need', value: need.label });

    // The team.
    var team = teamFor(state, cfg).map(function (r) {
      var role = find(p.roles, r.key);
      return {
        key: r.key, label: role.label, one: role.one, count: r.count, max: r.max, source: r.source,
        type: role.pricing === 'assessment' ? 'assessment' : 'provided',
        pricing: role.pricing, rate: (role.rateKey && cfg.rates[role.rateKey]) || undefined, premiumRole: role.rateKey === 'premiumRate', amount: null, amountMax: null,
        hours: ownHours(state, r.key)
      };
    });
    // Roles the visitor's need brings up, to count: only while the team is empty.
    // Once there is a team, the rest are under "Add a role".
    var pending = [];
    if (need && need.roles.length && !team.length) {
      need.roles.forEach(function (key) {
        if (team.some(function (t) { return t.key === key; })) return;
        if ((state.dismissed || []).indexOf(key) !== -1) return; // They took it off.
        var role = find(p.roles, key);
        if (role) pending.push({ key: key, label: role.label, type: role.pricing === 'assessment' ? 'assessment' : 'provided', source: 'vergo_to_confirm' });
      });
    }
    pendingByStyle(state, cfg).forEach(function (key) {
      if (team.some(function (t) { return t.key === key; }) || pending.some(function (t) { return t.key === key; })) return;
      var role = find(p.roles, key);
      if (role) pending.push({ key: key, label: role.label, type: 'provided', source: 'vergo_to_confirm' });
    });
    var teamToConfirm = !team.length && !pending.length && !custom;
    var guests = guestRange(state, cfg);
    // What would settle the team: their guest numbers, us (too big to size by rule), or roles they add.
    var teamNeeds = !teamToConfirm ? null : !p.rules.approved || (guests && guests.min > p.rules.maxGuests) ? 'vergo' : guests ? 'roles' : 'guests';

    // Prices: only standard-rate roles, only through the calculator. Until they set
    // their times, worked at the occasion's typical shift, and the sheet says so.
    var times = Boolean(clockMinutes(state.start) !== null && clockMinutes(state.end) !== null && state.start !== state.end);
    var endsNextDay = times && clockMinutes(state.end) <= clockMinutes(state.start);
    var chosenLevel = levelFor(state, cfg);
    var style = styleFor(state, cfg);
    var shift = times ? { start: state.start, end: state.end, assumed: false } : null;
    if (!shift && !state.start && !state.end && p.rules.approved) {
      var typical = p.rules.typicalShift && (p.rules.typicalShift[state.event] || p.rules.typicalShift['*']);
      if (typical) shift = { start: typical.start, end: typical.end, assumed: true };
    }
    // A New Year's Eve party with no date yet is still on New Year's Eve.
    var priceDate = isDate(state.date) ? state.date : state.event === 'new_years_eve' ? String(today).slice(0, 4) + '-12-31' : undefined;
    var priced = team.filter(function (t) { return t.pricing === 'standard' && t.count > 0; });
    // One service level for the whole booking: a cocktail specialist puts it at Premium (pricing.ts bookingLevel).
    var level = calc.bookingLevel ? calc.bookingLevel(chosenLevel, priced, cfg.rates) : chosenLevel;
    var levelByRole = level === 'premium' && chosenLevel !== 'premium';
    var quote = null;
    var open = priced.some(function (t) { return t.max === null; });
    var ranged = open || priced.some(function (t) { return t.max > t.count; });
    var highTotal = null;
    // A role with hours of its own is priced on them; the rest on the team's.
    var mixedHours = priced.some(function (t) { return t.hours; });
    var lineQuotes = [];
    if (shift && priced.length && !custom) {
      var quoteFor = function (staff, own) {
        var sh = own || shift;
        return calc.quoteShift({
          start: sh.start, end: sh.end, finishesNextDay: clockMinutes(sh.end) <= clockMinutes(sh.start),
          date: priceDate, level: level, staff: staff
        }, cfg.rates);
      };
      var staffAt = function (field) { return function (t) { return { role: t.key, count: t[field], rate: t.rate, premiumRole: t.premiumRole }; }; };
      priced.forEach(function (t) {
        var q = quoteFor([staffAt('count')(t)], t.hours);
        if (!q) return;
        lineQuotes.push(q);
        t.amount = q.total;
        t.amountMax = t.max === null ? null : quoteFor([staffAt('max')(t)], t.hours).total;
      });
      if (!mixedHours) {
        quote = quoteFor(priced.map(staffAt('count')));
        if (quote && !open) highTotal = quoteFor(priced.map(staffAt('max'))).total;
      } else if (lineQuotes.length === priced.length) {
        // The lines added up, with the notes any one of them needs.
        var sum = function (f) { return Math.round(priced.reduce(function (n, t) { return n + t[f]; }, 0) * 100) / 100; };
        quote = {
          total: sum('amount'), rate: lineQuotes[0].rate,
          afterMidnightMinutes: Math.max.apply(null, lineQuotes.map(function (q) { return q.afterMidnightMinutes; })),
          newYearsEveMinutes: Math.max.apply(null, lineQuotes.map(function (q) { return q.newYearsEveMinutes; })),
          minimumApplied: lineQuotes.some(function (q) { return q.billedMinutes > q.workedMinutes && q.billedMinutes === cfg.rates.minimumHours * 60; })
        };
        if (!open) highTotal = sum('amountMax');
      }
    }

    // Early booking: so much off some roles when the date is far enough ahead. Its own line.
    var discount = null;
    var early = cfg.terms && cfg.terms.earlyBooking;
    if (quote && early && early.events.indexOf(state.event) !== -1 && isDate(state.date) && state.date >= addMonths(today, early.monthsAhead)) {
      var off = priced.filter(function (t) { return early.roles.indexOf(t.key) !== -1 && t.amount; });
      if (off.length) {
        // Whole pounds, so the total stays in whole pounds too.
        var cut = function (f) { return Math.round(off.reduce(function (n, t) { return n + (t[f] || 0); }, 0) * early.pct / 100); };
        var low = cut('amount');
        var high = highTotal === null ? null : cut('amountMax');
        quote.total = Math.round((quote.total - low) * 100) / 100;
        if (high !== null) highTotal = Math.round((highTotal - high) * 100) / 100;
        discount = {
          amount: low, amountMax: high,
          text: 'Early booking: ' + early.pct + '% off ' + off.map(function (t) { return t.label.toLowerCase(); }).join(' and ') + ', −' + moneyRange(low, high) + '.'
        };
      }
    }

    // Everything else on the sheet, each with a type and a source.
    var rules = p.rules;
    var setup = (rules.approved && rules.setupMinutesBeforeStart != null)
      ? { type: 'provided', source: 'we_suggest', text: 'Team arrives ' + rules.setupMinutesBeforeStart + ' minutes before the call time' + (rules.breakdownMinutesAfterEnd != null ? ' and stays ' + rules.breakdownMinutesAfterEnd + ' minutes after to clear down.' : '.') }
      : { type: 'to_confirm', source: 'vergo_to_confirm', text: 'VERGO to confirm. We\'ll recommend this once we\'ve seen your brief.' };
    var extras = (rules.extras || []).map(function (x) {
      return { key: x.key, label: x.label, type: 'on_request', source: (state.extras || []).indexOf(x.key) !== -1 ? 'you_asked' : 'vergo_to_confirm', chosen: (state.extras || []).indexOf(x.key) !== -1, note: 'Priced on request' };
    });
    var assessment = team.filter(function (t) { return t.type === 'assessment'; }).map(function (t) { return t.label; })
      .concat(pending.filter(function (t) { return t.type === 'assessment'; }).map(function (t) { return t.label; }));
    if (state.need === 'custom') assessment.push('Your request, in your words');

    var toConfirm = [];
    if (!state.event) toConfirm.push('The occasion');
    if (!state.guests || (state.guests.band && !state.guests.exact)) toConfirm.push(state.guests ? 'Exact guest numbers' : 'Guest numbers');
    if (!state.date || state.date === 'tbc') toConfirm.push('The date');
    if (!state.city) toConfirm.push('Where it is');
    if (state.city === 'elsewhere') toConfirm.push('Location: we\'ll check we can cover it');
    if (!times && !custom) toConfirm.push('Call and finish times');
    if (teamToConfirm) toConfirm.push('Team size');
    toConfirm.push('Venue and dress code');

    // The figure, honestly labelled.
    var estimate = null;
    var anyStandard = team.some(function (t) { return t.pricing === 'standard'; }) || pending.some(function (t) { return t.type === 'provided'; });
    if (custom) {
      estimate = { state: 'custom' };
    } else if (quote && quote.total > 0) {
      var unpricedTeam = team.filter(function (t) { return t.pricing !== 'standard' && t.count > 0; });
      // Complete: every line has a price. Setup timing (to confirm) is a recommendation, not a charge, so it doesn't hold the total back.
      var complete = !unpricedTeam.length && !pending.length && !extras.some(function (x) { return x.chosen; });
      var notes = [];
      if (shift.assumed) notes.push('Worked for ' + shift.start + ' to ' + shift.end + ' until you set your own times above.');
      if (team.some(function (t) { return t.source === 'we_suggest'; })) notes.push('Team suggested from your guest numbers. Change anything that isn\'t right.');
      if (style && !style.chosen) notes.push('Waiting staff sized for ' + find(o.styles, style.value).phrase + '. Change it above if the food is served another way.');
      if (style && style.value === 'unsure') notes.push('Waiting staff sized for a seated meal. A buffet usually needs fewer.');
      if (style && style.value === 'canapes' && pending.length) notes.push('We\'ll confirm how many waiting staff drinks and canapés need.');
      if (levelByRole) notes.push('Cocktail specialists put the whole booking at our Premium rate.');
      else if (level === 'premium' && !state.level) notes.push(event.label + 's are priced at our Premium rate. You can switch to Standard.');
      var ownRate = priced.filter(function (t) { return t.rate && t.rate !== quote.rate && !(t.premiumRole && level === 'premium'); }).map(function (t) { return t.label.toLowerCase(); });
      if (ownRate.length) notes.push('Includes ' + ownRate.join(' and ') + ' at their own rate.');
      if (quote.afterMidnightMinutes > 0) notes.push('Includes the after-midnight rate from 00:00.');
      if (quote.newYearsEveMinutes > 0) notes.push('Includes the New Year\'s Eve rate from ' + (cfg.rates.newYearsEveFromHour > 12 ? (cfg.rates.newYearsEveFromHour - 12) + 'pm' : cfg.rates.newYearsEveFromHour + 'am') + '.');
      if (mixedHours ? quote.minimumApplied : quote.billedMinutes > quote.workedMinutes && quote.billedMinutes === cfg.rates.minimumHours * 60) notes.push(cfg.rates.minimumHours + '-hour minimum applied.');
      var covers = priced.map(function (t) { return countText(t) + ' ' + (t.count === 1 && t.max === 1 ? t.one : t.label.toLowerCase()); }).join(', ');
      var excludes = unpricedTeam.map(function (t) { return t.label.toLowerCase(); })
        .concat(pending.map(function (t) { return t.label.toLowerCase(); }));
      estimate = {
        state: 'priced',
        amount: quote.total,
        amountMax: highTotal,
        ranged: ranged,
        assumedTimes: shift.assumed,
        text: moneyRange(quote.total, highTotal),
        label: ranged ? 'Estimated price range' : complete ? 'Estimated total' : 'Estimated subtotal',
        covers: 'Covers ' + covers + ', ' + (level === 'premium' ? 'Premium' : 'Standard') + ' rate, ' + (mixedHours ? 'each role for its own hours.' : formatHours(quote.billedMinutes) + ' each.'),
        excludes: excludes.length ? 'Not included: ' + excludes.join(', ') + '.' : '',
        notes: notes,
        discount: discount,
        deposit: depositLines(cfg, calc, complete && !ranged ? quote.total : null),
        level: level
      };
    } else if (anyStandard && !times) {
      estimate = { state: 'needs_times' };
    } else if (anyStandard) {
      estimate = { state: 'needs_counts' };
    } else if (teamNeeds === 'guests' && hasAnything(state)) {
      estimate = { state: 'needs_guests' };
    }

    return {
      kind: custom ? 'custom' : 'standard',
      empty: !hasAnything(state),
      summary: summary,
      headline: headline(state, cfg, today),
      team: team,
      pending: pending,
      teamToConfirm: teamToConfirm,
      teamNeeds: teamNeeds,
      times: { start: state.start, end: state.end, endsNextDay: endsNextDay, set: times },
      setup: setup,
      extras: extras,
      assessment: assessment,
      notProvided: (rules.notIncluded || []).slice(),
      toConfirm: toConfirm,
      estimate: estimate,
      level: level,
      style: style,
      premiumEnabled: Boolean(cfg.rates.premiumEnabled)
    };
  }

  /**
   * The deposit on an estimate (owner, 22 Dec 2026: 25% of the total, counting
   * towards it). Worked only on a complete, single total; with a range or
   * anything still to price, it waits for the confirmed total. Nothing is paid
   * through the planner.
   */
  function depositLines(cfg, calc, total) {
    var pct = cfg.rates && cfg.rates.depositPct;
    if (!pct) return null;
    if (total === null || !(total > 0) || !calc.depositFor) {
      return { pct: pct, deferred: true, text: pct + '% deposit, worked out on the confirmed total. It comes off the total.' };
    }
    var d = calc.depositFor(total, pct);
    var note = (cfg.terms && cfg.terms.depositNote) || 'Your deposit comes off the total.';
    return { pct: pct, deferred: false, total: total, deposit: d.deposit, balance: d.balance, note: note };
  }

  function formatHours(minutes) {
    var h = minutes / 60;
    return (Number.isInteger(h) ? String(h) : h.toFixed(1)) + ' hours';
  }

  /** "CHRISTMAS PARTY · SAT 19 DEC · LONDON · 80 GUESTS", the strip under the title. */
  function headline(state, cfg, today) {
    var o = cfg.planner.options;
    var parts = [];
    if (state.event === 'custom') parts.push('Custom brief');
    else if (find(o.events, state.event)) parts.push(find(o.events, state.event).label);
    if (isDate(state.date)) parts.push(dateLabel(state.date, today));
    var city = find(o.cities, state.city);
    if (city && city.key !== 'elsewhere') parts.push(city.label);
    if (state.guests && state.guests.exact) parts.push(state.guests.exact + ' guests');
    else if (state.guests && state.guests.band !== 'unsure' && find(o.guests, state.guests.band)) parts.push(find(o.guests, state.guests.band).label + ' guests');
    return parts.join(' · ');
  }

  /* ---------------------------------------------------------- share link */

  function b64urlEncode(text) {
    var b64 = typeof btoa === 'function'
      ? btoa(unescape(encodeURIComponent(text)))
      : Buffer.from(text, 'utf8').toString('base64');
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function b64urlDecode(text) {
    var b64 = String(text).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    return typeof atob === 'function'
      ? decodeURIComponent(escape(atob(b64)))
      : Buffer.from(b64, 'base64').toString('utf8');
  }

  /**
   * The share fragment: structured choices only. No free text (a custom
   * event or need travels as the word "custom"), no contact details, venue,
   * dress code or prices. "v1." + base64url(JSON).
   */
  function encodeState(state) {
    var s = {};
    if (state.event) s.e = state.event === 'custom' ? 'custom' : state.event;
    if (state.guests && state.guests.exact) s.g = state.guests.exact;
    else if (state.guests && state.guests.band) s.g = state.guests.band;
    if (state.date) s.d = state.date;
    if (state.city) s.c = state.city;
    if (state.need) s.n = state.need === 'custom' ? 'custom' : state.need;
    var roles = (state.roles || []).filter(function (r) { return r.count > 0; });
    if (roles.length) s.r = roles.map(function (r) { return [r.key, r.count, r.source === 'we_suggest' ? 1 : r.auto ? 2 : 0]; });
    if ((state.dismissed || []).length) s.x = state.dismissed.slice();
    if (state.start) s.s = state.start;
    if (state.end) s.f = state.end;
    if (state.level) s.l = state.level === 'premium' ? 'p' : 's';
    if (state.style) s.m = { seated: 's', buffet: 'b', canapes: 'c', unsure: 'u' }[state.style];
    var hours = Object.keys(state.hours || {}).filter(function (k) { return ownHours(state, k); });
    if (hours.length) s.h = hours.map(function (k) { return [k, state.hours[k].start, state.hours[k].end]; });
    if ((state.extras || []).length) s.o = state.extras.slice();
    return FORMAT + '.' + b64urlEncode(JSON.stringify(s));
  }

  /**
   * A state from a share fragment, every value checked against today's
   * options. Anything unknown is dropped; an unreadable link gives null.
   */
  function decodeState(fragment, cfg) {
    var raw = String(fragment || '').replace(/^#/, '');
    if (raw.indexOf(FORMAT + '.') !== 0) return null;
    var s;
    try { s = JSON.parse(b64urlDecode(raw.slice(FORMAT.length + 1))); } catch (e) { return null; }
    if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
    var p = cfg.planner;
    var o = p.options;
    var state = emptyState();
    if (s.e === 'custom' || find(o.events, s.e)) state.event = s.e;
    if (typeof s.g === 'number' && Number.isInteger(s.g) && s.g >= 1 && s.g <= o.limits.exactGuestsMax) state.guests = { exact: s.g };
    else if (find(o.guests, s.g)) state.guests = { band: s.g };
    if (s.d === 'tbc' || isDate(s.d)) state.date = s.d;
    if (find(o.cities, s.c)) state.city = s.c;
    if (s.n === 'custom' || find(o.needs, s.n)) state.need = s.n;
    if (Array.isArray(s.r)) {
      s.r.forEach(function (r) {
        if (!Array.isArray(r) || !find(p.roles, r[0])) return;
        var n = Number(r[1]);
        if (!Number.isInteger(n) || n < 1 || n > o.limits.roleCountMax) return;
        if (state.roles.some(function (x) { return x.key === r[0]; })) return;
        var role = { key: r[0], count: n, source: r[2] === 1 ? 'we_suggest' : 'you_asked' };
        if (r[2] === 2) role.auto = true;
        state.roles.push(role);
      });
    }
    if (Array.isArray(s.x)) state.dismissed = s.x.filter(function (k) { return find(p.roles, k); });
    if (clockMinutes(s.s) !== null) state.start = s.s;
    if (clockMinutes(s.f) !== null) state.end = s.f;
    if (s.l === 'p' && cfg.rates.premiumEnabled) state.level = 'premium';
    if (s.l === 's') state.level = 'standard';
    var styleKey = { s: 'seated', b: 'buffet', c: 'canapes', u: 'unsure' }[s.m];
    if (styleKey && find(p.options.styles, styleKey)) state.style = styleKey;
    if (Array.isArray(s.h)) {
      s.h.forEach(function (h) {
        if (Array.isArray(h) && find(p.roles, h[0]) && clockMinutes(h[1]) !== null && clockMinutes(h[2]) !== null && h[1] !== h[2]) state.hours[h[0]] = { start: h[1], end: h[2] };
      });
    }
    if (Array.isArray(s.o)) state.extras = s.o.filter(function (k) { return find(p.rules.extras, k); });
    return state;
  }

  /* -------------------------------------------------------- the enquiry */

  var SOURCE_MARK = { you_asked: 'you asked', we_suggest: 'we suggest', vergo_to_confirm: 'VERGO to confirm' };

  /**
   * The POST body for /api/v1/quotes: an ENQUIRY (a plan is not a booking),
   * context "Call sheet", the structured fields where they fit, and the whole
   * sheet as a readable message with the share link.
   */
  function buildEnquiry(state, sheet, contact, cfg, link) {
    var o = cfg.planner.options;
    var c = contact || {};
    var payload = {
      intent: 'ENQUIRY',
      context: sheet.kind === 'custom' ? 'Call sheet · custom' : 'Call sheet',
      honeypot: c.honeypot || ''
    };
    var name = clean(c.name, 100);
    var email = clean(c.email, 255);
    var phone = clean(c.phone, 20);
    if (name.length >= 2) payload.name = name;
    if (email) payload.email = email;
    if (phone) payload.phone = phone;

    var event = find(o.events, state.event);
    if (state.event === 'custom' && clean(state.eventText, 100).length >= 2) payload.eventType = clean(state.eventText, 100);
    else if (event) payload.eventType = event.label;
    if (isDate(state.date)) payload.eventDate = state.date;
    if (state.city === 'london') payload.city = 'London';
    if (state.city === 'birmingham') payload.city = 'Birmingham';
    if (state.guests && state.guests.exact) payload.guestCount = state.guests.exact;
    if (sheet.times.set) {
      payload.shiftStart = state.start;
      payload.shiftEnd = state.end;
      if (sheet.times.endsNextDay) payload.shiftEndsNextDay = true;
    }
    payload.serviceLevel = sheet.level === 'premium' ? 'PREMIUM' : 'STANDARD';
    if (sheet.style) payload.serviceStyle = find(o.styles, sheet.style.value).label + (sheet.style.chosen ? '' : ' (assumed)');
    // A range is not a headcount: it goes in the message, never in the number fields.
    var ranged = sheet.team.some(function (t) { return t.max !== t.count; });
    var counted = ranged ? [] : sheet.team.filter(function (t) { return t.count > 0; });
    var headcount = counted.reduce(function (n, t) { return n + t.count; }, 0);
    if (headcount >= 1) payload.staffNeeded = Math.min(500, headcount);
    if (counted.length) payload.staffByRole = counted.slice(0, 20).map(function (t) { return { role: t.label, count: Math.min(500, t.count) }; });
    if (sheet.estimate && sheet.estimate.state === 'priced' && !sheet.estimate.ranged && !sheet.estimate.assumedTimes) payload.estimatedTotal = sheet.estimate.amount;
    var venue = clean(c.venue, 200);
    var dress = clean(c.dressCode, 200);
    if (venue) payload.venue = venue;
    if (dress) payload.dressCode = dress;
    payload.message = summaryText(state, sheet, cfg, link, c.message);
    return payload;
  }

  /** The sheet as plain text, for the enquiry and (shortened) WhatsApp. */
  function summaryText(state, sheet, cfg, link, note) {
    var o = cfg.planner.options;
    var lines = [];
    lines.push(sheet.kind === 'custom' ? 'CALL SHEET (custom brief)' : 'CALL SHEET');
    sheet.summary.forEach(function (s) {
      var value = s.value;
      if (s.key === 'guests' && state.guests && state.guests.band) value += ' (estimate)';
      lines.push(s.label + ': ' + value);
    });
    if (state.city === 'elsewhere' && clean(state.followUps && state.followUps.where, 120)) lines.push('Location: ' + clean(state.followUps.where, 120));
    if (sheet.times.set) lines.push('Call ' + state.start + ', finish ' + state.end + (sheet.times.endsNextDay ? ' (next day)' : ''));
    // Service level, venue and dress code are added by the quotes route from their own fields.
    if (sheet.team.length || sheet.pending.length) {
      lines.push('', 'TEAM');
      sheet.team.forEach(function (t) {
        var price = t.pricing === 'standard' ? (t.amount != null ? moneyRange(t.amount, t.amountMax) : 'add times for a price') : t.pricing === 'by_vergo' ? 'priced by VERGO' : 'needs assessment';
        lines.push('- ' + countText(t) + ' x ' + t.label + (t.hours ? ' (' + t.hours.start + ' to ' + t.hours.end + ')' : '') + ' [' + SOURCE_MARK[t.source] + '] ' + price);
      });
      sheet.pending.forEach(function (t) { lines.push('- ' + t.label + ': how many [VERGO to confirm]'); });
    } else if (sheet.teamToConfirm) {
      lines.push('', 'TEAM: VERGO to confirm');
    }
    lines.push('Setup and breakdown: ' + (sheet.setup.type === 'to_confirm' ? 'VERGO to confirm' : sheet.setup.text));
    var chosen = sheet.extras.filter(function (x) { return x.chosen; });
    if (chosen.length) lines.push('On request: ' + chosen.map(function (x) { return x.label; }).join(', '));
    if (sheet.assessment.length) lines.push('Needs assessment: ' + sheet.assessment.join(', '));
    if (sheet.estimate && sheet.estimate.state === 'priced') {
      lines.push(sheet.estimate.label + ': ' + sheet.estimate.text + ' (' + sheet.estimate.covers + (sheet.estimate.excludes ? ' ' + sheet.estimate.excludes : '') + (sheet.estimate.assumedTimes ? ' No times given: ' + sheet.estimate.notes[0] : '') + ')');
      if (sheet.estimate.discount) lines.push(sheet.estimate.discount.text);
      var dep = sheet.estimate.deposit;
      if (dep && !dep.deferred) lines.push(dep.pct + '% deposit: ' + money(dep.deposit) + ', balance after deposit ' + money(dep.balance) + '.');
    }
    if (sheet.toConfirm.length) lines.push('Still to confirm: ' + sheet.toConfirm.join(', '));

    var f = state.followUps || {};
    var budget = find(BUDGETS, f.budget);
    var extra = [];
    if (clean(state.idea)) extra.push('Their idea: ' + clean(state.idea, 600));
    if (clean(f.when, 120)) extra.push('When roughly: ' + clean(f.when, 120));
    if (clean(f.people, 120)) extra.push('How many people: ' + clean(f.people, 120));
    if (budget) extra.push('Budget: ' + budget.label);
    if (clean(note, 800)) extra.push('Message: ' + clean(note, 800));
    if (extra.length) lines.push('', extra.join('\n'));
    if (link) lines.push('', 'Plan link: ' + link);

    var text = lines.join('\n');
    if (text.length > MESSAGE_LIMIT) {
      // Keep the link whole: trim the middle, never the end.
      var tail = link ? '\n\nPlan link: ' + link : '';
      text = text.slice(0, MESSAGE_LIMIT - tail.length - 2).trimEnd() + '…' + tail;
    }
    return text;
  }

  /** A short WhatsApp opener: the headline, the team and the link. No contact details. */
  function whatsappText(state, sheet, link) {
    var parts = ['Hi VERGO, here\'s my plan'];
    if (sheet.headline) parts[0] += ': ' + sheet.headline;
    var team = sheet.team.filter(function (t) { return t.count > 0; }).map(function (t) { return countText(t) + ' ' + t.label.toLowerCase(); });
    if (team.length) parts.push('Team: ' + team.join(', '));
    if (sheet.times.set) parts.push('Call ' + state.start + ' to ' + state.end);
    if (link) parts.push(link);
    return parts.join('\n');
  }

  return {
    FORMAT: FORMAT,
    BUDGETS: BUDGETS,
    emptyState: emptyState,
    isCustom: isCustom,
    hasAnything: hasAnything,
    blankToOpen: blankToOpen,
    chooseNeed: chooseNeed,
    teamFor: teamFor,
    styleFor: styleFor,
    countText: countText,
    moneyRange: moneyRange,
    buildSheet: buildSheet,
    encodeState: encodeState,
    decodeState: decodeState,
    buildEnquiry: buildEnquiry,
    summaryText: summaryText,
    whatsappText: whatsappText,
    dateLabel: dateLabel,
    londonToday: londonToday,
    exampleDate: exampleDate,
    money: money
  };
});
