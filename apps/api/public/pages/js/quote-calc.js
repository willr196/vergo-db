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

  return { quoteShift: quoteShift, depositFor: depositFor, bookingLevel: bookingLevel };
});
