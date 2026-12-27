import { PRICING, SITE_TERMS, BOOKING_TERMS, noticeLabel, LARGE_BOOKINGS, EARLY_BOOKING, nationalLivingWage, formatRate, formatPriceLine, headlineRateText, quoteShift } from '../config/pricing';
import { rateTokens } from './rates';
import { PLANNER_RULES } from '../config/planner-rules';

/**
 * Who we are and how to reach us. Rates and terms live in config/pricing.ts;
 * this holds everything else a public page repeats. Leave a value empty and
 * the sentence that would carry it is dropped, never printed as a gap.
 */
export const SITE = {
  brand: 'VERGO Staffing',
  legalName: 'Vergo Ltd',
  companyNumber: '16627585',
  jurisdiction: 'England and Wales',
  registeredOffice: '96 Sulivan Court, London, SW6 3DB',
  founderName: 'Will Robb',
  publicEmail: 'booking@vergoltd.com',
  /** Shown on /work. Empty means applicants use publicEmail: jobs@vergoltd.com has no mailbox yet (Will, 27 Dec 2026). Once it does, set it in Admin > Site content. */
  jobsEmail: '',
  phoneDisplay: '07944 505783',
  phoneE164: '+447944505783',
  whatsappUrl: 'https://wa.me/447944505783',
  instagram: 'https://www.instagram.com/vergo.ltd/',
  instagramHandle: '@vergo.ltd',
  /** The Google Business Profile review link. Empty hides every Google link. */
  googleReviewsUrl: 'https://share.google/ej5Ce91xOfUCqbyfp',
  slogan: 'Wherever you go, VERGO.',
  /**
   * The Google rating and review count, as verified on the Business Profile:
   * "4.9" and "23". Both must be set for the homepage trust line to show them;
   * empty hides it. Never typed into a page.
   */
  googleRating: '5.0',
  googleReviewCount: '3',
  /** "8+", in the founder's line on the homepage. Empty drops the figure. */
  founderYears: '8+',
  /** After a plan is sent: "We'll reply <this>." Owner's wording, 1 Dec 2026. Empty says "We'll be in touch soon". */
  replyTime: 'as soon as we can, usually within two hours',
  themeColor: '#173D33',
  canonicalRoles: [
    'Waiting staff',
    'Bar staff',
    'Kitchen porters',
    'Runners',
    'Hosts and front of house',
    'Chefs and cooks',
    'Cleaners',
  ],
  legal: {
    /** Empty removes the "registered with the ICO" sentence. */
    icoRegistrationNumber: '',
    employersLiabilityInsurer: '',
    publicLiabilityInsurer: '',
    transferExtendedHireWeeks: 8,
    transferFee: "15% of the worker's gross pay for their first year with you",
    liabilityCap: 'the total charges for the booking concerned',
  },
};

export function jobsEmail(): string {
  return SITE.jobsEmail || SITE.publicEmail;
}

/** 18 as "6pm". */
function formatHour(hour: number): string {
  const h = hour % 12 || 12;
  return `${h}${hour < 12 ? 'am' : 'pm'}`;
}

/** "Chefs £28/hr; event supervisors £28/hr; event managers £32/hr; cleaners quoted per booking." One sentence. */
export function seniorRolesLine(): string {
  const rest = SITE_TERMS.seniorRolesQuoted;
  return `Chefs ${wholePounds(PRICING.chefFromRate)}/hr; event supervisors ${wholePounds(PRICING.supervisorRate)}/hr; event managers ${wholePounds(PRICING.eventManagerRate)}/hr; ${rest.charAt(0).toLowerCase()}${rest.slice(1)}`;
}

/** "Payment: 25% deposit to book, the rest 7 days before. ...", from SITE_TERMS.paymentTerms. */
export function paymentLine(): string {
  const terms = SITE_TERMS.paymentTerms;
  return `Payment: ${terms.charAt(0).toLowerCase()}${terms.slice(1)}`;
}

/** Payment and cancellation for big bookings, or nothing while LARGE_BOOKINGS is off. */
export function largeBookingLines(): { payment: string; cancellation: string } | null {
  if (!LARGE_BOOKINGS.approved) return null;
  const from = `Bookings of £${LARGE_BOOKINGS.fromGBP.toLocaleString('en-GB')} or more`;
  return {
    payment: `${from}: ${LARGE_BOOKINGS.depositPct}% to book, and the balance ${LARGE_BOOKINGS.balanceDaysBefore} days before the event.`,
    cancellation: `${from}: ${LARGE_BOOKINGS.cancellation}`,
  };
}

/** "Cancellation: free up to 14 days before. ...", from SITE_TERMS.cancellation. */
export function cancellationLine(): string {
  const terms = SITE_TERMS.cancellation;
  return `Cancellation: ${terms.charAt(0).toLowerCase()}${terms.slice(1)}`;
}

/** Sections 3 and 4 of the Terms, and the terms version a booking records: the figures all from BOOKING_TERMS. */
export function paymentParagraphs(): { deposit: string; overdue: string; regular: string } {
  const t = BOOKING_TERMS;
  return {
    deposit: `A deposit of ${t.depositPct}% of the agreed total confirms your booking and goes towards the total. The rest is due ${t.balanceDaysBefore} days before your event. If your event is ${t.balanceDaysBefore} days away or less when we confirm it, the full amount is due to confirm the booking.`,
    overdue: `If the balance isn't paid on time, we'll remind you and give you ${t.overdueGraceHours} hours to pay. If it is still unpaid after that, we can cancel the booking, and the charges in section 4 apply.`,
    regular: 'Regular staffing is invoiced on the terms we agree with you in writing.',
  };
}

export function cancellationParagraphs(): { intro: string; tiers: string[]; paid: string; fewer: string; byUs: string } {
  const c = BOOKING_TERMS.cancellation;
  return {
    intro: 'You can cancel at any time by email or WhatsApp. What you pay depends on how much notice you give, counted back from the booked start time:',
    tiers: [
      `${noticeLabel(c[0].noticeHours)} or more: nothing, and we refund your deposit in full`,
      ...c.map((tier, i) => `Less than ${noticeLabel(tier.noticeHours)}${c[i + 1] ? ` but at least ${noticeLabel(c[i + 1].noticeHours)}` : ''}: ${tier.pct}% of the total`),
    ],
    paid: "Anything you've already paid counts towards the charge, and we refund the rest. These charges reflect the staff we have committed to your date and the work we have turned down for it. If we can place your team on another booking, we take what we save off your charge.",
    fewer: 'If you need fewer staff, the same scale applies to the people you remove.',
    byUs: "If we have to cancel, we refund everything you've paid.",
  };
}

export function overrunLine(): string {
  return `Overruns: billed in ${PRICING.overrunBlockMinutes}-minute blocks at the booked rate.`;
}

/** "four", for prose; the figure past ten. */
function hoursWord(hours: number): string {
  return ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][hours] ?? String(hours);
}

function wholePounds(value: number): string {
  return Number.isInteger(value) ? `£${value}` : formatRate(value);
}

/**
 * What one person costs on the special-events rates, worked from the rate
 * card: the minimum charge, one overrun block and an hour after midnight.
 * THEMED_MIN_CHARGE, PERFORMER_OVERRUN, MAKEUP_LATE_HOUR and so on.
 */
export function specialEventCharges(): Record<string, string> {
  const se = PRICING.specialEvents;
  const roles: Record<string, [rate: number, minimumHours: number]> = {
    THEMED: [se.themedHospitality, se.minimumChargeHours],
    PERFORMER: [se.characterPerformer, se.carollerMinimumHours],
    SANTA: [se.santa, se.minimumChargeHours],
    MAKEUP: [se.makeupArtist, se.minimumChargeHours],
    FACE_PAINTING: [se.facePainting, se.facePaintingMinimumHours],
  };
  const out: Record<string, string> = {};
  for (const [key, [rate, minimumHours]] of Object.entries(roles)) {
    out[`${key}_MIN_CHARGE`] = wholePounds(rate * minimumHours);
    out[`${key}_OVERRUN`] = wholePounds((rate * PRICING.overrunBlockMinutes) / 60);
    out[`${key}_LATE_HOUR`] = wholePounds(rate * PRICING.afterMidnightMultiplier);
  }
  return out;
}

/**
 * A whole night's price beside the hourly rate, so nobody has to do the sum.
 * Always worked from the rate card, never typed. The team is only an example:
 * it names no guest count, because the planner does that sum (docs/planner.md).
 */
export function exampleBooking(): { team: string; standard: string; premium: string | null } {
  const shift = { start: '18:00', end: '23:00', staff: [{ role: 'Waiting staff', count: 3 }, { role: 'Bar staff', count: 1 }] };
  const total = (level: 'standard' | 'premium') => formatPriceLine(quoteShift({ ...shift, level })!.total);
  return {
    team: '3 waiting staff and 1 bar staff, 6pm to 11pm',
    standard: total('standard'),
    premium: PRICING.premiumEnabled ? total('premium') : null,
  };
}

/** The same team on New Year's Eve, to 1am, with the surcharge in it. */
export function newYearsEveExample(): { team: string; standard: string } {
  const quote = quoteShift({
    start: '18:00', end: '01:00', finishesNextDay: true, date: '2026-12-31', level: 'standard',
    staff: [{ role: 'Waiting staff', count: 3 }, { role: 'Bar staff', count: 1 }],
  })!;
  return { team: '3 waiting staff and 1 bar staff, 6pm to 1am', standard: formatPriceLine(quote.total) };
}

/**
 * Every {{TOKEN}} a page may use, and what it becomes. The HTML on disk
 * carries the token; the page that ships carries the value, so search engines
 * and visitors without JavaScript see the real figure.
 */
export function siteTokens(): Record<string, string> {
  const upliftPct = Math.round((PRICING.afterMidnightMultiplier - 1) * 100);
  return {
    STANDARD_RATE: formatRate(PRICING.standardRate),
    /** Bare number for structured data: "18.50". */
    STANDARD_RATE_NUMBER: PRICING.standardRate.toFixed(2),
    /** "£19", whole pounds where the rate has no pence. */
    STANDARD_RATE_SHORT: wholePounds(PRICING.standardRate),
    PREMIUM_RATE: formatRate(PRICING.premiumRate),
    HEADLINE_RATE: headlineRateText(),
    HEADLINE_RATE_LOWER: headlineRateText().replace(/^From/, 'from'),
    PREMIUM_DEFINITION: SITE_TERMS.premiumDefinition,
    MIN_HOURS: String(PRICING.minimumChargeHours),
    /** "four", for prose; the figure past ten. */
    MIN_HOURS_WORD: hoursWord(PRICING.minimumChargeHours),
    OVERRUN_MINUTES: String(PRICING.overrunBlockMinutes),
    UPLIFT_PCT: String(upliftPct),
    /** "6am": a shift starting after midnight carries the uplift on its hours before this. */
    NIGHT_UNTIL: formatHour(PRICING.afterMidnightUntilHour),
    NYE_UPLIFT_PCT: String(Math.round((PRICING.newYearsEveMultiplier - 1) * 100)),
    NYE_FROM: formatHour(PRICING.newYearsEveFromHour),
    SENIOR_ROLES: seniorRolesLine(),
    PAYMENT_TERMS: SITE_TERMS.paymentTerms,
    /** "Payment: 25% deposit to book, the rest 7 days before. ..." The rates' line, and /book's. */
    PAYMENT_LINE: paymentLine(),
    /** "25%": the deposit's share of the total. */
    DEPOSIT: `${PRICING.depositPct}%`,
    /** "Overruns: billed in 30-minute blocks at the booked rate." */
    OVERRUN_LINE: overrunLine(),
    CANCELLATION: SITE_TERMS.cancellation,
    /** "Cancellation: free up to 14 days before. ..." */
    CANCELLATION_LINE: cancellationLine(),
    CONFIRMATION_PROMISE: SITE_TERMS.confirmationPromise,
    NO_SHOW_PROMISE: SITE_TERMS.noShowPromise + SITE_TERMS.noShowExtra,
    FAVOURITES_PROMISE: SITE_TERMS.favouritesPromise,
    ROSTER_LINE: SITE_TERMS.rosterLine,
    EMPLOYMENT_SHORT: SITE_TERMS.employmentShort,
    EMPLOYMENT_LINE: SITE_TERMS.employmentLine,
    NATIONAL_LIVING_WAGE: formatRate(nationalLivingWage()),
    // The planner's wedding starting points (config/planner-rules.ts), for the blog: one per N guests.
    WEDDING_WAITING_SEATED: String(PLANNER_RULES.ratios.wedding?.waiting?.guestsPerStaff ?? ''),
    WEDDING_WAITING_BUFFET: String(PLANNER_RULES.ratios.wedding?.waiting?.buffet ?? ''),
    WEDDING_BAR: String(PLANNER_RULES.ratios.wedding?.bar?.guestsPerStaff ?? ''),
    WEDDING_KP: String(PLANNER_RULES.ratios.wedding?.kp?.guestsPerStaff ?? ''),
    WEDDING_MANAGER_FROM: String(PLANNER_RULES.ratios.wedding?.manager?.fromGuests ?? ''),
    WORKER_PAY_LINE: SITE_TERMS.workerPayLine.replace('{{NATIONAL_LIVING_WAGE}}', formatRate(nationalLivingWage())),
    TRAVEL_LINE: SITE_TERMS.travel,
    LARGE_PAYMENT_LINE: largeBookingLines()?.payment || '',
    LARGE_CANCELLATION_LINE: largeBookingLines()?.cancellation || '',
    THEMED_RATE: wholePounds(PRICING.specialEvents.themedHospitality),
    PERFORMER_RATE: wholePounds(PRICING.specialEvents.characterPerformer),
    MAKEUP_RATE: wholePounds(PRICING.specialEvents.makeupArtist),
    THEMED_RATE_NUMBER: PRICING.specialEvents.themedHospitality.toFixed(2),
    PERFORMER_RATE_NUMBER: PRICING.specialEvents.characterPerformer.toFixed(2),
    MAKEUP_RATE_NUMBER: PRICING.specialEvents.makeupArtist.toFixed(2),
    SANTA_RATE: wholePounds(PRICING.specialEvents.santa),
    SANTA_RATE_NUMBER: PRICING.specialEvents.santa.toFixed(2),
    FACE_PAINTING_RATE: wholePounds(PRICING.specialEvents.facePainting),
    FACE_PAINTING_RATE_NUMBER: PRICING.specialEvents.facePainting.toFixed(2),
    /** Chefs' hourly rate: a flat rate since 22 Dec 2026, under its old token name. */
    CHEF_FROM_RATE: wholePounds(PRICING.chefFromRate),
    CHEF_RATE: formatRate(PRICING.chefFromRate),
    SUPERVISOR_RATE: formatRate(PRICING.supervisorRate),
    CHEF_FROM_RATE_NUMBER: PRICING.chefFromRate.toFixed(2),
    EVENT_MANAGER_RATE: formatRate(PRICING.eventManagerRate),
    BARISTA_RATE: formatRate(PRICING.baristaRate),
    EARLY_BOOKING_LINE: EARLY_BOOKING.line,
    COSTUME_FEE: wholePounds(PRICING.specialEvents.costumeFee),
    CAROLLER_MIN_HOURS_WORD: hoursWord(PRICING.specialEvents.carollerMinimumHours),
    FACE_PAINTING_MIN_HOURS_WORD: hoursWord(PRICING.specialEvents.facePaintingMinimumHours),
    ...specialEventCharges(),
    /** RATE_SANTA, RATE_SANTA_NUMBER...: every public rate on the card, core ones included. */
    ...rateTokens(),
    PHONE: SITE.phoneDisplay,
    PHONE_TEL: `tel:${SITE.phoneE164}`,
    PHONE_E164: SITE.phoneE164,
    WHATSAPP_URL: SITE.whatsappUrl,
    EMAIL: SITE.publicEmail,
    JOBS_EMAIL: jobsEmail(),
    SLOGAN: SITE.slogan,
    FOUNDER_NAME: SITE.founderName,
    LEGAL_NAME: SITE.legalName,
    COMPANY_NUMBER: SITE.companyNumber,
    REGISTERED_OFFICE: SITE.registeredOffice,
    INSTAGRAM_URL: SITE.instagram,
    THEME_COLOR: SITE.themeColor,
    TRANSFER_WEEKS: String(SITE.legal.transferExtendedHireWeeks),
    TRANSFER_FEE: SITE.legal.transferFee,
    LIABILITY_CAP: SITE.legal.liabilityCap,
  };
}
