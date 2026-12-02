/**
 * The event planner on the homepage and /plan: what each blank in the
 * sentence offers, which roles a visitor can put on their Call Sheet, and the
 * rules VERGO uses to suggest a team.
 *
 * This is the one copy. The homepage's no-JavaScript form is rendered from it,
 * and the browser gets it through /vergo-site-config.js (site/render.ts), so
 * nothing here is repeated in a script. Prices are not here: every figure on
 * the sheet comes from PRICING through VergoQuoteCalc.
 *
 * How to change it: docs/planner.md.
 */

/** How a role on the sheet is priced. */
export type RolePricing =
  /** The Standard (or Premium) hourly rate, through VergoQuoteCalc. */
  | 'standard'
  /** No single public hourly rate: chefs ("from"), cleaners, security. Shown as "Priced by VERGO". */
  | 'by_vergo'
  /** Performers and specialist services: "We'll look at this with you". */
  | 'assessment';

export interface PlannerRole {
  key: string;
  /** Plural, as a heading on the sheet: "Waiting staff". */
  label: string;
  /** One person: "waiter". Used in sentences and the WhatsApp summary. */
  one: string;
  pricing: RolePricing;
}

/** Every role the planner can put on a sheet. Labels match /hire. */
export const PLANNER_ROLES: PlannerRole[] = [
  { key: 'waiting', label: 'Waiting staff', one: 'waiting staff', pricing: 'standard' },
  { key: 'bar', label: 'Bar staff', one: 'bar staff', pricing: 'standard' },
  { key: 'foh', label: 'Hosts and front of house', one: 'host', pricing: 'standard' },
  { key: 'runner', label: 'Runners', one: 'runner', pricing: 'standard' },
  { key: 'kp', label: 'Kitchen porters', one: 'kitchen porter', pricing: 'standard' },
  { key: 'chef', label: 'Chefs', one: 'chef', pricing: 'by_vergo' },
  { key: 'cleaner', label: 'Cleaners', one: 'cleaner', pricing: 'by_vergo' },
  { key: 'security', label: 'Security', one: 'security', pricing: 'by_vergo' },
  { key: 'themed', label: 'Themed staff and characters', one: 'themed staff', pricing: 'assessment' },
];

export interface PlannerOption {
  key: string;
  /** As it reads inside the sentence: "a Christmas party". */
  phrase: string;
  /** As a label on the sheet and in the enquiry: "Christmas party". */
  label: string;
}

export interface NeedOption extends PlannerOption {
  /** The roles this need puts on the sheet for the visitor to count. Empty: "the right team". */
  roles: string[];
  /**
   * The one role that choosing this need puts on the sheet straight away, as
   * 1 person the visitor asked for (they change it with the stepper). Null:
   * nothing is added ("the right team", "a mixed team", performers).
   */
  adds: string | null;
}

export const PLANNER_OPTIONS = {
  events: [
    { key: 'private_party', phrase: 'a private party', label: 'Private party' },
    { key: 'dinner_party', phrase: 'a dinner party', label: 'Dinner party' },
    { key: 'wedding', phrase: 'a wedding', label: 'Wedding' },
    { key: 'corporate', phrase: 'a corporate event', label: 'Corporate event' },
    { key: 'christmas_party', phrase: 'a Christmas party', label: 'Christmas party' },
    { key: 'brand_activation', phrase: 'a brand activation', label: 'Brand activation' },
    { key: 'exhibition', phrase: 'an exhibition', label: 'Exhibition' },
    { key: 'halloween', phrase: 'a Halloween event', label: 'Halloween event' },
    { key: 'new_years_eve', phrase: "a New Year's Eve party", label: "New Year's Eve" },
    { key: 'festival', phrase: 'a festival or outdoor event', label: 'Festival or outdoor event' },
  ] as PlannerOption[],
  /** Bands are never an exact count: "51–100" is shown and sent as a band. */
  guests: [
    { key: 'u20', phrase: 'under 20', label: 'Under 20' },
    { key: '20_50', phrase: '20–50', label: '20–50' },
    { key: '51_100', phrase: '51–100', label: '51–100' },
    { key: '101_250', phrase: '101–250', label: '101–250' },
    { key: '251_500', phrase: '251–500', label: '251–500' },
    { key: '500_plus', phrase: '500+', label: '500+' },
    { key: 'unsure', phrase: 'a number of', label: 'Not sure yet' },
  ] as PlannerOption[],
  cities: [
    { key: 'london', phrase: 'London', label: 'London' },
    { key: 'birmingham', phrase: 'Birmingham', label: 'Birmingham' },
    { key: 'elsewhere', phrase: 'somewhere else', label: 'Somewhere else' },
  ] as PlannerOption[],
  needs: [
    { key: 'right_team', phrase: 'the right team', label: 'The right team', roles: [], adds: null },
    { key: 'waiting', phrase: 'waiting and front of house staff', label: 'Waiting and front of house', roles: ['waiting', 'foh', 'runner'], adds: 'waiting' },
    { key: 'bar', phrase: 'bar staff', label: 'Bar and cocktails', roles: ['bar'], adds: 'bar' },
    { key: 'kitchen', phrase: 'a kitchen team', label: 'Kitchen (chefs, kitchen porters)', roles: ['chef', 'kp'], adds: 'chef' },
    { key: 'performers', phrase: 'performers', label: 'Performers and entertainment', roles: ['themed'], adds: null },
    { key: 'mixed', phrase: 'a mixed team', label: 'A mixed team', roles: ['waiting', 'bar', 'kp'], adds: null },
  ] as NeedOption[],
  /** The placeholders shown before anything is chosen. Never a value. */
  examples: { event: 'a Christmas party', guests: '80', date: 'Sat 19 Dec', city: 'London', need: 'the right team' },
  limits: { customEvent: 120, customNeed: 300, idea: 600, exactGuestsMax: 100000, roleCountMax: 200 },
};

export interface RatioRule {
  /** One person of this role for every N guests. Null: no rule yet, "VERGO to confirm". */
  guestsPerStaff: number | null;
}

export interface PlannerExtra {
  key: string;
  label: string;
  /** on_request: we can arrange it. Priced only through a rate card key; null is "priced on request". */
  type: 'on_request';
  rateKey: string | null;
}

export interface PlannerRules {
  /** Will flips this to true once he has checked the numbers. While false, no suggested staff numbers appear. */
  approved: boolean;
  version: number;
  /**
   * Staff per guest, by event type and role: { corporate: { waiting: { guestsPerStaff: 12 } } }.
   * "*" applies to every event type without its own entry. Only used when the
   * visitor asks for "the right team" or "a mixed team", and only with an
   * exact guest count or a band's lower bound (never its upper one).
   */
  ratios: Record<string, Record<string, RatioRule>>;
  /** Minutes the team arrives before the call time. Null: "VERGO to confirm". */
  setupMinutesBeforeStart: number | null;
  breakdownMinutesAfterEnd: number | null;
  /** Things VERGO can arrange on request. Only what is listed here can appear as "on request". */
  extras: PlannerExtra[];
  /** Said plainly on every sheet so nothing is assumed included. */
  notIncluded: string[];
}

/**
 * Owner's decision (1 Dec 2026): team sizes and setup times are worked out for
 * each booking, by role, not from fixed ratios. So approved stays false and the
 * ratios stay empty: every sheet says "VERGO to confirm" for team size and setup.
 * Extras and ratios can still be added here later (docs/planner.md).
 */
export const PLANNER_RULES: PlannerRules = {
  approved: false,
  version: 1,
  ratios: {},
  setupMinutesBeforeStart: null,
  breakdownMinutesAfterEnd: null,
  extras: [],
  notIncluded: ['Food and drink', 'Venue', 'Equipment hire'],
};

/** The browser's copy: options, roles and rules, as /vergo-site-config.js serves them. */
export function plannerConfig() {
  return {
    options: PLANNER_OPTIONS,
    roles: PLANNER_ROLES,
    rules: PLANNER_RULES,
  };
}

/** What Admin > Site content shows: which rules exist and which are still missing. */
export function plannerRulesStatus() {
  const ratioCount = Object.values(PLANNER_RULES.ratios).reduce(
    (n, byRole) => n + Object.values(byRole).filter((r) => r.guestsPerStaff != null).length,
    0,
  );
  return {
    approved: PLANNER_RULES.approved,
    ratios: ratioCount,
    setup: PLANNER_RULES.setupMinutesBeforeStart,
    breakdown: PLANNER_RULES.breakdownMinutesAfterEnd,
    extras: PLANNER_RULES.extras.length,
  };
}
