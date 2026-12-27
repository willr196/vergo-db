import crypto from 'node:crypto';
import path from 'node:path';
import { Eta } from 'eta';
import type { Response } from 'express';
import { PRICING, SITE_TERMS, BOOKING_TERMS, EARLY_BOOKING, formatRate, headlineRateText, nationalLivingWage } from '../config/pricing';
import { SITE, largeBookingLines, cancellationLine, cancellationParagraphs, paymentParagraphs, exampleBooking, newYearsEveExample, overrunLine, paymentLine, seniorRolesLine, siteTokens } from './content';
import { termsUpdatedLabel } from './termsVersion';
import { siteContent } from './store';
import type { PhotoContent, PromoContent, TestimonialContent } from './defaults';
import { londonToday, plannerConfig, plannerExamples } from '../config/planner-rules';
import { workPhoto } from './workPhotos';
import { exampleTeams } from './exampleTeams';
import { SERVICE_PAGES, SERVICE_ROLES, SERVICE_EVIDENCE, servicePageFor, servicePath, serviceLinkForWork } from './servicePages';
import { OUR_WORK_PATH, THEMED_ROLE, WORK_PAGES, fallbackEvidence, workFor, workPageFor, workPageForEntry, workPagePath } from './workPages';
import { TRAINING_INDEX, TRAINING_PATH } from '../config/training';
import { STAFF_ROLES } from '../config/staffRoles';

/**
 * Server-rendered public pages (Eta). Templates live in apps/api/views/:
 *   layouts/base.eta  the <head>, header, <main> and footer every page shares
 *   partials/*.eta    the shared blocks (header, footer, rates, guarantees, cta...)
 *   pages/*.eta       one per page, holding only what that page says
 *
 * The same partials also fill the <!--#marker--> comments in the pages still
 * served from public/*.html (see partials.ts), so a migrated page and one not
 * yet migrated can never show two versions of the header or the rate block.
 */

export type PartialAttrs = Record<string, string>;
export interface PageContext {
  /** Clean URL of the page being served: "/", "/hire/weddings", "/blog/..." */
  path: string;
}

const VIEWS_DIR = path.join(process.cwd(), 'views');

const eta = new Eta({
  views: VIEWS_DIR,
  // Templates are read once in production; in dev an edit shows on the next request.
  cache: process.env.NODE_ENV === 'production',
  // The site's escaper, which leaves apostrophes alone: copy is full of them,
  // and the consistency test compares served text with config byte for byte.
  escapeFunction: esc,
});

export function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** JSON for a <script type="application/ld+json"> block. "<" is escaped so no value can close the tag. */
export function jsonLdString(data: unknown): string {
  return JSON.stringify(data, null, 2).replace(/</g, '\\u003c');
}

/* ------------------------------------------------------------- shared data */

/**
 * The header: its links and the Book staff button (header.eta), nothing
 * folded away in a dropdown. While a season is live its page joins the header
 * (seasonState().header).
 */
interface NavItem {
  href: string;
  label: string;
  match: (p: string) => boolean;
}

const WEDDINGS_PATH = '/hire/weddings';

const NAV: NavItem[] = [
  { href: '/hire', label: 'Services', match: (p: string) => p === '/hire' || (p.startsWith('/hire/') && p !== WEDDINGS_PATH) || p === '/birmingham' },
  { href: WEDDINGS_PATH, label: 'Weddings', match: (p: string) => p === WEDDINGS_PATH },
  // /our-work and a page for each kind of work (site/workPages.ts).
  { href: OUR_WORK_PATH, label: 'Our work', match: (p: string) => p === OUR_WORK_PATH || p.startsWith(OUR_WORK_PATH + '/') },
  { href: '/hire#rate', label: 'Prices', match: () => false },
  { href: '/about', label: 'About', match: (p: string) => p === '/about' },
  { href: '/work', label: 'Work for us', match: (p: string) => p === '/work' || p.startsWith('/work/') || p === '/staff' || p.startsWith('/staff/') },
];

/** The homepage's recent-work section shows from this many published entries. */
export const MIN_RECENT_WORK = 2;

/** The header links for a page, with the live season's page second. */
function navFor(pagePath: string) {
  const items = NAV
    .map((item) => ({ href: item.href, label: item.label, seasonal: false, current: item.match(pagePath) }));
  const season = seasonState().header;
  if (season) {
    items.splice(1, 0, { href: season.href, label: season.navLabel, seasonal: true, current: pagePath === season.href });
  }
  return items;
}

/** Pages that don't sell a booking, so the seasonal banner stays off them. */
function bannerAllowed(pagePath: string): boolean {
  if (pagePath === '/work' || pagePath.startsWith('/work/')) return false;
  if (['/terms', '/privacy', '/legal'].includes(pagePath)) return false;
  if (pagePath === '/blog' || pagePath.startsWith('/blog/')) return false;
  return true;
}

/** What you don't pay and how you can change your mind come first, then what adds to the bill. Nothing is left out. */
function rateTerms(): string[] {
  return [
    'No booking or uniform fees',
    cancellationLine(),
    `${PRICING.minimumChargeHours}-hour minimum`,
    overrunLine(),
    `+${Math.round((PRICING.afterMidnightMultiplier - 1) * 100)}% after midnight`,
    seniorRolesLine(),
    paymentLine(),
    EARLY_BOOKING.line,
    ...(SITE_TERMS.travel ? [`Travel: ${SITE_TERMS.travel}`] : []),
    ...(largeBookingLines() ? [largeBookingLines()!.payment, largeBookingLines()!.cancellation] : []),
  ];
}

/** Which reviews a page can show (Admin > Site content > Reviews, "Suits ..."). */
export type ReviewTopic = 'parties' | 'kitchen' | 'general';
interface PageReview { line: string; name: string; context: string; stars: number | null }

/** The reviews that suit a page, in the admin's order, in full. None ticked for it: the general ones, then the homepage's. */
export function reviewsFor(reviews: TestimonialContent[], topic: ReviewTopic): PageReview[] {
  const suits = { parties: (t: TestimonialContent) => t.forParties, kitchen: (t: TestimonialContent) => t.forKitchen, general: (t: TestimonialContent) => t.forGeneral };
  const found = [reviews.filter(suits[topic]), reviews.filter(suits.general), reviews.filter((t) => t.showOnHome)].find((l) => l.length) || [];
  return found.map((r) => ({ line: r.quote.replace(/^[“"]|[”"]$/g, ''), name: r.name, context: r.context, stars: r.stars || null }));
}

/**
 * The line of praise shown beside a decision (/book, the service and work pages): the page's
 * review, its first sentence only, and only if that's short. nth picks between several that
 * suit, so two neighbouring pages needn't quote the same client.
 */
export function leadReview(reviews: TestimonialContent[], topic: ReviewTopic = 'general', nth = 0): PageReview | null {
  const suited = reviewsFor(reviews, topic);
  const review = suited[nth % (suited.length || 1)];
  if (!review) return null;
  const line = review.line.split(/(?<=[.!?])\s+/)[0];
  return line && line.length <= 120 ? { ...review, line } : null;
}

/** Stored HTML (an FAQ answer with a link) as the plain text structured data wants. */
export function plainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&ldquo;/g, '“')
    .replace(/&rdquo;/g, '”')
    .replace(/&lsquo;/g, '‘')
    .replace(/&rsquo;/g, '’')
    .replace(/&ndash;/g, '–')
    .replace(/&mdash;/g, '—')
    .replace(/&pound;/g, '£')
    .replace(/&hellip;/g, '…')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Fills {{TOKENS}} in stored text (FAQ answers, promo lines). Unknown tokens stay, for the consistency test to find. */
export function fillTokens(text: string, tokens: Record<string, string> = siteTokens()): string {
  return text.replace(/{{([A-Z0-9_]+)}}/g, (match, key: string) => (key in tokens ? tokens[key] : match));
}

/* ------------------------------------------------------------ breadcrumbs */

const ORIGIN = 'https://vergoltd.com';

/** What a parent section is called in a breadcrumb trail. */
const SECTION_NAMES: Record<string, string> = {
  // The header calls /hire Services, so the trail does too.
  '/hire': 'Services',
  '/work': 'Work for us',
  '/our-work': 'Our work',
  '/blog': 'Blog',
};

/**
 * BreadcrumbList for a page, Home down to the page itself. The page's own
 * name is its title without the "| VERGO Staffing" suffix. The base layout
 * adds this to every indexable page below the homepage that doesn't carry
 * its own trail.
 */
export function breadcrumbJsonLd(pagePath: string, title: string) {
  const parts = pagePath.split('/').filter(Boolean);
  const crumbs = [{ name: 'Home', path: '/' }];
  parts.slice(0, -1).forEach((_, i) => {
    const p = '/' + parts.slice(0, i + 1).join('/');
    if (SECTION_NAMES[p]) crumbs.push({ name: SECTION_NAMES[p], path: p });
  });
  crumbs.push({ name: title.replace(/\s*\|\s*VERGO Staffing$/, ''), path: pagePath });
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: ORIGIN + c.path })),
  };
}

/** "96 Sulivan Court, London, SW6 3DB" as a schema.org PostalAddress (street, town, postcode). */
export function postalAddress(text: string) {
  const parts = text.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length < 3) return undefined;
  return {
    '@type': 'PostalAddress',
    streetAddress: parts.slice(0, -2).join(', '),
    addressLocality: parts[parts.length - 2],
    postalCode: parts[parts.length - 1],
    addressCountry: 'GB',
  };
}

/* ---------------------------------------------------------------- seasons */

export interface SeasonState {
  /** Offers for the banner, soonest-ending first. */
  banner: PromoContent[];
  /** The one season in the header (and the homepage section), if any. */
  header: PromoContent | null;
}

/**
 * Which seasonal offers are live, decided on the server from the stored
 * promo dates (Europe/London days, stored as instants). The soonest-ending
 * season goes first.
 */
export function seasonState(now: Date = new Date()): SeasonState {
  const live = (from: Date, to: Date) => from.getTime() <= now.getTime() && now.getTime() <= to.getTime();
  const promos = [...siteContent().promos].sort((a, b) => a.endsAt.getTime() - b.endsAt.getTime());
  return {
    banner: promos.filter((p) => live(p.startsAt, p.endsAt)),
    // A promo with no header label is a banner only.
    header: promos.find((p) => p.navLabel && live(p.navStartsAt || p.startsAt, p.navEndsAt || p.endsAt)) || null,
  };
}

export interface EventSeason {
  /** False once the promo's page date (or its end date) has passed. */
  inSeason: boolean;
  /** The season the page is selling: this one in season, next year's after. */
  year: number;
  /** "Christmas", from the promo's header label. */
  label: string;
  /** In season: the promo's dates line. Out of season: "Now booking Christmas 2027." */
  line: string | null;
}

function londonYear(date: Date): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric' }).format(date));
}

/**
 * Where an event page stands, from the published promo with the same key.
 * Out of season the page stays up, as it ranks in search all year, and says
 * it's booking next year's. With no published promo (deleted, or unpublished
 * to take the banner down) the page shows as it is, with no dates line.
 */
export function eventSeason(key: string, fallbackLabel: string, now: Date = new Date()): EventSeason {
  const promo = siteContent().promos.find((p) => p.key === key);
  if (!promo) return { inSeason: true, year: londonYear(now), label: fallbackLabel, line: null };
  const until = promo.pageUntil || promo.endsAt;
  const label = promo.navLabel || fallbackLabel;
  if (now.getTime() <= until.getTime()) {
    return { inSeason: true, year: londonYear(until), label, line: promo.pageLine ? fillTokens(promo.pageLine) : null };
  }
  const year = Math.max(londonYear(until) + 1, londonYear(now));
  return { inSeason: false, year, label, line: `Now booking ${label} ${year}.` };
}

/**
 * {{SEASON_LINE_CHRISTMAS}} and so on, one per promo: its event page's dates
 * line, or "Now booking Christmas 2027." once the season has passed. For FAQ
 * answers, which would otherwise keep last season's dates all year.
 */
export function seasonLineTokens(now: Date = new Date()): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of siteContent().promos) {
    out[`SEASON_LINE_${p.key.toUpperCase().replace(/-/g, '_')}`] = eventSeason(p.key, p.navLabel, now).line || '';
  }
  return out;
}

/** Changes whenever what the season pieces show changes; part of the rendered-page cache key. */
export function seasonSignature(now: Date = new Date()): string {
  const s = seasonState(now);
  // The worker pay line on /work moves with the living wage each April.
  return s.banner.map((p) => p.key).join('+') + '|' + (s.header ? s.header.key : '') + '|' + nationalLivingWage();
}

/** src and srcset for a stored photo. "{w}" in the path stands for each width in variants. */
export function photoSources(photo: PhotoContent): { src: string; srcset: string } {
  if (!photo.variants.length || !photo.path.includes('{w}')) return { src: photo.path, srcset: '' };
  return {
    src: photo.path.replace('{w}', String(photo.variants[0])),
    srcset: photo.variants.map((w) => `${photo.path.replace('{w}', String(w))} ${w}w`).join(', '),
  };
}

/** The partials a marker or a template can ask for, by name. */
const BLOCKS: Record<string, string> = {
  head: 'head',
  header: 'header',
  footer: 'footer',
  rates: 'rate-block',
  guarantees: 'guarantee-block',
  'working-with-us': 'working-with-us',
  cta: 'cta',
  'service-level': 'service-level',
  testimonials: 'testimonials',
  'recent-work': 'recent-work',
  'trust-strip': 'trust-strip',
  'legal-ico': 'legal-ico',
  'legal-insurers': 'legal-insurers',
  'season-feature': 'season-feature',
  'open-shifts': 'open-shifts',
};

type BlockFn = (attrs?: PartialAttrs) => string;

/** Everything a template or partial can read, for the page at ctx.path. */
export function pageData(ctx: PageContext) {
  const content = siteContent();
  const tokens = { ...siteTokens(), ...seasonLineTokens() };
  const data: Record<string, unknown> = {
    path: ctx.path,
    trainingCourse: TRAINING_INDEX.find((c) => c.path === ctx.path) ?? null,
    site: SITE,
    pricing: PRICING,
    terms: SITE_TERMS,
    /** Sections 3 and 4 of the Terms, and when they last changed. */
    paymentText: paymentParagraphs(),
    cancellationText: cancellationParagraphs(),
    termsUpdated: termsUpdatedLabel(),
    balanceDaysBefore: BOOKING_TERMS.balanceDaysBefore,
    t: tokens,
    fmt: formatRate,
    headlineRateText: headlineRateText(),
    rateTerms: rateTerms(),
    exampleBooking: exampleBooking(),
    exampleTeams,
    staffRoles: STAFF_ROLES,
    newYearsEveExample: newYearsEveExample(),
    /** The review that suits this page: its first line, or (reviewsFor) all of them in full. */
    leadReview: (topic?: ReviewTopic, nth?: number) => leadReview(content.testimonials, topic, nth),
    reviewsFor: (topic: ReviewTopic) => reviewsFor(content.testimonials, topic),
    proof: {
      testimonials: content.testimonials,
      recentWork: content.recentWork,
    },
    /** A page's FAQs, tokens filled. pageKey is the path without its leading slash. */
    faqs: (pageKey: string) =>
      (content.faqs[pageKey] || []).map((f) => ({ question: fillTokens(f.question, tokens), answer: fillTokens(f.answer, tokens) })),
    /** FAQPage structured data from the same FAQs the page shows, answers as plain text. */
    faqJsonLd: (pageKey: string) => ({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: (content.faqs[pageKey] || []).map((f) => ({
        '@type': 'Question',
        name: plainText(fillTokens(f.question, tokens)),
        acceptedAnswer: { '@type': 'Answer', text: plainText(fillTokens(f.answer, tokens)) },
      })),
    }),
    /** Published photos carrying a tag, in order. */
    photos: (tag: string) => content.photos.filter((ph) => ph.tags.includes(tag)),
    fillTokens: (text: string) => fillTokens(text, tokens),
    nav: navFor(ctx.path),
    bannerAllowed: bannerAllowed(ctx.path),
    season: seasonState(),
    /** The event planner's options and rules (config/planner-rules.ts), for the server-rendered sentence, with today's examples. */
    planner: plannerConfig(plannerExamples(londonToday(), seasonState().banner.map((p) => p.key))),
    minRecentWork: MIN_RECENT_WORK,
    /** An event page's season: it.eventSeason('christmas', 'Christmas'). */
    eventSeason: (key: string, label: string) => eventSeason(key, label),
    /** Open shifts for /work, formatted: "Sat 4 Oct", "£13.50/hr". */
    shifts: () =>
      content.openShifts.map((s) => ({
        role: s.role,
        date: s.date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/London' }),
        area: s.area,
        pay: `${formatRate(s.payRate)}${s.payType === 'HOURLY' ? '/hr' : s.payType === 'DAILY' ? ' a day' : ' for the shift'}`,
      })),
    photoSources,
    /** A photo of our work by name (site/workPhotos.ts), for partials/work-photo.eta. */
    workPhoto,
    esc,
    jsonLdString,
    breadcrumbJsonLd,
    postalAddress,
    /** The service page at this path (site/servicePages.ts), for views/pages/service.eta. */
    service: servicePageFor(ctx.path),
    serviceRoles: SERVICE_ROLES,
    serviceEvidence: SERVICE_EVIDENCE,
    /** A service page by slug, with its URL: for the related-pages line. */
    serviceBySlug: (slug: string) => {
      const page = SERVICE_PAGES.find((x) => x.slug === slug);
      return page ? { crumb: page.crumb, href: servicePath(page) } : null;
    },
    /** The service page a homepage recent-work entry is about, if any. */
    serviceLinkForWork,
    /** /our-work and its pages (site/workPages.ts). */
    workPages: WORK_PAGES.map((page) => ({ ...page, href: workPagePath(page) })),
    workPage: workPageFor(ctx.path),
    themedRole: THEMED_ROLE,
    /** The Recent work entries a work page shows, or its fallback when none match. */
    workFor: (page: (typeof WORK_PAGES)[number]) => workFor(page, content.recentWork),
    fallbackEvidence,
    /** The work page a Recent work entry belongs on, as a link. */
    workLinkFor: (entry: { title: string; detail: string }) => {
      const page = workPageForEntry(entry);
      return page ? workPagePath(page) : null;
    },
  };
  const blocks: Record<string, BlockFn> = {};
  for (const [name, file] of Object.entries(BLOCKS)) {
    blocks[name] = (attrs = {}) => eta.render(`/partials/${file}`, { ...data, attrs }).trim();
  }
  data.blocks = blocks;
  return data as typeof data & { blocks: Record<string, BlockFn> };
}

/** Every block name a marker or template can use. */
export const BLOCK_NAMES = Object.keys(BLOCKS);

/** One shared block, as the <!--#marker--> renderer asks for it. */
export function renderBlock(name: string, attrs: PartialAttrs, ctx: PageContext): string | null {
  if (!BLOCKS[name]) return null;
  return pageData(ctx).blocks[name](attrs);
}

/* ------------------------------------------------------------ page routes */

/** A page rendered from views/pages/<view>.eta, served at `path`. */
export interface ViewRoute {
  path: string;
  view: string;
}

/**
 * Every page that has moved from public/*.html to a template. Order doesn't
 * matter; paths are exact. A page listed here must have its .html deleted, or
 * the old file would still answer at /<page>.html.
 */
export const VIEW_ROUTES: ViewRoute[] = [
  { path: '/terms', view: 'terms' },
  { path: '/privacy', view: 'privacy' },
  { path: '/legal', view: 'legal' },
  { path: '/about', view: 'about' },
  { path: '/work', view: 'work' },
  { path: OUR_WORK_PATH, view: 'our-work' },
  // The kinds of work, /our-work/<slug>, one template drawn from site/workPages.ts.
  ...WORK_PAGES.map((page) => ({ path: workPagePath(page), view: 'our-work-category' })),
  { path: '/links', view: 'links' },
  { path: '/hire', view: 'hire' },
  { path: '/birmingham', view: 'birmingham' },
  { path: '/special-events/christmas', view: 'special-events/christmas' },
  { path: '/special-events/new-years-eve', view: 'special-events/new-years-eve' },
  // The service pages, /hire/<slug>, one template drawn from site/servicePages.ts.
  ...SERVICE_PAGES.map((page) => ({ path: servicePath(page), view: 'service' })),
  { path: '/', view: 'index' },
  // A Call Sheet, rebuilt in the browser from its #v1... link. noindex, not in the sitemap.
  { path: '/plan', view: 'plan' },
  // The one booking form every button leads to. noindex, not in the sitemap.
  { path: '/book', view: 'book' },
  // The message box: one field to our inbox. noindex, not in the sitemap.
  { path: '/message', view: 'message' },
  { path: '/work/apply', view: 'work/apply' },
  // Staff logins (session auth through /api/v1/user). noindex, not in the sitemap.
  { path: '/staff', view: 'staff/index' },
  { path: '/staff/jobs', view: 'staff/jobs' },
  { path: '/staff/shifts', view: 'staff/shifts' },
  { path: '/staff/applications', view: 'staff/applications' },
  { path: '/staff/availability', view: 'staff/availability' },
  { path: '/staff/documents', view: 'staff/documents' },
  { path: '/staff/profile', view: 'staff/profile' },
  // Staff training: the courses, and each course (config/training.ts) in one template.
  { path: TRAINING_PATH, view: 'staff/training' },
  ...TRAINING_INDEX.map((c) => ({ path: c.path, view: 'staff/training-course' })),
  { path: '/staff/login', view: 'staff/login' },
  { path: '/staff/login-link', view: 'staff/login-link' },
  { path: '/staff/forgot-password', view: 'staff/forgot-password' },
  { path: '/staff/set-password', view: 'staff/set-password' },
];

export function viewRouteFor(pagePath: string): ViewRoute | undefined {
  return VIEW_ROUTES.find((r) => r.path === pagePath);
}

/** A page as HTML, before asset stamping. Also what the tests read. */
export function renderView(view: string, ctx: PageContext, extra: Record<string, unknown> = {}): string {
  return eta.render(`/pages/${view}`, { ...pageData(ctx), ...extra });
}

/* -------------------------------------------------------------------- CSP */

const INLINE_SCRIPT = /<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/gi;

/** sha256 sources for every inline script in a rendered page. */
export function inlineScriptHashes(html: string): string[] {
  const hashes = new Set<string>();
  for (const match of html.matchAll(INLINE_SCRIPT)) {
    const body = match[1];
    if (!body.trim()) continue;
    hashes.add(`'sha256-${crypto.createHash('sha256').update(body, 'utf8').digest('base64')}'`);
  }
  return [...hashes];
}

/**
 * Adds a rendered page's own inline-script hashes to the CSP helmet already
 * set. The boot-time list only covers pages on disk; a template's JSON-LD can
 * carry database content, so it is hashed as it is sent. Hashes rather than a
 * nonce, because the page is cached by the CDN and a hash stays true for every
 * copy of the same bytes.
 */
export function withPageScriptHashes(res: Response, html: string): void {
  const csp = res.getHeader('Content-Security-Policy');
  const hashes = inlineScriptHashes(html);
  if (typeof csp !== 'string' || !hashes.length) return;
  res.setHeader('Content-Security-Policy', csp.replace(/script-src ([^;]*)/, (_m, list: string) => `script-src ${list} ${hashes.join(' ')}`));
}
