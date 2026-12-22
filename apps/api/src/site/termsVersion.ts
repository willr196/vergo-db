/**
 * The terms of business a booking is confirmed under, as a version: the API
 * serves the latest published one and a booking records it. Built from
 * config/pricing.ts, the same source as the public /terms page, so a booking's
 * recorded terms can't say something the page doesn't.
 *
 * Changing the terms means a new version, never an edit to an old one. Publish
 * it with a migration that inserts the version (as
 * prisma/migrations/20261222180000_terms_v9 does), or `npm run seed:terms`.
 * termsVersion.test.ts holds the migration to what this builds.
 */
import { PRICING, SITE_TERMS, formatRate, EARLY_BOOKING } from '../config/pricing';
import { largeBookingLines } from './content';

export const TERMS_VERSION = 'v9';
export const TERMS_EFFECTIVE_DATE = '2026-12-22T00:00:00.000Z';

export interface TermsSection { key: string; heading: string; items: string[]; note?: string }

export function termsSections(): TermsSection[] {
  return [
    {
      key: 'rates-and-charges',
      heading: 'Rates and charges',
      items: [
        `Standard: ${formatRate(PRICING.standardRate)} per hour, per person, for waiting staff, bar staff, kitchen porters, runners, and hosts and front of house`,
        ...(PRICING.premiumEnabled
          ? [`Premium: ${formatRate(PRICING.premiumRate)} per hour, per person. ${SITE_TERMS.premiumDefinition}`]
          : []),
        `${PRICING.minimumChargeHours}-hour minimum charge per person, per booking`,
        `Time beyond the confirmed end is billed in ${PRICING.overrunBlockMinutes}-minute blocks`,
        `Hours worked after midnight are charged at +${Math.round((PRICING.afterMidnightMultiplier - 1) * 100)}%`,
        `Event managers: ${formatRate(PRICING.eventManagerRate)} per hour, per person`,
        `Baristas: ${formatRate(PRICING.baristaRate)} per hour, per person`,
        `${EARLY_BOOKING.line} The booking date is the day we confirm it in writing`,
        `Chefs and cooks: ${formatRate(PRICING.chefFromRate)} per hour, per person`,
        `Event supervisors: ${formatRate(PRICING.supervisorRate)} per hour, per person`,
        'There are no booking fees or uniform charges',
      ],
    },
    {
      key: 'changes-and-cancellation',
      heading: 'Changes and cancellation',
      items: [SITE_TERMS.cancellation, ...(largeBookingLines() ? [largeBookingLines()!.cancellation] : [])],
      note: "These tiers apply to the booking as a whole. If you need to reduce staff numbers rather than cancel entirely, tell us as early as possible and we'll agree a fair adjustment.",
    },
    {
      key: 'payment',
      heading: 'Payment',
      items: [
        `A refundable deposit of ${PRICING.depositPct}% of the agreed total confirms your booking and goes towards the total`,
        ...(largeBookingLines() ? [largeBookingLines()!.payment] : []),
      ],
      note: SITE_TERMS.paymentTerms,
    },
  ];
}
