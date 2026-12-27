import { PRICING, SITE_TERMS, headlineRateText } from '../config/pricing';
import { SITE, jobsEmail, largeBookingLines } from './content';
import { BOOKING_TERMS, LARGE_BOOKINGS, EARLY_BOOKING } from '../config/pricing';
import { plannerConfig } from '../config/planner-rules';

/**
 * The rate card, terms, contact details and planner, as the browser gets them
 * (siteConfigScript in render.ts) and as server code running the planner reads
 * them (exampleTeams.ts). On its own so view.ts can use it without going round
 * through render.ts, which imports view.ts.
 */
export function siteConfig() {
  return {
    company: {
      legalName: SITE.legalName,
      number: SITE.companyNumber,
      jurisdiction: SITE.jurisdiction,
      registeredOffice: SITE.registeredOffice,
    },
    contact: {
      phone: SITE.phoneE164,
      phoneDisplay: SITE.phoneDisplay,
      email: SITE.publicEmail,
      jobsEmail: jobsEmail(),
      whatsappUrl: SITE.whatsappUrl,
    },
    social: { instagram: SITE.instagram, instagramHandle: SITE.instagramHandle },
    reviews: { google: SITE.googleReviewsUrl },
    rates: {
      standardRate: PRICING.standardRate,
      premiumEnabled: PRICING.premiumEnabled,
      premiumRate: PRICING.premiumEnabled ? PRICING.premiumRate : null,
      mixedTeamPricing: PRICING.mixedTeamPricing,
      chefFromRate: PRICING.chefFromRate,
      supervisorRate: PRICING.supervisorRate,
      eventManagerRate: PRICING.eventManagerRate,
      baristaRate: PRICING.baristaRate,
      premiumDefinition: SITE_TERMS.premiumDefinition,
      headlineRateText: headlineRateText(),
      minimumHours: PRICING.minimumChargeHours,
      overrunBlockMinutes: PRICING.overrunBlockMinutes,
      depositPct: PRICING.depositPct,
      afterMidnightMultiplier: PRICING.afterMidnightMultiplier,
      afterMidnightUntilHour: PRICING.afterMidnightUntilHour,
      newYearsEveMultiplier: PRICING.newYearsEveMultiplier,
      newYearsEveFromHour: PRICING.newYearsEveFromHour,
      vatRegistered: PRICING.vatRegistered,
    },
    specialEvents: {
      themedHospitality: PRICING.specialEvents.themedHospitality,
      characterPerformer: PRICING.specialEvents.characterPerformer,
      santa: PRICING.specialEvents.santa,
      makeupArtist: PRICING.specialEvents.makeupArtist,
      facePainting: PRICING.specialEvents.facePainting,
      costumeFee: PRICING.specialEvents.costumeFee,
      minimumHours: PRICING.specialEvents.minimumChargeHours,
      carollerMinimumHours: PRICING.specialEvents.carollerMinimumHours,
      facePaintingMinimumHours: PRICING.specialEvents.facePaintingMinimumHours,
    },
    terms: {
      confirmationPromise: SITE_TERMS.confirmationPromise,
      paymentTerms: SITE_TERMS.paymentTerms,
      depositNote: SITE_TERMS.depositNote,
      /** The balance is due this many days before; an event this close is paid in full to confirm. */
      balanceDaysBefore: BOOKING_TERMS.balanceDaysBefore,
      cancellation: SITE_TERMS.cancellation,
      /** Empty until the owner sets a travel policy. */
      travel: SITE_TERMS.travel,
      earlyBooking: EARLY_BOOKING,
      /** Payment and cancellation from this size of booking, or null while they're off. */
      largeBookings: largeBookingLines() ? { fromGBP: LARGE_BOOKINGS.fromGBP, ...largeBookingLines()! } : null,
      /** Empty: the planner says "We'll be in touch soon" rather than a time. */
      replyTime: SITE.replyTime,
    },
    /** The event planner's options, roles and rules (config/planner-rules.ts). */
    planner: plannerConfig(),
    forms: {
      quoteEndpoint: '/api/v1/quotes',
      applicationsEndpoint: '/api/v1/applications',
      applicationsPresignEndpoint: '/api/v1/applications/presign',
      applicationsVerifyUploadEndpoint: '/api/v1/applications/verify-upload',
      applicationsDirectUploadEndpoint: '/api/v1/applications/direct-upload',
    },
  };
}
