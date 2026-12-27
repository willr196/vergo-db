/**
 * The service pages: /hire/<slug>, one entry each, all drawn by one template
 * (views/pages/service.eta). SEO Run 1, December 2026.
 *
 * To add a page:
 *   1. add an entry to SERVICE_PAGES below, with its own copy;
 *   2. add its path to PAGES in sitemap.ts (node tools/sitemap-lastmod.mjs sets the date);
 *   3. if /hire or an old URL in LEGACY_REDIRECTS (src/index.ts) is about the
 *      same thing, link or point it here.
 * The route, the header state, the canonical, Open Graph, the Service and
 * BreadcrumbList structured data and the CSP hashes all follow from the entry.
 *
 * Rules for the copy (the tests check most of them):
 *   - No price is typed: use {{TOKENS}} (site/content.ts siteTokens), and list
 *     roles by key so the template prices them from the rate card.
 *   - No invented facts: no client names, headcounts, ratios, response times or
 *     accreditations. A fact waiting on the owner goes in `confirm`, which the
 *     template writes as an HTML comment, never as visible text.
 *   - Paragraphs and FAQ answers run to two sentences at most; at most six FAQs.
 *   - Each page answers a different buyer. If two would say the same thing, merge them.
 *   - title ends "| VERGO Staffing" and stays within 60 characters; the
 *     description runs 70 to 155 once its tokens are filled.
 */

/** A role a service page can list. The template prices it from the rate card. */
export type ServiceRoleKey = 'waiting' | 'premium' | 'bar' | 'foh' | 'runner' | 'kp' | 'chef' | 'cleaner' | 'cocktail' | 'manager' | 'crew' | 'barista';

interface ServiceRole {
  name: string;
  /** What they do, in a line. */
  line: string;
  /** How it's priced: the standard rate, Premium, chefs' from-rate, event managers' rate, or per booking. */
  price: 'standard' | 'premium' | 'chef' | 'manager' | 'barista' | 'quoted';
}

export const SERVICE_ROLES: Record<ServiceRoleKey, ServiceRole> = {
  waiting: { name: 'Waiting staff', line: 'Receptions, canapés, seated dinners and the clear-down.', price: 'standard' },
  premium: { name: 'Premium staff', line: '{{PREMIUM_DEFINITION}}', price: 'premium' },
  bar: { name: 'Bar staff', line: 'Your drinks list, poured or made to spec. Bar set up, run and cleared.', price: 'standard' },
  cocktail: { name: 'Cocktail specialists', line: 'Your cocktail menu, made to spec.', price: 'premium' },
  barista: { name: 'Baristas', line: 'Espresso and filter coffee, served at the bar or the table.', price: 'barista' },
  foh: { name: 'Hosts and front of house', line: 'On the door, the guest list and the cloakroom.', price: 'standard' },
  runner: { name: 'Runners', line: 'Food and drinks out, empties back, the floor kept clear.', price: 'standard' },
  kp: { name: 'Kitchen porters', line: 'Wash-up, waste and the kitchen cleared down.', price: 'standard' },
  chef: { name: 'Chefs and cooks', line: 'Prep and service, cooking your menu or your caterer’s.', price: 'chef' },
  manager: { name: 'Event managers', line: 'One person running the team and the timings on the day.', price: 'manager' },
  crew: { name: 'Set-up and pack-down crew', line: 'Tables, chairs and kit in before, and out again after.', price: 'quoted' },
  cleaner: { name: 'Cleaners', line: 'Before, during and after. Venue handed back.', price: 'quoted' },
};

/** Real, anonymised work. Never a client's or a production's name. */
export const SERVICE_EVIDENCE = {
  studioKitchen: {
    heading: 'Production catering, London',
    text: 'At a film studio kitchen in London, we supply cooks and a kitchen porter to the production caterer feeding cast and crew. The rota is weekly and recurring, with the chefs and the porter on staggered start times.',
  },
  corporate: {
    heading: 'Corporate, London',
    text: 'Silver-service waiting staff for a luxury brand reception in Mayfair, and event staff for a PR agency.',
  },
  bar: {
    heading: 'Bars and parties, London',
    text: 'Bar staff in Soho, and bar and waiting staff for private parties and Christmas drinks.',
  },
  waiting: {
    heading: 'Receptions and parties, London',
    text: 'Silver-service waiting for a luxury brand reception in Mayfair, and waiting staff for private parties at home.',
  },
  porter: {
    heading: 'Kitchen porter, London',
    text: 'A kitchen porter on a weekly rota in a film studio kitchen, working alongside the cooks we supply to a production caterer.',
  },
  exhibition: {
    heading: 'Trade show, ExCeL London',
    text: 'Stand hosts and front of house for international exhibitors at a trade show at ExCeL London.',
  },
  regular: {
    heading: 'A weekly rota, London',
    text: 'Cooks and a kitchen porter for a production caterer, every week, with the chefs and the porter on staggered start times.',
  },
} as const;

export type ServiceEvidenceKey = keyof typeof SERVICE_EVIDENCE;

export interface ServiceFaq {
  question: string;
  /** Trusted HTML; {{TOKENS}} filled. Two sentences at most. */
  answer: string;
  /** Shown only while the Premium rate is on (PRICING.premiumEnabled). */
  premiumOnly?: boolean;
}

export interface ServicePage {
  /** /hire/<slug> */
  slug: string;
  /** The page's name in the breadcrumb, and in links from other pages. */
  crumb: string;
  /** <title>: ends "| VERGO Staffing", 60 characters at most. */
  title: string;
  /** Meta description, 70 to 155 characters with its tokens filled. */
  description: string;
  h1: string;
  /** The opening: one or two sentences, what we supply and for whom. HTML. */
  intro: string;
  roles: ServiceRoleKey[];
  /** The service level the page's standard roles are priced at: weddings are Premium, as in the planner. Standard if absent. */
  level?: 'premium';
  /** Photos of our work (site/workPhotos.ts) in a strip under the hero. Captions say what the event was. */
  photos?: Array<{ name: string; alt: string; caption: string; position?: string }>;
  /**
   * Example teams by guest count, worked by the planner (site/exampleTeams.ts).
   * worked: the guest count whose sum is set out line by line, with its assumptions.
   * consultFrom: from this many guests, a conversation rather than a scenario.
   */
  examples?: { event: string; guests: number[]; worked?: number; consultFrom?: number };
  /** The body: a heading and one to three short paragraphs each. HTML, {{TOKENS}} filled. */
  sections: Array<{ heading: string; paragraphs: string[] }>;
  /** Real work this page can point to. Leave it out when there isn't any. */
  evidence?: ServiceEvidenceKey;
  /** Which reviews suit it (view.ts leadReview); general if absent. all: every one of them, in full. */
  review?: { topic: 'parties' | 'kitchen' | 'general'; nth?: number; all?: boolean };
  /** The heading over the roles and rates. "What’s included" if absent. */
  rolesHeading?: string;
  /** Which approved employment line the page carries (SITE_TERMS). Pages that sell chefs or cooks say the long one. */
  employment: 'short' | 'line';
  faqs: ServiceFaq[];
  /** Other service pages, by slug, linked in a closing sentence. */
  related: string[];
  /**
   * The main action. 'planner': Plan your event (homepage planner, pre-filled
   * with plannerQuery), then Book staff. 'regular': Talk to us about regular
   * staff (/message), then the planner. 'book': Book staff (/book), then regular staff.
   */
  cta: 'planner' | 'regular' | 'book';
  /** The planner's own query (planner.js stateFromQuery): need=bar, event=corporate. */
  plannerQuery: string;
  /** schema.org Service.serviceType */
  serviceType: string;
  /** Birmingham only where the page's own text says so. */
  areaServed: Array<'London' | 'Birmingham'>;
  /** A homepage "Recently on the Call Sheet" entry whose title matches links here. */
  recentWorkMatch?: RegExp;
  /** Facts waiting on the owner. Written into the page as HTML comments only. */
  confirm?: string[];
}

export const SERVICE_PAGES: ServicePage[] = [
  {
    slug: 'weddings',
    crumb: 'Weddings',
    title: 'Wedding Staff Hire London | VERGO Staffing',
    description: 'Waiting staff, bar staff and event managers for weddings in London and Birmingham. Example teams and prices for 30, 75 and 150 guests.',
    h1: 'Wedding staff',
    // Website brief (23 Dec 2026): 30, 75 and 150 guests lead; 250 and over is a conversation. An event manager from 100 guests, as the planner suggests.
    intro: 'Waiting staff and bartenders for your wedding, in London and Birmingham, with an event manager from 100 guests. From the first drinks to the last table cleared.',
    roles: ['waiting', 'bar', 'cocktail', 'manager', 'kp', 'chef', 'crew'],
    level: 'premium',
    examples: { event: 'wedding', guests: [30, 75, 150], worked: 75, consultFrom: 250 },
    // Our own photos from private parties, captioned as what they were: none is a wedding.
    photos: [
      { name: 'garden-dinner-table', alt: 'A long dinner table dressed with flowers in a garden, laid for a private party', caption: 'Dinner laid for a garden party', position: 'center 55%' },
      { name: 'private-party-waiter', alt: 'VERGO waiter serving food at a private party', caption: 'Food service, private party', position: 'center 25%' },
      { name: 'garden-long-tables', alt: 'Long trestle tables set out in a garden at dusk', caption: 'Long tables, garden party', position: 'center 60%' },
    ],
    sections: [
      {
        heading: 'The day, start to finish',
        paragraphs: [
          'Drinks and canapés after the ceremony, the meal, the bar and the clear-down. Tell us the running order and we’ll plan who’s needed when.',
          'Working with a caterer or a planner already? The team works to their service plan.',
        ],
      },
      {
        heading: 'One person in charge',
        paragraphs: [
          'An event manager runs the team and the timings, so nobody comes to you with questions. We suggest one from 100 guests.',
        ],
      },
    ],
    employment: 'line',
    faqs: [
      { question: 'How many staff does a wedding need?', answer: 'It depends on the guests, whether the meal is seated or a buffet, and the venue. The example teams above are a starting point, and we confirm yours in writing.' },
      { question: 'Why are weddings Premium?', answer: 'A wedding needs people with at least two years’ event experience.', premiumOnly: true },
      { question: 'What will they wear?', answer: 'Whatever your dress code says. We have no uniform, and there’s no uniform fee.' },
      { question: 'What if someone drops out?', answer: '{{NO_SHOW_PROMISE}}' },
    ],
    related: ['waiting-staff', 'bar-staff'],
    cta: 'planner',
    plannerQuery: 'event=wedding',
    serviceType: 'Wedding staff hire',
    areaServed: ['London', 'Birmingham'],
    confirm: ['Has VERGO staffed a wedding yet? The page makes no claim either way, and its photos are from private parties, captioned so. A line about a wedding, and a photo from one, would go here and on Our work.'],
  },
  {
    slug: 'production-catering',
    review: { topic: 'kitchen' },
    crumb: 'Production catering',
    title: 'Production Catering Staff London | VERGO Staffing',
    description: 'Cooks and kitchen porters for production caterers feeding cast and crew in London. Weekly rotas and staggered start times, every person briefed.',
    h1: 'Kitchen staff for production caterers',
    intro: 'We supply cooks and kitchen porters to production caterers feeding cast and crew. You run the kitchen and the menu; we fill the rota, week after week.',
    roles: ['chef', 'kp'],
    sections: [
      {
        heading: 'Built around your rota',
        paragraphs: [
          'Send us the week’s shifts and we staff them. Cooks and porters can start at different times, so the kitchen is covered from the first prep to the last clear-down.',
          'Early starts are part of the job. Hours worked between midnight and {{NIGHT_UNTIL}} carry the {{UPLIFT_PCT}}% night uplift; from {{NIGHT_UNTIL}} it’s the normal rate.',
        ],
      },
      {
        heading: 'Staff, not catering',
        paragraphs: [
          'We don’t cook for productions or run a catering operation. We supply people to the caterer who does, and they work to your head chef.',
          'Need porters for other kitchens too? See <a href="/hire/kitchen-porters">kitchen porters</a>.',
        ],
      },
    ],
    evidence: 'studioKitchen',
    employment: 'line',
    faqs: [
      { question: 'Can you supply the same people each week?', answer: 'We keep the same faces where we can, so the team knows your kitchen and the daily schedule.' },
      { question: 'Do you run the catering?', answer: 'No. We supply cooks and kitchen porters to caterers, and your team runs the menu, the kitchen and the client.' },
      { question: 'What do cooks and porters cost?', answer: 'Chefs and cooks are {{CHEF_RATE}}/hr per person. Kitchen porters are {{STANDARD_RATE}}/hr per person, with a {{MIN_HOURS_WORD}}-hour minimum.' },
      { question: 'Do early starts cost more?', answer: 'Only the hours before {{NIGHT_UNTIL}}, which carry the {{UPLIFT_PCT}}% night uplift. A shift from {{NIGHT_UNTIL}} onwards is charged at the normal rate.' },
    ],
    related: ['kitchen-porters', 'regular-staff'],
    cta: 'regular',
    plannerQuery: 'need=kitchen',
    serviceType: 'Production catering kitchen staffing',
    areaServed: ['London'],
    recentWorkMatch: /production catering/i,
  },
  {
    slug: 'corporate-events',
    crumb: 'Corporate events',
    title: 'Corporate Event Staff London | VERGO Staffing',
    description: 'Waiting staff, bartenders and hosts for receptions, launches, office parties and client dinners in London and Birmingham, briefed on your event.',
    h1: 'Staff for corporate events',
    intro: 'Waiting staff, bar staff and hosts for receptions, launches, office parties and client dinners. For event managers, PR and brand agencies, and the office manager who’s been handed the Christmas party.',
    roles: ['waiting', 'premium', 'bar', 'foh', 'runner'],
    sections: [
      {
        heading: 'Briefed on your event',
        paragraphs: [
          'Tell us the running order, the dress code and anything guests should hear from the team. Every person is chosen for the booking and briefed before they arrive.',
          'We have no uniform of our own. Staff wear your dress code, branded or not.',
        ],
      },
      {
        heading: 'One person to deal with',
        paragraphs: [
          'You deal with one person from the first message to the night itself. {{CONFIRMATION_PROMISE}}',
          'In London and <a href="/birmingham">Birmingham</a>. For the drinks, see <a href="/hire/bar-staff">bar staff</a>; for a seated dinner, <a href="/hire/waiting-staff">waiting staff</a>.',
        ],
      },
    ],
    evidence: 'corporate',
    employment: 'short',
    faqs: [
      { question: 'Can staff wear our branded clothing?', answer: 'Yes. We have no uniform, so the team wears what you ask, and there’s no uniform fee.' },
      { question: 'Can we have silver service for a client dinner?', answer: 'Yes. Ask for Premium staff, at {{PREMIUM_RATE}}/hr per person.', premiumOnly: true },
      { question: 'What if the event runs late?', answer: 'Time past the booked finish is billed in {{OVERRUN_MINUTES}}-minute blocks. Hours after midnight carry {{UPLIFT_PCT}}% more.' },
      { question: 'How does payment work?', answer: '{{PAYMENT_TERMS}} The cancellation terms are with the rates, above.' },
    ],
    related: ['bar-staff', 'waiting-staff'],
    cta: 'planner',
    plannerQuery: 'event=corporate',
    serviceType: 'Corporate event staffing',
    areaServed: ['London', 'Birmingham'],
  },
  {
    slug: 'bar-staff',
    review: { topic: 'parties' },
    crumb: 'Bar staff',
    title: 'Bar Staff & Bartender Hire London | VERGO Staffing',
    description: 'Bar staff and bartenders for private parties, receptions and events in London and Birmingham. Your drinks list, poured or made to spec.',
    h1: 'Bar staff and bartenders',
    intro: 'Bar staff for private parties, receptions and events across London and Birmingham. Your drinks list, poured or made to spec, and the bar set up, run and cleared.',
    roles: ['bar', 'cocktail', 'runner'],
    sections: [
      {
        heading: 'Your bar, run properly',
        paragraphs: [
          'Send us the drinks list, the bar layout and the times. The team sets up, serves and clears, and works to your venue’s rules on the night.',
          'Book the hours to cover set-up and clear-down as well as service. That’s when a bar gets built and broken down.',
        ],
      },
      {
        heading: 'Cocktails',
        paragraphs: [
          'For a cocktail-led bar, send the menu and the specs ahead, so the team arrives knowing them.',
        ],
      },
    ],
    evidence: 'bar',
    employment: 'short',
    faqs: [
      { question: 'How many bartenders do I need?', answer: 'It depends on the guest count, the drinks and how fast they’re made: a beer-and-wine bar and a cocktail menu need different teams. Tell us the plan and we’ll advise.' },
      { question: 'Can your bartenders make cocktails?', answer: 'Yes, to your menu and specs. For a cocktail-led bar, book cocktail specialists at {{PREMIUM_RATE}}/hr.', premiumOnly: true },
      { question: 'What does a bartender cost?', answer: '{{STANDARD_RATE}}/hr per person, with a {{MIN_HOURS_WORD}}-hour minimum. Hours after midnight carry {{UPLIFT_PCT}}% more.' },
      { question: 'What if someone drops out?', answer: '{{NO_SHOW_PROMISE}}' },
    ],
    related: ['waiting-staff', 'corporate-events'],
    cta: 'planner',
    plannerQuery: 'need=bar',
    serviceType: 'Bar staff hire',
    areaServed: ['London', 'Birmingham'],
    confirm: ['Do you ever supply the drinks, glassware or ice, or is it always the client’s or the venue’s? The page says only that the drinks list is theirs.'],
  },
  {
    slug: 'waiting-staff',
    review: { topic: 'parties', nth: 1 },
    crumb: 'Waiting staff',
    title: 'Waiting Staff Hire London | VERGO Staffing',
    description: 'Waiting staff for receptions, canapés, seated dinners and private parties in London and Birmingham. For private hosts, caterers and venues.',
    h1: 'Waiting staff',
    intro: 'Waiting staff for receptions, canapés, seated dinners and the clear-down afterwards. For private hosts, caterers and venues across London and Birmingham.',
    roles: ['waiting', 'premium', 'foh', 'runner'],
    sections: [
      {
        heading: 'For caterers and venues',
        paragraphs: [
          'If you’re the caterer, our staff work to your service plan and your head of service on the night. For the same team every week, see <a href="/hire/regular-staff">regular staff</a>.',
        ],
      },
      {
        heading: 'At home',
        paragraphs: [
          'For a dinner or a party at home, they serve the food, keep the drinks going and clear as they go. You get to spend the evening with your guests.',
        ],
      },
    ],
    evidence: 'waiting',
    employment: 'short',
    faqs: [
      { question: 'How many waiting staff do I need?', answer: 'It depends on the guests, the service style and the venue: canapés, a buffet and a plated dinner all need different numbers. Tell us the plan and we’ll advise.' },
      { question: 'Do you provide silver service?', answer: 'Yes. Ask for Premium staff, at {{PREMIUM_RATE}}/hr per person.', premiumOnly: true },
      { question: 'What will they wear?', answer: 'Whatever your dress code says. We have no uniform, and there’s no uniform fee.' },
      { question: 'What if someone drops out?', answer: '{{NO_SHOW_PROMISE}}' },
    ],
    related: ['bar-staff', 'corporate-events'],
    cta: 'planner',
    plannerQuery: 'need=waiting',
    serviceType: 'Waiting staff hire',
    areaServed: ['London', 'Birmingham'],
  },
  {
    slug: 'kitchen-porters',
    review: { topic: 'kitchen' },
    crumb: 'Kitchen porters',
    title: 'Kitchen Porter Hire London | VERGO Staffing',
    description: 'Kitchen porters for caterers, restaurants and event kitchens in London and Birmingham: the wash-up, the waste and the kitchen cleared down.',
    h1: 'Kitchen porters',
    intro: 'Kitchen porters for caterers, restaurants and event kitchens: the wash-up, the waste and the kitchen cleared down at the end. In London and Birmingham.',
    roles: ['kp', 'chef'],
    sections: [
      {
        heading: 'Book the whole kitchen day',
        paragraphs: [
          'At an event, book the porter from set-up to pack-down, not just service. That’s when most of the washing is.',
          'Tell us who they report to and what they’ll be washing, and we brief them before they arrive.',
        ],
      },
      {
        heading: 'One shift or every week',
        paragraphs: [
          'We send porters for a single event and on recurring rotas, including to a <a href="/hire/production-catering">production caterer</a>. For ongoing cover, see <a href="/hire/regular-staff">regular staff</a>.',
        ],
      },
    ],
    evidence: 'porter',
    employment: 'short',
    faqs: [
      { question: 'What does a kitchen porter cost?', answer: '{{STANDARD_RATE}}/hr per person, with a {{MIN_HOURS_WORD}}-hour minimum. Time past the booked finish is billed in {{OVERRUN_MINUTES}}-minute blocks.' },
      { question: 'Can I book a porter for one shift?', answer: 'Yes. Every booking has the same {{MIN_HOURS_WORD}}-hour minimum, whether it’s one shift or a weekly rota.' },
      { question: 'What should I tell you when I book?', answer: 'The kitchen address, the start and finish times, who they report to and what they’ll be washing. Any rules on kitchen clothing or footwear help too.' },
    ],
    related: ['production-catering', 'regular-staff'],
    cta: 'planner',
    plannerQuery: 'need=kitchen',
    serviceType: 'Kitchen porter hire',
    areaServed: ['London', 'Birmingham'],
  },
  {
    slug: 'regular-staff',
    review: { topic: 'kitchen' },
    crumb: 'Regular staff',
    title: 'Regular Hospitality Staff for Businesses | VERGO Staffing',
    description: 'Hospitality staff on a recurring rota for caterers, venues and hospitality businesses in London: waiting, bar, kitchen porters and cooks.',
    h1: 'Regular staff for your business',
    intro: 'Hospitality staff on a recurring rota, for caterers, venues and hospitality businesses that need people every week, not once. Waiting, bar, kitchen porters and cooks.',
    roles: ['waiting', 'bar', 'foh', 'kp', 'chef'],
    sections: [
      {
        heading: 'How it works',
        paragraphs: [
          'Tell us the shifts you need each week and we staff them. When the rota changes, tell us and we change the team to match.',
          'We keep the same faces where we can, so the people you get learn how your business works.',
        ],
      },
      {
        heading: 'Who it’s for',
        paragraphs: [
          'Caterers who need cooks, porters or front of house on top of their own team, and venues covering busy weeks. For a kitchen feeding a film or TV crew, see <a href="/hire/production-catering">production catering</a>.',
        ],
      },
    ],
    evidence: 'regular',
    employment: 'line',
    faqs: [
      { question: 'Will we get the same people each week?', answer: 'We keep the same faces where we can, so the team learns how you work. Ask for staff you liked by name.' },
      { question: 'How do we change the rota?', answer: 'Tell us what’s changed by message or phone. {{CONFIRMATION_PROMISE}}' },
      { question: 'How does payment work?', answer: 'Regular staffing is invoiced on the terms we agree with you in writing. The deposit in the rates above is for one-off events.' },
    ],
    related: ['production-catering', 'kitchen-porters', 'waiting-staff'],
    cta: 'regular',
    plannerQuery: 'need=right_team',
    serviceType: 'Recurring hospitality staffing',
    areaServed: ['London'],
    confirm: [
      'Is regular work charged at the public rate card shown here, or at an account rate? The page shows the public rates.',
      'Is there a contract or a minimum term for regular staff? The page says nothing about one.',
      'Do you take regular work in Birmingham? The page says London only.',
    ],
  },
  // Round 2 (owner's brief, 27 Dec 2026): private parties, exhibitions and baristas. The wording is the brief's.
  {
    slug: 'private-parties',
    crumb: 'Private parties',
    title: 'Private Party Staff London | VERGO Staffing',
    description: 'Waiting staff, bartenders and kitchen help for parties at home in London and Birmingham. They serve, pour and clear while you see your guests.',
    h1: 'Staff for private parties',
    intro: 'Waiting staff, bartenders and kitchen help for parties at home, in London and Birmingham. They serve, pour and clear, so you can spend the evening with your guests.',
    rolesHeading: 'Who we send',
    roles: ['waiting', 'bar', 'cocktail', 'kp', 'chef'],
    review: { topic: 'parties', all: true },
    photos: [
      { name: 'private-party-waiter', alt: 'VERGO waiter serving food at a private party', caption: 'Food service, private party', position: 'center 25%' },
      { name: 'bartender-shaker', alt: 'VERGO bartender holding a cocktail shaker at a party in a client’s home', caption: 'Cocktails, private party', position: 'center 25%' },
      { name: 'garden-dinner-table', alt: 'A long dinner table dressed with flowers in a garden, laid for a private party', caption: 'Dinner laid for a garden party', position: 'center 55%' },
    ],
    sections: [
      {
        heading: 'At your home',
        paragraphs: ['Tell us how the kitchen works, where the drinks will be and what you’d like the team to wear. They arrive briefed, set up before your guests come and clear down before they go.'],
      },
      {
        heading: 'Plans change',
        paragraphs: ['More guests, a later start, a different menu: tell us as soon as you know and we’ll adjust the team where we can.'],
      },
    ],
    employment: 'line',
    faqs: [
      { question: 'How many staff do I need?', answer: 'Tell the <a href="/?event=private_party#plan">planner</a> your guest numbers and it will suggest a team.' },
      { question: 'Do you bring the food, drink or glasses?', answer: 'We supply the staff. If you need glassware, ask us and we’ll quote for it.' },
      { question: 'What will they wear?', answer: 'Whatever you ask for. If you have no preference, smart black.' },
    ],
    related: ['waiting-staff', 'bar-staff'],
    cta: 'planner',
    plannerQuery: 'event=private_party',
    serviceType: 'Private party staff hire',
    areaServed: ['London', 'Birmingham'],
  },
  {
    slug: 'exhibitions',
    crumb: 'Exhibitions',
    title: 'Exhibition & Trade Show Staff London | VERGO Staffing',
    description: 'Stand hosts and front of house for exhibitors at trade shows in London and Birmingham, including the NEC. Each person is briefed before they arrive.',
    h1: 'Exhibition and trade show staff',
    intro: 'Stand hosts and front of house for exhibitors, in London and Birmingham.',
    rolesHeading: 'Who we send',
    roles: ['foh', 'runner', 'barista', 'waiting', 'crew'],
    photos: [
      { name: 'stand-host', alt: 'VERGO host welcoming a visitor to a trade show stand', caption: 'Front of house, trade show', position: 'center 35%' },
      { name: 'trade-show-team', alt: 'VERGO team in black suits at a trade show at ExCeL London', caption: 'Stand hosts, ExCeL London', position: 'center 45%' },
      { name: 'trade-show-host', alt: 'VERGO host talking with a visitor at a trade show stand', caption: 'Stand host, trade show', position: 'center 30%' },
    ],
    sections: [
      {
        heading: 'What they do',
        paragraphs: ['Welcome visitors to the stand, hand out material, take details, serve drinks and keep the stand tidy. You brief them on what you do; they start the conversation and bring in your sales team.'],
      },
      {
        heading: 'Before the show',
        paragraphs: ['Send us the stand number, the show hours, the dress code and what you’d like visitors to hear. Each person is briefed before they arrive.'],
      },
    ],
    evidence: 'exhibition',
    employment: 'short',
    faqs: [
      { question: 'Can we have the same people every day of the show?', answer: 'Ask when you book. We keep the same team where we can.' },
      { question: 'Can they wear our branded clothing?', answer: 'Yes. We have no uniform of our own.' },
      { question: 'Do you cover the NEC?', answer: 'Yes, we’re taking bookings in <a href="/birmingham">Birmingham</a>, including the NEC.' },
    ],
    related: ['corporate-events', 'baristas'],
    cta: 'planner',
    plannerQuery: 'event=exhibition',
    serviceType: 'Exhibition and trade show staffing',
    areaServed: ['London', 'Birmingham'],
  },
  {
    slug: 'baristas',
    crumb: 'Baristas',
    title: 'Barista Hire London | VERGO Staffing',
    description: 'Baristas for events, offices, exhibition stands and cafés that need cover, in London and Birmingham. Book one day, or regular cover on your rota.',
    h1: 'Baristas',
    intro: 'Baristas for events, offices, exhibition stands and cafés that need cover, in London and Birmingham.',
    roles: ['barista'],
    sections: [
      {
        heading: 'What they do',
        paragraphs: ['Espresso and filter coffee, served at the bar or the table, and the machine and station cleaned down at the end.'],
      },
      {
        heading: 'One day or every week',
        paragraphs: ['Book a barista for a single event, or send us your rota for <a href="/hire/regular-staff">regular cover</a>.'],
      },
      {
        heading: 'What we need from you',
        paragraphs: ['The machine, the coffee and the milk. Tell us which machine you have and your busiest hours, and we’ll brief the barista before they arrive.'],
      },
    ],
    employment: 'short',
    faqs: [
      { question: 'Do you bring a coffee machine?', answer: 'No, we supply the barista. If you need a machine, tell us and we’ll talk it through.' },
      { question: 'Can they work to our recipes?', answer: 'Yes. Send them with the booking.' },
    ],
    related: ['exhibitions', 'corporate-events'],
    cta: 'book',
    plannerQuery: 'need=right_team',
    serviceType: 'Barista hire',
    areaServed: ['London', 'Birmingham'],
  },
];

export function servicePath(page: ServicePage): string {
  return `/hire/${page.slug}`;
}

export function servicePageFor(pagePath: string): ServicePage | undefined {
  return SERVICE_PAGES.find((p) => servicePath(p) === pagePath);
}

/** The service page a homepage recent-work entry is about, by its title. */
export function serviceLinkForWork(title: string): string | null {
  const page = SERVICE_PAGES.find((p) => p.recentWorkMatch && p.recentWorkMatch.test(title));
  return page ? servicePath(page) : null;
}
