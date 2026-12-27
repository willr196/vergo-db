/**
 * Prices one shift for the quote form. The browser copy of quoteShift() in
 * apps/api/src/config/pricing.ts; src/__tests__/pricing.test.ts runs both over
 * the same cases, so a change to one that is not made to the other fails CI.
 *
 * Per person: billed for at least the minimum, otherwise rounded up to the
 * next overrun block. Hours worked after midnight carry the uplift, or on New
 * Year's Eve the hours from newYearsEveFromHour carry the surcharge instead; the minimum's
 * padding carries neither. Senior roles are left out of the figure.
 *
 * No rate lives here. The rate card is passed in from window.VERGO_CONFIG.rates,
 * which the server builds from pricing.ts.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VergoQuoteCalc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DAY = 24 * 60;

  function round2(value) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  function isNewYearsEve(date) {
    return /^\d{4}-12-31$/.test(String(date || '').trim());
  }

  function clockMinutes(value) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
    if (!m) return null;
    var minutes = Number(m[1]) * 60 + Number(m[2]);
    return minutes >= 0 && minutes < DAY ? minutes : null;
  }

  /**
   * The booking's one service level (pricing.ts bookingLevel): Premium when
   * chosen, or, while rates.mixedTeamPricing is off, when the team has a
   * Premium-only role (premiumRole: cocktail specialists).
   */
  function bookingLevel(level, staff, rates) {
    if (!rates.premiumEnabled) return 'standard';
    if (level === 'premium') return 'premium';
    if (!rates.mixedTeamPricing && (staff || []).some(function (s) { return s.premiumRole && !s.senior && s.count > 0; })) return 'premium';
    return 'standard';
  }

  /**
   * input: { start, end, finishesNextDay, date, level, staff: [{ role, count, senior, rate, premiumRole }] }
   * (a role's own `rate` is used in place of the level's)
   * rates: { standardRate, premiumEnabled, premiumRate, minimumHours,
   *          overrunBlockMinutes, afterMidnightMultiplier,
   *          newYearsEveMultiplier, newYearsEveFromHour }
   */
  function quoteShift(input, rates) {
    var start = clockMinutes(input.start);
    var endClock = clockMinutes(input.end);
    if (start === null || endClock === null) return null;
    var end = endClock + (input.finishesNextDay ? DAY : 0);
    var workedMinutes = end - start;
    if (workedMinutes <= 0) return null;

    var block = rates.overrunBlockMinutes;
    var roundUp = function (minutes) { return Math.ceil(minutes / block) * block; };
    var billedMinutes = Math.max(rates.minimumHours * 60, roundUp(workedMinutes));
    var nyeFrom = isNewYearsEve(input.date) ? Math.max(start, rates.newYearsEveFromHour * 60) : null;
    var newYearsEveMinutes = nyeFrom === null ? 0 : Math.min(billedMinutes, roundUp(Math.max(0, end - nyeFrom)));
    // A shift that starts after midnight is night work until afterMidnightUntilHour.
    var until = (rates.afterMidnightUntilHour || 0) * 60;
    var earlyNightMinutes = start < until ? Math.max(0, Math.min(end, until) - start) : 0;
    var afterMidnightMinutes = newYearsEveMinutes ? 0 : Math.min(billedMinutes, roundUp(Math.max(0, end - DAY) + earlyNightMinutes));

    var level = bookingLevel(input.level, input.staff, rates);
    var rate = level === 'premium' ? rates.premiumRate : rates.standardRate;
    var pricedPeople = 0;
    var seniorPeople = 0;
    var teamHour = 0; // the whole team for an hour, each at their role's own rate or the level's
    (input.staff || []).forEach(function (s) {
      var n = Math.max(0, s.count || 0);
      if (s.senior) { seniorPeople += n; return; }
      pricedPeople += n;
      teamHour += n * (s.rate || rate);
    });

    var base = round2((billedMinutes / 60) * teamHour);
    var uplift = round2(teamHour * (
      (afterMidnightMinutes / 60) * (rates.afterMidnightMultiplier - 1) +
      (newYearsEveMinutes / 60) * (rates.newYearsEveMultiplier - 1)));
    return {
      level: level,
      rate: rate,
      workedMinutes: workedMinutes,
      billedMinutes: billedMinutes,
      afterMidnightMinutes: afterMidnightMinutes,
      newYearsEveMinutes: newYearsEveMinutes,
      pricedPeople: pricedPeople,
      seniorPeople: seniorPeople,
      base: base,
      uplift: uplift,
      total: round2(base + uplift)
    };
  }

  /** 'YYYY-MM-DD' that many months on, as a string to compare (day not clamped: it only orders). */
  function addMonths(day, months) {
    var y = Number(String(day).slice(0, 4)), m = Number(String(day).slice(5, 7)) - 1 + months;
    var mm = m % 12;
    return (y + Math.floor(m / 12)) + '-' + (mm < 9 ? '0' : '') + (mm + 1) + String(day).slice(7, 10);
  }

  /**
   * A whole team's price: the one sum behind the planner's Call Sheet and /book, so the
   * same booking can't come to two totals.
   *
   * input: { event, date, today, level, start, end, lines: [{ label, key, count, max, rate, premiumRole, senior, hours: { start, end } }] }
   *   event: the planner's key ('wedding'). max: a range's upper count, null for open-ended,
   *   left out for an exact count. senior: quoted per booking, so never in the figure.
   *   hours: the line's own times, when they aren't the team's.
   * early: pricing.ts EARLY_BOOKING. Its discount is worked in whole pounds, off the total, as its own line.
   *
   * Returns { level, ranged, mixedHours, lines: [{ amount, amountMax, rate }], quote, highTotal, discount };
   * quote (null until there are times and someone to price) is quoteShift's, its total after the discount.
   */
  function priceTeam(input, rates, early) {
    var lines = input.lines || [];
    var top = function (l) { return l.max === undefined ? l.count : l.max; };
    var level = bookingLevel(input.level, lines, rates);
    var open = lines.some(function (l) { return top(l) === null; });
    var out = {
      level: level, ranged: open || lines.some(function (l) { return top(l) > l.count; }),
      mixedHours: lines.some(function (l) { return l.hours; }),
      lines: lines.map(function () { return { amount: null, amountMax: null, rate: null }; }),
      quote: null, highTotal: null, discount: null
    };
    if (!lines.length || !input.start || !input.end) return out;
    var quoteFor = function (staff, own) {
      var sh = own || input;
      return quoteShift({ start: sh.start, end: sh.end, finishesNextDay: clockMinutes(sh.end) <= clockMinutes(sh.start), date: input.date, level: level, staff: staff }, rates);
    };
    var staffAt = function (n) { return function (l) { return { count: n(l), rate: l.rate, premiumRole: l.premiumRole, senior: l.senior }; }; };
    var low = staffAt(function (l) { return l.count; });
    var high = staffAt(top);
    var quotes = lines.map(function (l, i) {
      var q = quoteFor([low(l)], l.hours);
      if (!q || l.senior) return q;
      out.lines[i] = { amount: q.total, amountMax: top(l) === null ? null : quoteFor([high(l)], l.hours).total, rate: l.rate || q.rate };
      return q;
    });
    if (!quotes.every(Boolean)) return out;
    if (!out.mixedHours) {
      out.quote = quoteFor(lines.map(low));
      if (!open) out.highTotal = quoteFor(lines.map(high)).total;
    } else {
      // The lines added up, with the notes any one of them needs.
      var sum = function (field) { return round2(out.lines.reduce(function (n, l) { return n + (l[field] || 0); }, 0)); };
      var most = function (field) { return Math.max.apply(null, quotes.map(function (q) { return q[field]; })); };
      out.quote = {
        total: sum('amount'), rate: quotes[0].rate, afterMidnightMinutes: most('afterMidnightMinutes'), newYearsEveMinutes: most('newYearsEveMinutes'),
        minimumApplied: quotes.some(function (q) { return q.billedMinutes > q.workedMinutes && q.billedMinutes === rates.minimumHours * 60; })
      };
      if (!open) out.highTotal = sum('amountMax');
    }

    // Early booking: so much off some roles when the date is far enough ahead.
    if (early && early.events.indexOf(input.event) !== -1 && /^\d{4}-\d{2}-\d{2}$/.test(String(input.date || '')) && input.today && input.date >= addMonths(input.today, early.monthsAhead)) {
      var off = lines.map(function (l, i) { return { label: l.label, key: l.key, amount: out.lines[i].amount, amountMax: out.lines[i].amountMax }; })
        .filter(function (l) { return early.roles.indexOf(l.key) !== -1 && l.amount; });
      if (off.length) {
        // Whole pounds, so the total stays in whole pounds too.
        var cut = function (field) { return Math.round(off.reduce(function (n, l) { return n + (l[field] || 0); }, 0) * early.pct / 100); };
        out.discount = { pct: early.pct, roles: off.map(function (l) { return l.label; }), amount: cut('amount'), amountMax: out.highTotal === null ? null : cut('amountMax') };
        out.quote.total = round2(out.quote.total - out.discount.amount);
        if (out.highTotal !== null) out.highTotal = round2(out.highTotal - out.discount.amountMax);
      }
    }
    return out;
  }

  /**
   * A total's deposit and balance (pricing.ts depositFor): the deposit worked
   * once on the final total, in pence, rounded half up; the balance what's
   * left, so the two add back to the total. £330.75 gives £82.69 and £248.06.
   */
  function depositFor(total, pct) {
    var totalPence = Math.round(total * 100);
    var depositPence = Math.floor((totalPence * pct + 50) / 100);
    return { deposit: depositPence / 100, balance: (totalPence - depositPence) / 100 };
  }

  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /**
   * When an event on eventDate is paid for, if it were confirmed today (pricing.ts
   * paymentSchedule): { full, due, dueLabel }. full: it's daysBefore away or less,
   * so the whole amount confirms it. dueLabel: "Sat 17 Jul 2027". Null without a date.
   */
  function paymentSchedule(eventDate, today, daysBefore) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(eventDate || '')) || !today || !daysBefore) return null;
    var d = new Date(eventDate + 'T12:00:00Z');
    if (isNaN(d.getTime())) return null;
    d.setUTCDate(d.getUTCDate() - daysBefore);
    var due = d.toISOString().slice(0, 10);
    return { full: due <= today, due: due, dueLabel: DAYS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear() };
  }

  return { quoteShift: quoteShift, priceTeam: priceTeam, depositFor: depositFor, paymentSchedule: paymentSchedule, bookingLevel: bookingLevel };
});
