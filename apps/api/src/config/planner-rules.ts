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
  /** No single public hourly rate: set-up crew, cleaners. Shown as "Priced by VERGO". */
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
  /** A 'standard' role with an hourly rate of its own, whatever the service level: its name in VERGO_CONFIG.rates. */
  rateKey?: 'eventManagerRate' | 'premiumRate' | 'baristaRate' | 'chefFromRate' | 'supervisorRate';
}

/** Every role the planner can put on a sheet. Labels match /hire. */
export const PLANNER_ROLES: PlannerRole[] = [
  { key: 'waiting', label: 'Waiting staff', one: 'waiting staff', pricing: 'standard' },
  { key: 'bar', label: 'Bar staff', one: 'bar staff', pricing: 'standard' },
  { key: 'cocktail', label: 'Cocktail specialists', one: 'cocktail specialist', pricing: 'standard', rateKey: 'premiumRate' },
  { key: 'barista', label: 'Baristas', one: 'barista', pricing: 'standard', rateKey: 'baristaRate' },
  { key: 'foh', label: 'Hosts and front of house', one: 'host', pricing: 'standard' },
  { key: 'runner', label: 'Runners', one: 'runner', pricing: 'standard' },
  { key: 'kp', label: 'Kitchen porters', one: 'kitchen porter', pricing: 'standard' },
  { key: 'supervisor', label: 'Event supervisors', one: 'event supervisor', pricing: 'standard', rateKey: 'supervisorRate' },
  { key: 'manager', label: 'Event managers', one: 'event manager', pricing: 'standard', rateKey: 'eventManagerRate' },
  // A flat £28/hr since 22 Dec 2026 (was "from", priced by VERGO).
  { key: 'chef', label: 'Chefs', one: 'chef', pricing: 'standard', rateKey: 'chefFromRate' },
  // No public rate yet (owner to set one): priced per booking.
  { key: 'crew', label: 'Set-up and pack-down crew', one: 'set-up and pack-down crew', pricing: 'by_vergo' },
  { key: 'cleaner', label: 'Cleaners', one: 'cleaner', pricing: 'by_vergo' },
  // Security came off the standard offering on 23 Dec 2026 (owner). An old share link's
  // 'security' is dropped like any unknown key.
  { key: 'themed', label: 'Themed staff and characters', one: 'themed staff', pricing: 'assessment' },
];

/**
 * /book's roles, in groups that open one at a time or together (website brief,
 * 23 Dec 2026). Keys are PLANNER_ROLES', so the names and rates are the
 * planner's; a role with pricing other than 'standard' is quoted, never £0.
 * The notes say what each role does, and where staffing stops: kitchen staff
 * aren't food supply, bar staff aren't a supplied bar.
 */
export interface BookGroup {
  key: string;
  label: string;
  /** What's inside, for the closed group: "Waiting staff, hosts, runners". */
  hint: string;
  roles: string[];
  note?: string;
  /** A free-text line for anything not listed ("Something else"), quoted. */
  custom?: boolean;
}
export const BOOK_GROUPS: BookGroup[] = [
  { key: 'floor', label: 'Waiting and front of house', hint: 'Waiting staff, hosts, runners', roles: ['waiting', 'foh', 'runner'] },
  { key: 'bar', label: 'Bar', hint: 'Drinks service, cocktails, baristas', roles: ['bar', 'cocktail', 'barista'],
    note: "Bar staff serve your drinks. The bar, the stock and the glasses are yours unless a written quote says otherwise." },
  { key: 'kitchen', label: 'Kitchen', hint: 'Kitchen porters, chefs and cooks', roles: ['kp', 'chef'],
    note: "Kitchen staff work in your kitchen, to your menu. Food, ingredients and equipment aren't included unless a written quote says so." },
  { key: 'lead', label: 'Event leadership', hint: 'Supervisor, manager', roles: ['supervisor', 'manager'],
    note: "We only add someone to lead if you ask for them." },
  { key: 'other', label: 'Other requirements', hint: 'Set-up, clear-down, cleaning, themed staff, something else', roles: ['crew', 'cleaner', 'themed'], custom: true },
];
/** One line on what each role does, under its name on /book. */
export const ROLE_NOTES: Record<string, string> = {
  waiting: 'Serving food and drinks, and clearing.',
  foh: 'Welcoming guests, guest lists and the cloakroom.',
  runner: 'Taking food and drinks from the kitchen or bar to the floor.',
  bar: 'Ordinary drinks service: beer, wine, spirits and simple mixed drinks.',
  cocktail: 'A cocktail menu, made to order, by staff with 2+ years behind a bar.',
  barista: 'Espresso and coffee drinks, on your machine.',
  kp: 'Washing up and keeping the kitchen clean and stocked.',
  chef: 'Chefs and cooks, cooking to your menu.',
  supervisor: 'Leads the staff on the floor and works alongside them.',
  manager: 'Runs the whole team and the timings, and is your one contact on the day.',
  crew: 'Setting up before the event and clearing down after.',
  cleaner: 'Event cleaning, during or after.',
  themed: 'Staff and characters in costume, for a themed event.',
};

export interface PlannerOption {
  key: string;
  /** As it reads inside the sentence: "a Christmas party". */
  phrase: string;
  /** As a label on the sheet and in the enquiry: "Christmas party". */
  label: string;
  /**
   * A seasonal occasion: the key of its promo in Admin > Site content
   * ("christmas"). Shown as the example only while that promo's banner is live.
   */
  season?: string;
  /** How food is usually served at this occasion, for sizing waiting staff until the visitor says. Buffet if absent. */
  style?: 'seated' | 'buffet';
  /** The service level this occasion is always priced at, with no switch (owner, 27 Dec 2026: weddings). Absent: Standard, and the visitor can switch. */
  level?: 'premium';
}

export interface GuestBand extends PlannerOption {
  /** The fewest and most guests in the band, for sizing a team. No max: "500+". Neither: no number to work from. */
  min?: number;
  max?: number;
  /** No longer offered (Dec 2026, narrower bands): kept so an old share link still opens. */
  retired?: boolean;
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
    { key: 'dinner_party', phrase: 'a dinner party', label: 'Dinner party', style: 'seated' },
    { key: 'wedding', phrase: 'a wedding', label: 'Wedding', level: 'premium', style: 'seated' },
    { key: 'corporate', phrase: 'a corporate event', label: 'Corporate event' },
    { key: 'christmas_party', phrase: 'a Christmas party', label: 'Christmas party', season: 'christmas' },
    { key: 'brand_activation', phrase: 'a brand activation', label: 'Brand activation' },
    { key: 'exhibition', phrase: 'an exhibition', label: 'Exhibition' },
    { key: 'new_years_eve', phrase: "a New Year's Eve party", label: "New Year's Eve", season: 'new-years-eve' },
    { key: 'festival', phrase: 'a festival or outdoor event', label: 'Festival or outdoor event' },
  ] as PlannerOption[],
  /** Bands are never an exact count: "51–100" is shown and sent as a band. */
  guests: [
    { key: 'u20', phrase: 'under 20', label: 'Under 20', min: 1, max: 19 },
    { key: '20_50', phrase: '20–50', label: '20–50', min: 20, max: 50 },
    { key: '51_100', phrase: '51–100', label: '51–100', min: 51, max: 100 },
    { key: '101_150', phrase: '101–150', label: '101–150', min: 101, max: 150 },
    { key: '151_200', phrase: '151–200', label: '151–200', min: 151, max: 200 },
    { key: '201_250', phrase: '201–250', label: '201–250', min: 201, max: 250 },
    { key: '251_300', phrase: '251–300', label: '251–300', min: 251, max: 300 },
    { key: '301_400', phrase: '301–400', label: '301–400', min: 301, max: 400 },
    { key: '401_500', phrase: '401–500', label: '401–500', min: 401, max: 500 },
    { key: '500_plus', phrase: 'over 500', label: 'Over 500', min: 501 },
    // The wide bands before 22 Dec 2026: "251–500" gave £6,664–£12,704, too wide to plan with.
    { key: '101_250', phrase: '101–250', label: '101–250', min: 101, max: 250, retired: true },
    { key: '251_500', phrase: '251–500', label: '251–500', min: 251, max: 500, retired: true },
    { key: 'unsure', phrase: 'a number of', label: 'Not sure yet' },
  ] as GuestBand[],
  cities: [
    { key: 'london', phrase: 'London', label: 'London' },
    { key: 'birmingham', phrase: 'Birmingham', label: 'Birmingham' },
    { key: 'elsewhere', phrase: 'somewhere else', label: 'Somewhere else' },
  ] as PlannerOption[],
  needs: [
    { key: 'right_team', phrase: 'the right team', label: 'The right team', roles: [], adds: null },
    { key: 'waiting', phrase: 'waiting and front of house staff', label: 'Waiting and front of house', roles: ['waiting', 'foh', 'runner'], adds: 'waiting' },
    { key: 'bar', phrase: 'bar staff', label: 'Bar and cocktails', roles: ['bar', 'cocktail'], adds: 'bar' },
    { key: 'kitchen', phrase: 'a kitchen team', label: 'Kitchen (chefs, kitchen porters)', roles: ['chef', 'kp'], adds: 'chef' },
    { key: 'performers', phrase: 'performers', label: 'Performers and entertainment', roles: ['themed'], adds: null },
    // Every role (owner, 22 Dec 2026: "we need more of the options").
    { key: 'mixed', phrase: 'a mixed team', label: 'A mixed team', roles: ['waiting', 'bar', 'cocktail', 'barista', 'foh', 'runner', 'kp', 'supervisor', 'manager', 'chef', 'crew', 'cleaner', 'themed'], adds: null },
  ] as NeedOption[],
  /** How the food is served: it sizes the waiting staff (RatioRule seated/buffet). Asked on the sheet. */
  styles: [
    { key: 'seated', phrase: 'a seated meal', label: 'Seated meal' },
    { key: 'buffet', phrase: 'a buffet', label: 'Buffet' },
    // No ratio yet (canapes on a RatioRule): waiting staff show as "VERGO to confirm".
    { key: 'canapes', phrase: 'drinks and canapés', label: 'Drinks and canapés' },
    // Sized as a seated meal, the safer guess, with a note that a buffet needs fewer.
    { key: 'unsure', phrase: 'a seated meal, until you know', label: 'Not sure' },
  ] as PlannerOption[],
  /**
   * The placeholders shown before anything is chosen. Never a value. The
   * occasion and the date move with the calendar: see plannerExamples().
   */
  examples: { event: 'a private party', guests: '80', date: '', dateIso: '', city: 'London', need: 'the right team' },
  limits: { customEvent: 120, customNeed: 300, idea: 600, exactGuestsMax: 100000, roleCountMax: 200 },
};

export interface RatioRule {
  /** One person of this role for every N guests. Null: no rule yet, "VERGO to confirm". */
  guestsPerStaff: number | null;
  /** Only from this many guests: a small wedding doesn't need an event manager. */
  fromGuests?: number;
  /**
   * Guests per member of staff when the food is served this way, in place of
   * guestsPerStaff (which is for the occasion's usual way, PlannerOption.style).
   * A rule with either makes the sheet ask "How is the food served?".
   */
  seated?: number;
  buffet?: number;
  /** For drinks and canapés. Absent, the sheet leaves this role for VERGO to confirm. */
  canapes?: number;
}

export interface PlannerExtra {
  key: string;
  label: string;
  /** on_request: we can arrange it. Priced only through a rate card key; null is "priced on request". */
  type: 'on_request';
  rateKey: string | null;
}

export interface TypicalShift { start: string; end: string }

export interface PlannerRules {
  /** The master switch for suggestions. While false, no suggested staff numbers and no assumed times appear. */
  approved: boolean;
  version: number;
  /**
   * Guests per member of staff, by event type and role: { corporate: { waiting: { guestsPerStaff: 20 } } }.
   * "*" applies to every event type without its own entry. A guest band gives a
   * range, worked from both its ends ("21–42 waiting staff"). Never used over a
   * count the visitor set themselves.
   */
  ratios: Record<string, Record<string, RatioRule>>;
  /** Above this many guests we size the team by hand: no numbers are suggested. */
  maxGuests: number;
  /**
   * The shift an estimate is worked at until the visitor sets their own times,
   * by event type ("*" for the rest). The sheet always says it was assumed.
   */
  typicalShift: Record<string, TypicalShift>;
  /** Minutes the team arrives before the call time. Null: "VERGO to confirm". */
  setupMinutesBeforeStart: number | null;
  breakdownMinutesAfterEnd: number | null;
  /** Things VERGO can arrange on request. Only what is listed here can appear as "on request". */
  extras: PlannerExtra[];
  /** Said plainly on every sheet so nothing is assumed included. */
  notIncluded: string[];
}

/**
 * Owner's decision (21 Dec 2026, replacing 1 Dec's "no fixed ratios"): the
 * planner suggests a team and a price range from the guest count, so the sheet
 * gives what the homepage promises. These are starting points, labelled "We
 * suggest"; the team is still confirmed in writing. Setup times are still
 * worked out for each booking. How to change a number: docs/planner.md.
 */
export const PLANNER_RULES: PlannerRules = {
  approved: true,
  version: 2,
  ratios: {
    '*': { waiting: { guestsPerStaff: 20, seated: 12, canapes: 20 }, bar: { guestsPerStaff: 50 }, kp: { guestsPerStaff: 100 } },
    private_party: { waiting: { guestsPerStaff: 20, seated: 12, canapes: 20 }, bar: { guestsPerStaff: 40 } },
    dinner_party: { waiting: { guestsPerStaff: 10, buffet: 20, canapes: 20 }, kp: { guestsPerStaff: 40 } },
    // Seated: one per 15 (owner, 22 Dec 2026: "dim the wedding estimates down", was 12).
    wedding: { waiting: { guestsPerStaff: 15, buffet: 20, canapes: 20 }, bar: { guestsPerStaff: 50 }, kp: { guestsPerStaff: 75 }, manager: { guestsPerStaff: 300, fromGuests: 100 } },
    corporate: { waiting: { guestsPerStaff: 20, seated: 12, canapes: 20 }, bar: { guestsPerStaff: 50 }, foh: { guestsPerStaff: 100 }, manager: { guestsPerStaff: 300, fromGuests: 100 } },
    christmas_party: { waiting: { guestsPerStaff: 20, seated: 12, canapes: 20 }, bar: { guestsPerStaff: 40 }, kp: { guestsPerStaff: 100 } },
    brand_activation: { waiting: { guestsPerStaff: 25 }, bar: { guestsPerStaff: 50 }, foh: { guestsPerStaff: 50 } },
    exhibition: { foh: { guestsPerStaff: 50 }, waiting: { guestsPerStaff: 50 } },
    new_years_eve: { waiting: { guestsPerStaff: 20, seated: 12, canapes: 20 }, bar: { guestsPerStaff: 40 }, kp: { guestsPerStaff: 100 } },
    festival: { bar: { guestsPerStaff: 50 }, runner: { guestsPerStaff: 100 }, manager: { guestsPerStaff: 300, fromGuests: 100 } },
  },
  maxGuests: 1000,
  typicalShift: {
    '*': { start: '18:00', end: '23:00' },
    wedding: { start: '15:00', end: '23:00' },
    exhibition: { start: '09:00', end: '17:00' },
    festival: { start: '12:00', end: '22:00' },
    new_years_eve: { start: '19:00', end: '01:00' },
  },
  setupMinutesBeforeStart: null,
  breakdownMinutesAfterEnd: null,
  extras: [],
  notIncluded: ['Food and drink', 'Venue', 'Equipment hire'],
};

/** The occasion example: the only one shown in its season. Christmas only, for now. */
const SEASON_EXAMPLES = ['christmas'];

/** "2026-12-09": today in London. */
export function londonToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/**
 * The example date: the first Saturday at least three days from today, as
 * yyyy-mm-dd. pages/js/planner-engine.js exampleDate() is the browser's copy.
 */
export function exampleDate(todayIso: string): string {
  const d = new Date(`${todayIso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 3);
  d.setUTCDate(d.getUTCDate() + ((6 - d.getUTCDay() + 7) % 7));
  return d.toISOString().slice(0, 10);
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The examples for today: the date (a Saturday, never in the past) and the
 * occasion, which is "a Christmas party" while the Christmas promo's banner
 * is live and the example date is before Christmas Day, and the first
 * occasion with no season otherwise. liveSeasons is
 * the keys of the promos live now (site/view.ts seasonState().banner).
 */
export function plannerExamples(todayIso: string, liveSeasons: string[]) {
  const iso = exampleDate(todayIso);
  const d = new Date(`${iso}T12:00:00Z`);
  const seasonal = iso.slice(5) < '12-25' && PLANNER_OPTIONS.events.find((e) => e.season && SEASON_EXAMPLES.includes(e.season) && liveSeasons.includes(e.season));
  const event = seasonal || PLANNER_OPTIONS.events.find((e) => !e.season) || PLANNER_OPTIONS.events[0];
  return {
    ...PLANNER_OPTIONS.examples,
    event: event.phrase,
    eventKey: event.key,
    date: `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`,
    dateIso: iso,
  };
}

/**
 * The browser's copy: options, roles and rules, as /vergo-site-config.js
 * serves them. That script is cached until the content changes, so the
 * examples it carries are only a fallback: the page says which occasion is
 * the example (data-example-event) and the browser works out the date.
 */
export function plannerConfig(examples: Partial<typeof PLANNER_OPTIONS.examples> & { eventKey?: string } = {}) {
  return {
    options: { ...PLANNER_OPTIONS, examples: { ...PLANNER_OPTIONS.examples, ...examples } },
    roles: PLANNER_ROLES,
    rules: PLANNER_RULES,
    bookGroups: BOOK_GROUPS,
    roleNotes: ROLE_NOTES,
  };
}
