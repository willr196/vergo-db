/**
 * Our work: /our-work, and a page for each kind of work under it
 * (/our-work/<slug>), drawn by views/pages/our-work.eta and
 * views/pages/our-work-category.eta.
 *
 * The case studies come from Admin > Site content > Recent work: an entry
 * shows on every page whose `match` its title or text meets, so a new one
 * files itself. Until a page has one, it shows its `evidence` instead.
 *
 * The rules are the service pages' (site/servicePages.ts):
 *   - No price is typed. Roles are listed by key; the template prices them
 *     from the rate card, or says how they're priced.
 *   - No invented facts: no client names, headcounts or claims we can't
 *     show. A fact or a photo waiting on the owner goes in `confirm`, which
 *     the template writes as an HTML comment, never as visible text.
 *   - Paragraphs run to two sentences at most.
 *   - title ends "| VERGO Staffing" and stays within 60 characters; the
 *     description runs 70 to 155.
 */

import { SERVICE_EVIDENCE, type ServiceEvidenceKey, type ServiceRoleKey } from './servicePages';

export interface WorkPagePhoto {
  /** A key of WORK_PHOTOS (site/workPhotos.ts). */
  name: string;
  alt: string;
  caption: string;
  /** object-position for the crop. */
  position?: string;
}

/** A role on a work page: one the rate card prices (service pages' roles), or themed staff, priced per event. */
export type WorkRoleKey = ServiceRoleKey | 'themed';

export interface WorkPage {
  /** /our-work/<slug> */
  slug: string;
  /** Its name in the breadcrumb and on the /our-work cards. */
  crumb: string;
  title: string;
  description: string;
  h1: string;
  /** One or two sentences. HTML. */
  intro: string;
  /** For its card on /our-work: one line. */
  card: string;
  photos: WorkPagePhoto[];
  sections: Array<{ heading: string; paragraphs: string[] }>;
  roles: WorkRoleKey[];
  /** Recent work (Admin > Site content) this page shows: tested on the title and the text. */
  match: RegExp;
  /** Shown while no Recent work entry matches. */
  evidence: ServiceEvidenceKey | { heading: string; text: string };
  /** The service pages (/hire/<slug>) with prices and questions for this work. */
  hire: string[];
  /** The planner, pre-filled (planner.js stateFromQuery). */
  plannerQuery: string;
  /** Which approved employment line the page carries (SITE_TERMS): the long one where it sells chefs or cooks. */
  employment: 'short' | 'line';
  /** Which reviews suit it (view.ts leadReview); general if absent. */
  review?: { topic: 'parties' | 'kitchen' | 'general'; nth?: number };
  /** Facts or photos waiting on the owner. HTML comments only. */
  confirm?: string[];
}

/** Themed staff aren't on the rate card: the planner prices them per event ('assessment'). */
export const THEMED_ROLE = {
  name: 'Themed staff and characters',
  line: 'In costume and in character, to your theme or the season.',
};

export const WORK_PAGES: WorkPage[] = [
  {
    slug: 'themed-events',
    crumb: 'Themed events',
    title: 'Our Work: Themed Events | VERGO Staffing',
    description: 'Themed event staff and characters from VERGO: scare actors in costume and special-effects makeup for Halloween, and staff dressed for the season.',
    h1: 'Themed events',
    intro: 'Staff dressed to your theme, and characters who stay in it. For Halloween we have sent scare actors in costume, with special-effects makeup.',
    card: 'Scare actors, characters and staff in costume.',
    photos: [
      { name: 'halloween-zombie', alt: 'VERGO scare actor in a zombie prisoner costume and special-effects makeup', caption: 'Scare actor, Halloween', position: 'center 25%' },
      { name: 'halloween-makeup-artist', alt: 'Makeup artist adding zombie makeup to a VERGO scare actor in costume', caption: 'Special-effects makeup, Halloween', position: 'center 30%' },
    ],
    sections: [
      {
        heading: 'Your theme, your brief',
        paragraphs: [
          'Send us the theme, the look and the characters you want. The team arrives in costume, ready to play the part.',
        ],
      },
      {
        heading: 'Christmas and New Year',
        paragraphs: [
          'Bar and floor staff dressed for the season, with their own pages for <a href="/special-events/christmas">Christmas</a> and <a href="/special-events/new-years-eve">New Year’s Eve</a>.',
        ],
      },
    ],
    roles: ['themed', 'waiting', 'bar'],
    match: /hallowe?en|themed|costume|scare|character/i,
    evidence: { heading: 'Halloween, London', text: 'Scare actors in costume and special-effects makeup for Halloween events in London.' },
    hire: ['bar-staff', 'waiting-staff'],
    plannerQuery: 'need=performers',
    employment: 'short',
    confirm: [
      'Who does the makeup: one of our team, or an artist we book in? The page says only that the scare actors wore special-effects makeup.',
      'A photo from a Christmas or New Year event would sit well next to the Halloween ones.',
    ],
  },
  {
    slug: 'cocktails-and-bartending',
    review: { topic: 'parties' },
    crumb: 'Cocktails and bartending',
    title: 'Our Work: Cocktails and Bartending | VERGO Staffing',
    description: 'Bartenders from VERGO working your drinks list, from beer and wine to a cocktail menu, at private parties, bars and Christmas drinks in London.',
    h1: 'Cocktails and bartending',
    intro: 'Bartenders who work to your drinks list, from beer and wine to a cocktail menu. The bar set up, run and cleared.',
    card: 'Your drinks list, poured or made to spec.',
    photos: [
      { name: 'bartender-shaker', alt: 'VERGO bartender holding a cocktail shaker at a party in a client’s home', caption: 'Cocktails, private party', position: 'center 25%' },
      { name: 'garden-bar', alt: 'VERGO bartender serving from an outdoor bar in the evening sun', caption: 'Outdoor bar, garden party', position: 'center 45%' },
      { name: 'cocktail-prep', alt: 'Spirits, a shaker, ice and sliced citrus set out for cocktails', caption: 'Set up for cocktails' },
    ],
    sections: [
      {
        heading: 'Cocktail menus',
        paragraphs: [
          'Send us the menu and the specs ahead, so the team arrives knowing them. A cocktail menu and a beer-and-wine bar need different teams: tell us the plan and we’ll advise.',
        ],
      },
      {
        heading: 'The bar, start to finish',
        paragraphs: [
          'The team builds the bar, serves and clears, working to your venue’s rules on the night. Book the hours to cover set-up and clear-down as well as service.',
        ],
      },
    ],
    roles: ['bar', 'cocktail', 'runner'],
    match: /\bbar\b|bartend|cocktail/i,
    evidence: 'bar',
    hire: ['bar-staff'],
    plannerQuery: 'need=bar',
    employment: 'short',
  },
  {
    slug: 'waiting-and-hosting',
    review: { topic: 'parties', nth: 1 },
    crumb: 'Waiting and hosting',
    title: 'Our Work: Waiting and Hosting | VERGO Staffing',
    description: 'Waiting staff and hosts from VERGO at private parties, corporate receptions in Mayfair and trade shows at ExCeL London: canapés, service and the door.',
    h1: 'Waiting and hosting',
    intro: 'Waiting staff for receptions, canapés and seated dinners, and hosts on the door and the stand. Private parties at home, corporate receptions and trade shows.',
    card: 'Receptions, dinners, the door and the stand.',
    photos: [
      { name: 'private-party-waiter', alt: 'VERGO waiter serving food at a private party', caption: 'Waiting staff, private party', position: 'center 25%' },
      { name: 'corporate-reception', alt: 'Drinks and canapés set out at a corporate reception in London', caption: 'Drinks and canapés, corporate reception' },
      { name: 'stand-host', alt: 'VERGO host welcoming a visitor to a trade show stand', caption: 'Front of house, trade show', position: 'center 35%' },
      { name: 'trade-show-team', alt: 'VERGO team in black suits at a trade show at ExCeL London', caption: 'Stand hosts, ExCeL London', position: 'center 45%' },
      { name: 'trade-show-host', alt: 'VERGO host talking with a visitor at a trade show stand', caption: 'Stand host, trade show', position: 'center 30%' },
      { name: 'trade-show-crew', alt: 'VERGO event staff at a trade show', caption: 'Event staff, trade show' },
    ],
    sections: [
      {
        heading: 'On the floor',
        paragraphs: [
          'Canapés out, glasses topped up and tables cleared, working to your service plan. At home, the team looks after the guests so the hosts can spend the evening with them.',
        ],
      },
      {
        heading: 'On the door and the stand',
        paragraphs: [
          'Hosts greet guests, run the guest list and the cloakroom. At trade shows they welcome visitors to the stand, in your dress code.',
        ],
      },
    ],
    roles: ['waiting', 'foh', 'premium', 'runner'],
    match: /wait|host|front of house|reception|trade show|exhibit|private (party|parties|event)|silver/i,
    evidence: 'waiting',
    hire: ['waiting-staff', 'corporate-events'],
    plannerQuery: 'need=waiting',
    employment: 'short',
  },
  {
    slug: 'kitchen-work',
    review: { topic: 'kitchen' },
    crumb: 'Kitchen work',
    title: 'Our Work: Kitchen Work | VERGO Staffing',
    description: 'Chefs, cooks and kitchen porters from VERGO, including a weekly rota in a London film studio kitchen for the production caterer feeding cast and crew.',
    h1: 'Kitchen work',
    intro: 'Chefs, cooks and kitchen porters for caterers, venues and events. Cooking your menu or your caterer’s, and the kitchen cleared down at the end.',
    card: 'Chefs, cooks and kitchen porters.',
    photos: [],
    sections: [
      {
        heading: 'Prep, service and the wash-up',
        paragraphs: [
          'Cooks prep and cook to the menu; kitchen porters keep the wash-up moving and the waste out. Tell us the menu, the covers and the kit, and we will match the team.',
        ],
      },
      {
        heading: 'The same faces, week on week',
        paragraphs: [
          'For a kitchen that needs people every week, we keep the rota and send the same team where we can. <a href="/hire/regular-staff">Regular staff</a> has more.',
        ],
      },
    ],
    roles: ['chef', 'kp'],
    match: /kitchen|cook|chef|catering|porter/i,
    evidence: 'studioKitchen',
    hire: ['kitchen-porters', 'production-catering'],
    plannerQuery: 'need=kitchen',
    employment: 'line',
    confirm: ['No photo of our kitchen staff at work yet. Send one and it goes at the top of this page and on its card.'],
  },
];

export const OUR_WORK_PATH = '/our-work';

export function workPagePath(page: WorkPage): string {
  return `${OUR_WORK_PATH}/${page.slug}`;
}

export function workPageFor(pagePath: string): WorkPage | undefined {
  return WORK_PAGES.find((p) => workPagePath(p) === pagePath);
}

interface RecentWorkLike {
  title: string;
  detail: string;
}

/** The Recent work entries a page shows. */
export function workFor<T extends RecentWorkLike>(page: WorkPage, entries: T[]): T[] {
  return entries.filter((w) => page.match.test(`${w.title} ${w.detail}`));
}

/** What a page shows while no Recent work entry matches it. */
export function fallbackEvidence(page: WorkPage): { heading: string; text: string } {
  return typeof page.evidence === 'string' ? SERVICE_EVIDENCE[page.evidence] : page.evidence;
}

/** The first page a Recent work entry belongs on, for its link on /our-work. */
export function workPageForEntry(entry: RecentWorkLike): WorkPage | undefined {
  return WORK_PAGES.find((p) => p.match.test(`${entry.title} ${entry.detail}`));
}
