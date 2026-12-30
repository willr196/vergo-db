/**
 * Sole source of truth for VERGO's rates, booking terms and guarantees.
 * No rate, VAT figure, promise or term should be hardcoded outside this module:
 * the public pages get them through src/site/content.ts, which fills the
 * {{TOKENS}} and shared blocks in every page as it is served, and the browser
 * gets them through the generated /vergo-site-config.js.
 */

/**
 * Payment and cancellation for one-off events (owner, 27 Dec 2026). The one
 * place these numbers live: the wording on every page, the Terms, the Call
 * Sheet, /book, Ops quotes and the Ops Terms of Business are built from here.
 * After a change, publish a new terms version (site/termsVersion.ts).
 *
 * Regular weekly staffing stays on the terms agreed with that client.
 */
export const BOOKING_TERMS = {
  /**
   * The day these terms went live, YYYY-MM-DD: "Last updated" on /terms, and the
   * first day an Ops booking is made under them. SET THIS TO THE DEPLOY DAY.
   */
  from: '2026-12-27',
  /** This share of the agreed total confirms the booking, and counts towards it. */
  depositPct: 25,
  /** The rest is due this many days before. An event this close or closer is paid in full to confirm. */
  balanceDaysBefore: 7,
  /** After a reminder about an unpaid balance, how long before we can cancel. */
  overdueGraceHours: 24,
  /** Less notice than `noticeHours` before the booked start costs `pct` of the total. Longest first; more notice than the first is free. */
  cancellation: [
    { noticeHours: 14 * 24, pct: 25 },
    { noticeHours: 7 * 24, pct: 50 },
    { noticeHours: 48, pct: 100 },
  ],
};

/** 336 as "14 days", 48 as "48 hours". */
export function noticeLabel(hours: number): string {
  return hours > 48 && hours % 24 === 0 ? `${hours / 24} days` : `${hours} hours`;
}

/** "25% deposit to book, the rest 7 days before. Booking within 7 days? Paid in full to confirm." */
export function paymentSummary(t = BOOKING_TERMS): string {
  return `${t.depositPct}% deposit to book, the rest ${t.balanceDaysBefore} days before. Booking within ${t.balanceDaysBefore} days? Paid in full to confirm.`;
}

/** "Free up to 14 days before. 25% inside 14 days, 50% inside 7 days, 100% inside 48 hours." */
export function cancellationSummary(t = BOOKING_TERMS): string {
  return `Free up to ${noticeLabel(t.cancellation[0].noticeHours)} before. ${t.cancellation.map((c) => `${c.pct}% inside ${noticeLabel(c.noticeHours)}`).join(', ')}.`;
}

/**
 * When a one-off event is paid for, from its date and the day it's confirmed
 * (both YYYY-MM-DD): in full to confirm it when it's balanceDaysBefore away or
 * less, otherwise the balance by `due`. quote-calc.js has the browser's copy.
 */
export function paymentSchedule(eventDate: string, confirmedOn: string, daysBefore: number = BOOKING_TERMS.balanceDaysBefore): { full: boolean; due: string } {
  const d = new Date(`${eventDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - daysBefore);
  const due = d.toISOString().slice(0, 10);
  return { full: due <= confirmedOn, due };
}

/**
 * What a client who cancels owes, in pence. `start` and `cancelledAt` are
 * London clock times ("2027-07-24T15:00"), so 7 days is the same time 7 days
 * earlier even when the clocks change. For fewer staff, pass the total for the
 * people removed. Anything already paid comes off it, and what VERGO saves by
 * placing the team elsewhere is taken off by hand.
 */
export function cancellationCharge(totalPence: number, start: string, cancelledAt: string): { pct: number; chargePence: number } {
  const at = (local: string) => {
    const ms = Date.parse(`${local}:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) || Number.isNaN(ms)) throw new Error(`Not a date and time: ${local}`);
    return ms;
  };
  const notice = (at(start) - at(cancelledAt)) / 3_600_000;
  const pct = BOOKING_TERMS.cancellation.reduce((worst, c) => (notice < c.noticeHours ? Math.max(worst, c.pct) : worst), 0);
  return { pct, chargePence: Math.floor((totalPence * pct + 50) / 100) };
}

export const PRICING = {
  /** Waiting staff, bar staff, runners, hosts and front of house. */
  standardRate: 21.00,
  /**
   * The Premium pool: staff with 2+ years' event experience. Chosen for the
   * whole booking on the quote form. Set premiumEnabled to false to drop the
   * Premium line, card and calculator choice from every page at once.
   */
  premiumEnabled: true,
  premiumRate: 26.00,
  /**
   * One service level for the whole booking (website brief, 23 Dec 2026). While
   * this is false, a Premium-only role (cocktail specialists) puts the whole
   * booking at Premium: three waiting staff and a cocktail specialist for six
   * hours are four at £26, £624. Set it true to preview per-role pricing: the
   * cocktail specialist at £26 and the rest at £21, £534. Off until the owner
   * decides. Roles with a rate of their own (chefs, supervisors, managers,
   * baristas, kitchen porters) keep it at either level and never drop to the Premium rate.
   */
  mixedTeamPricing: false,
  /**
   * Chefs and cooks, per hour (owner, 22 Dec 2026: a flat £28, no longer "from").
   * The name is kept so older readers of /vergo-site-config.js still find it.
   */
  chefFromRate: 28.00,
  /** Event supervisors: a lead on the floor, distinct from an event manager (owner: £28 on 22 Dec 2026, £26 from 30 Dec). */
  supervisorRate: 26.00,
  /** One person running the team on the day. The same at either service level. */
  eventManagerRate: 32.00,
  /** Baristas, whatever the service level (owner, 22 Dec 2026). */
  baristaRate: 22.00,
  /** Kitchen porters, whatever the service level (owner, 30 Dec 2026; they were on the standard rate). */
  kitchenPorterRate: 19.00,
  minimumChargeHours: 4,
  /** Time past the booked hours is billed in blocks of this many minutes. */
  overrunBlockMinutes: 30,
  /**
   * The deposit for a new booking: this share of the agreed total, counting
   * towards it (owner, 22 Dec 2026; was a fixed £50). See depositFor().
   */
  depositPct: BOOKING_TERMS.depositPct,
  /** Applies to the hours worked after midnight, not to the whole shift. */
  afterMidnightMultiplier: 1.25,
  /**
   * A shift that starts after midnight (an early start, not one running over
   * from the evening) carries the uplift on its hours before this hour too:
   * 00:30 to 04:30 is all night work, 05:00 to 09:00 has one uplifted hour.
   */
  afterMidnightUntilHour: 6,
  /**
   * New Year's Eve: hours worked from newYearsEveFromHour on 31 December to
   * the end of the shift. Replaces the after-midnight uplift on those hours
   * rather than stacking with it.
   */
  newYearsEveMultiplier: 1.50,
  newYearsEveFromHour: 22,
  /** Internal only — never render this on any public page. */
  accountRate: 19.00,
  vatRegistered: false,
  vatRate: 0.20,

  /**
   * Special Events charge rates, in £/hour per person. These are separate roles
   * rather than a premium on standardRate: a character performer is cast for the booking,
   * not rostered onto it, and is paid against a different market. Everything
   * beyond these — specialist acts, decor, a whole experience — is quoted
   * per brief and deliberately has no figure here.
   *
   * Rendered on /special-events/christmas from it.t (THEMED_RATE and so on).
   */
  specialEvents: {
    /** Christmas themed staff: the bar and floor team, dressed to the theme. New Year's Eve themed staff are quoted. */
    themedHospitality: 25.00,
    /** Carollers, per singer. */
    characterPerformer: 26.00,
    /** Santa and Mrs Claus. */
    santa: 35.00,
    makeupArtist: 35.00,
    facePainting: 55.00,
    /** Not charged: themed staff's costume is in their rate. Kept for the {{COSTUME_FEE}} token only; no page shows it. */
    costumeFee: 15.00,
    /** Hourly special-events roles carry the site-wide four-hour minimum... */
    minimumChargeHours: 4,
    /** ...except carollers and face painting, booked for a set or a session. */
    carollerMinimumHours: 2,
    facePaintingMinimumHours: 2,
  },
};

/**
 * Splits pay worked out at an all-in rate (holiday included) into its basic
 * wage and holiday parts. The two always add back to the amount given.
 */
export function splitAllInPay(allInPence: number): { wagePence: number; holidayPence: number } {
  const wagePence = Math.round(allInPence / (1 + ON_COSTS.holidayAccrualRate));
  return { wagePence, holidayPence: allInPence - wagePence };
}

/**
 * Employer on-costs used by src/lib/money.ts booking margin calculations.
 * All staff are paid through PAYE (casual workers on our payroll) — there is
 * no self-employed engagement type.
 */
export const ON_COSTS = {
  /**
   * Statutory holiday accrual. Staff pay rates entered in Admin are all in:
   * this share is already inside them, never added on top (see splitAllInPay).
   */
  holidayAccrualRate: 0.1207,
  /**
   * Employer NI rate above the secondary threshold, gated per-person via
   * User.niLiable since threshold status depends on a person's total
   * earnings across the pay period, which isn't tracked here.
   * NOT VERIFIED — confirm against HMRC rates for the current tax year
   * before relying on this for real invoicing.
   */
  employerNiRate: 0.138,
  /**
   * Employer minimum auto-enrolment pension contribution on qualifying
   * earnings, gated per-person via User.pensionEnrolled.
   * NOT VERIFIED — confirm against the current scheme rules before relying
   * on this for real invoicing.
   */
  employerPensionRate: 0.03,
} as const;

/**
 * The wording that has to read the same on every page, in the Terms, the blog
 * and the calculator. Pages pull these through {{TOKENS}}; the consistency test
 * fails any page that carries its own copy.
 */
export const SITE_TERMS = {
  premiumDefinition: "2+ years' event experience. Silver service, cocktails, weddings, high-end corporate.",
  /** Follows the chef and event manager rates wherever it shows (site/content.ts seniorRolesLine). */
  // Security came off the standard offering on 23 Dec 2026 (owner).
  seniorRolesQuoted: 'Cleaners quoted per booking.',
  /** Both worked from BOOKING_TERMS, never typed or edited anywhere else. */
  paymentTerms: paymentSummary(),
  /** Under an estimate's deposit on /book and the Call Sheet (website brief, 23 Dec 2026). Not the Terms' wording. */
  depositNote: "Your deposit comes off the total. We'll check availability and confirm the details in writing.",
  cancellation: cancellationSummary(),
  /**
   * What travel costs the client, as one line ("No travel charge in central London. ...").
   * Empty until the owner decides (brief D5, Dec 2026): set it and it shows in the rates
   * lists, the terms and the Call Sheet.
   */
  travel: 'No travel charge in London. Elsewhere, quoted before you book.',
  // No response deadline (owner's decision, November 2026): we confirm in writing, not by a clock.
  confirmationPromise: 'We check availability and confirm the team in writing before anything is booked.',
  // No replacement deadline either. What stays is the money: hours nobody worked are never charged.
  noShowPromise: "If someone can't make their shift, we tell you and arrange a suitable replacement wherever we can. You only pay for hours actually worked.",
  /** Appended to noShowPromise, e.g. " Plus 10% off the booking." Empty for none. */
  noShowExtra: '',
  /** A line under the guarantee block. Empty for none. */
  guaranteeFootnote: '',
  /** The roster claim, wherever a page talks about how many people we can send. Names no figure. */
  rosterLine: 'Staff selected for your booking and briefed before they arrive.',
  favouritesPromise: "Ask for staff you liked by name. Anyone who wasn't right won't be sent again.",
  /** Marketing pages. */
  employmentShort: 'Hospitality staff on our own payroll, paid through PAYE.',
  /** Terms §6 and the blog FAQ only. */
  employmentLine: 'Our hospitality staff are casual workers on our own payroll, paid through PAYE, with payslips, holiday pay and a pension where it applies.',
  // {{NATIONAL_LIVING_WAGE}} moves by itself each April (nationalLivingWage below).
  workerPayLine: 'From {{NATIONAL_LIVING_WAGE}}/hr plus 12.07% holiday pay. More with experience.',
};

/**
 * Bookings of this size or more: a bigger deposit, the balance before the day,
 * and longer notice to cancel (owner, 21 Dec 2026). Off until the owner's
 * solicitor has checked the wording: while approved is false none of it shows
 * anywhere. Turn it on here, then publish a new terms version (prisma/seed-terms.ts).
 */
/**
 * Early booking (owner, 22 Dec 2026): weddings booked this far ahead get this much off
 * these roles. The planner shows it as its own line once the date qualifies.
 */
export const EARLY_BOOKING = {
  events: ['wedding'],
  monthsAhead: 6,
  pct: 10,
  roles: ['waiting', 'bar'],
  line: 'Weddings booked 6 months or more ahead: 10% off waiting and bar staff.',
};

export const LARGE_BOOKINGS = {
  approved: false,
  /** The booking's estimated charge, in whole pounds. */
  fromGBP: 2000,
  depositPct: 25,
  balanceDaysBefore: 30,
  cancellation: 'free 60+ days before. 25% within 60 days, 50% within 30 days, 75% within 7 days.',
};

/**
 * The National Living Wage for workers aged 21 and over, by the day it starts
 * (GOV.UK, "Minimum wage rates for 2027"). The worker pay line on /work and the
 * Ops pay check read today's.
 */
export const NATIONAL_LIVING_WAGE: Array<{ from: string; rate: number }> = [
  { from: '2026-04-01', rate: 12.71 },
  { from: '2027-04-01', rate: 13.21 },
];

/** The National Living Wage on a day (yyyy-mm-dd, London; today if left out). */
export function nationalLivingWage(day?: string): number {
  const d = day || new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  let rate = NATIONAL_LIVING_WAGE[0].rate;
  for (const r of NATIONAL_LIVING_WAGE) if (d >= r.from) rate = r.rate;
  return rate;
}

/**
 * Night pay for staff (owner, 22 December 2026): workers earn upliftPct more
 * on their own hourly pay rate for the hours of a shift after midnight, the
 * same percentage the client pays on the charge rate. The same hours as the
 * client's after-midnight charge in Ops (ops/time.ts afterMidnightHours: a
 * shift that runs past midnight, its hours after midnight), capped at the paid
 * hours. Shifts dated before `from` keep the pay they were booked at.
 * Private: never shown on a public page.
 */
/**
 * Clients are charged by position, not by person (owner, 23 December 2026:
 * "bill per position"): one minimum per requested position, a replacement
 * fills the position of the worker who left, time nobody covered isn't
 * charged, and time worked past the booking's finish is charged in started
 * 30-minute blocks (ops/positionBilling.ts). Bookings dated before `from` keep
 * the minimum per person they were booked under.
 */
export const POSITION_BILLING = {
  from: '2026-12-24',
};

export const STAFF_NIGHT_PAY = {
  upliftPct: 25,
  from: '2026-12-22',
  /**
   * New Year's Eve (owner, 23 December 2026): staff get the client's New
   * Year's Eve percentage on their own rate, for the hours from
   * PRICING.newYearsEveFromHour on 31 December to the end of the shift. It
   * replaces the after-midnight uplift on that shift, never stacks with it.
   */
  get newYearsEveUpliftPct() { return Math.round((PRICING.newYearsEveMultiplier - 1) * 100); },
};

/**
 * A total's deposit and balance, in pounds: the deposit worked once on the
 * final total, in pence, rounded half up, and the balance what's left, so the
 * two always add back to the total. £330.75 gives £82.69 and £248.06.
 */
export function depositFor(total: number, pct: number = PRICING.depositPct): { deposit: number; balance: number } {
  const totalPence = Math.round(total * 100);
  const depositPence = Math.floor((totalPence * pct + 50) / 100);
  return { deposit: depositPence / 100, balance: (totalPence - depositPence) / 100 };
}

/** "£18.50" — rates always show pence, so £24.00 and £18.50 line up. */
export function formatRate(value: number): string {
  return `£${value.toFixed(2)}`;
}

/** "From £18.50/hr" while there is a Premium rate above it, "£18.50/hr" otherwise. */
export function headlineRateText(): string {
  const rate = `${formatRate(PRICING.standardRate)}/hr`;
  return PRICING.premiumEnabled ? `From ${rate}` : rate;
}

export type ServiceLevel = 'standard' | 'premium';

export interface ShiftQuoteInput {
  /** "HH:MM", 24-hour. */
  start: string;
  end: string;
  /** The shift finishes the day after it starts. */
  finishesNextDay?: boolean;
  /** "YYYY-MM-DD", the day the shift starts. Only used for the New Year's Eve surcharge. */
  date?: string;
  level?: ServiceLevel;
  /** People per role. Senior roles are listed but priced outside the total. */
  /** rate: the role's own hourly rate (event managers, cocktail specialists), in place of the level's. */
  /** premiumRole: only offered at Premium (cocktail specialists); see bookingLevel(). */
  staff: Array<{ role: string; count: number; senior?: boolean; rate?: number; premiumRole?: boolean }>;
}

export interface ShiftQuote {
  /** The level the booking was priced at, after bookingLevel(). */
  level: ServiceLevel;
  rate: number;
  workedMinutes: number;
  /** Per person, after the minimum and the overrun blocks. */
  billedMinutes: number;
  /** Of billedMinutes, how many fall after midnight and carry the uplift. */
  afterMidnightMinutes: number;
  /** Of billedMinutes, how many carry the New Year's Eve surcharge instead. */
  newYearsEveMinutes: number;
  pricedPeople: number;
  seniorPeople: number;
  /** people × billed hours × their rate, before the uplift. */
  base: number;
  /** The extra on the after-midnight or New Year's Eve hours. */
  uplift: number;
  total: number;
}

function isNewYearsEve(date: string | undefined): boolean {
  return /^\d{4}-12-31$/.test(String(date || '').trim());
}

function clockMinutes(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return minutes >= 0 && minutes < 24 * 60 ? minutes : null;
}

/**
 * Prices one shift the way the quote form shows it. Per person: the shift is
 * billed for at least minimumChargeHours, otherwise rounded up to the next
 * overrun block. Hours worked after midnight carry the uplift, or on New
 * Year's Eve the hours from newYearsEveFromHour carry the surcharge instead; the minimum's
 * padding carries neither. Senior roles are left out of the figure.
 *
 * public/pages/js/quote-calc.js is the browser copy of this function; the
 * pricing tests run both over the same cases so they cannot drift.
 */
/**
 * The booking's one service level: Premium when chosen, or, while
 * mixedTeamPricing is off, when the team has a Premium-only role in it.
 * quote-calc.js bookingLevel() is the browser's copy.
 */
export function bookingLevel(level: ServiceLevel | undefined, staff: ShiftQuoteInput['staff']): ServiceLevel {
  if (!PRICING.premiumEnabled) return 'standard';
  if (level === 'premium') return 'premium';
  if (!PRICING.mixedTeamPricing && staff.some((s) => s.premiumRole && !s.senior && s.count > 0)) return 'premium';
  return 'standard';
}

export function quoteShift(input: ShiftQuoteInput): ShiftQuote | null {
  const start = clockMinutes(input.start);
  const endClock = clockMinutes(input.end);
  if (start === null || endClock === null) return null;
  const end = endClock + (input.finishesNextDay ? 24 * 60 : 0);
  const workedMinutes = end - start;
  if (workedMinutes <= 0) return null;

  const block = PRICING.overrunBlockMinutes;
  const roundUp = (minutes: number) => Math.ceil(minutes / block) * block;
  const billedMinutes = Math.max(PRICING.minimumChargeHours * 60, roundUp(workedMinutes));
  const nyeFrom = isNewYearsEve(input.date) ? Math.max(start, PRICING.newYearsEveFromHour * 60) : null;
  const newYearsEveMinutes = nyeFrom === null ? 0 : Math.min(billedMinutes, roundUp(Math.max(0, end - nyeFrom)));
  const earlyNightMinutes = start < PRICING.afterMidnightUntilHour * 60 ? Math.max(0, Math.min(end, PRICING.afterMidnightUntilHour * 60) - start) : 0;
  const afterMidnightMinutes = newYearsEveMinutes ? 0 : Math.min(billedMinutes, roundUp(Math.max(0, end - 24 * 60) + earlyNightMinutes));

  const level = bookingLevel(input.level, input.staff);
  const rate = level === 'premium' ? PRICING.premiumRate : PRICING.standardRate;
  const pricedPeople = input.staff.filter((s) => !s.senior).reduce((n, s) => n + Math.max(0, s.count), 0);
  const seniorPeople = input.staff.filter((s) => s.senior).reduce((n, s) => n + Math.max(0, s.count), 0);

  // The whole team for an hour: each person at their role's own rate, or the level's.
  const teamHour = input.staff.filter((s) => !s.senior).reduce((n, s) => n + Math.max(0, s.count) * (s.rate || rate), 0);
  const base = round2((billedMinutes / 60) * teamHour);
  const uplift = round2(teamHour * (
    (afterMidnightMinutes / 60) * (PRICING.afterMidnightMultiplier - 1) +
    (newYearsEveMinutes / 60) * (PRICING.newYearsEveMultiplier - 1)));
  return {
    level,
    rate,
    workedMinutes,
    billedMinutes,
    afterMidnightMinutes,
    newYearsEveMinutes,
    pricedPeople,
    seniorPeople,
    base,
    uplift,
    total: round2(base + uplift),
  };
}

export interface VatBreakdown {
  net: number;
  vat: number;
  gross: number;
}

/** Rounds to pence to avoid floating-point drift in displayed money values. */
function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export interface ChargeInput {
  headcount: number;
  hoursPerPerson: number;
  afterMidnight?: boolean;
}

export interface ChargeResult {
  hourlyRate: number;
  billedHoursPerPerson: number;
  net: VatBreakdown;
}

/**
 * Computes the charge for a booking: applies the minimum-hours floor per person
 * and the after-midnight multiplier, then the VAT breakdown driven by vatRegistered.
 */
export function calculateCharge({ headcount, hoursPerPerson, afterMidnight = false }: ChargeInput): ChargeResult {
  const hourlyRate = PRICING.standardRate;
  const billedHoursPerPerson = Math.max(hoursPerPerson, PRICING.minimumChargeHours);
  const effectiveRate = afterMidnight ? hourlyRate * PRICING.afterMidnightMultiplier : hourlyRate;
  const netTotal = round2(effectiveRate * billedHoursPerPerson * headcount);

  return {
    hourlyRate,
    billedHoursPerPerson,
    net: getVatBreakdown(netTotal),
  };
}

/**
 * VAT is driven entirely by PRICING.vatRegistered. Flipping that flag is the
 * only change needed to switch every quote/invoice between net-only and
 * net+VAT+gross display.
 */
export function getVatBreakdown(net: number): VatBreakdown {
  const roundedNet = round2(net);
  if (!PRICING.vatRegistered) {
    return { net: roundedNet, vat: 0, gross: roundedNet };
  }
  const vat = round2(roundedNet * PRICING.vatRate);
  return { net: roundedNet, vat, gross: round2(roundedNet + vat) };
}

/** Formats a net amount as a display string, appending "+ VAT" only when registered. */
export function formatPriceLine(net: number, currency = '£'): string {
  const amount = round2(net).toFixed(2).replace(/\.00$/, '');
  return PRICING.vatRegistered ? `${currency}${amount} + VAT` : `${currency}${amount}`;
}

/** Public-safe view of the rate card — never includes accountRate. */
export function getPublicRateCard() {
  return {
    standardRate: PRICING.standardRate,
    premiumEnabled: PRICING.premiumEnabled,
    premiumRate: PRICING.premiumEnabled ? PRICING.premiumRate : null,
    minimumChargeHours: PRICING.minimumChargeHours,
    overrunBlockMinutes: PRICING.overrunBlockMinutes,
    afterMidnightMultiplier: PRICING.afterMidnightMultiplier,
    newYearsEveMultiplier: PRICING.newYearsEveMultiplier,
    newYearsEveFromHour: PRICING.newYearsEveFromHour,
    vatRegistered: PRICING.vatRegistered,
    vatRate: PRICING.vatRate,
    holidayPayPercent: round2(ON_COSTS.holidayAccrualRate * 100),
    // Spread, not the frozen object itself, so callers cannot reach back into
    // PRICING through the returned card.
    specialEvents: { ...PRICING.specialEvents },
  };
}
