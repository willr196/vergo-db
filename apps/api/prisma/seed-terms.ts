import { prisma } from '../src/prisma';
import { PRICING, SITE_TERMS, formatRate, EARLY_BOOKING } from '../src/config/pricing';
import { largeBookingLines } from '../src/site/content';

async function main() {
  // The API serves the most recently published version, and a booking records
  // the version it was confirmed under, so changing the terms means a new
  // version rather than an edit to the old one.
  //
  // Built from config/pricing.ts, the same source as the public /terms page,
  // so a booking's recorded terms can't say something the page doesn't.
  const version = 'v9';
  const effectiveDate = new Date('2026-12-22T00:00:00.000Z');
  const sections = [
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

  await prisma.termsVersion.upsert({
    where: { version },
    update: { effectiveDate, sections, publishedAt: new Date() },
    create: { version, effectiveDate, publishedAt: new Date(), sections },
  });

  console.log(`Seeded/updated TermsVersion ${version}.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
