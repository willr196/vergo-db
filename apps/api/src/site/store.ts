import { AsyncLocalStorage } from 'node:async_hooks';
import type { Faq, Rate, SeasonalPromo } from '@prisma/client';
import { prisma } from '../prisma';
import {
  defaultFaqs,
  defaultPhotos,
  defaultPromos,
  defaultRecentWork,
  defaultTestimonials,
  FaqContent,
  HomeLine,
  PhotoContent,
  PromoContent,
  RecentWorkContent,
  TestimonialContent,
} from './defaults';
import { applySettings, defaultSettings, parseSettings, SiteSettings } from './settings';
import { applyRates, defaultRates, RateContent, RateCategory, RateUnit, RateVisibility } from './rates';

/**
 * The public site's editable content, held in memory. Pages read it
 * synchronously and never wait on the database:
 *   - at boot it is the built-in defaults (today's site, word for word), and
 *     the server holds off listening until the database copy is in, for up
 *     to 5 seconds (startContentRefresh), so a new machine's first visitors
 *     don't get the defaults;
 *   - refreshContent() replaces it with the database copy: at boot, straight
 *     after an admin save, and when a page reads a copy over 10 minutes old
 *     (that read gets the old copy; the reload runs behind it). No timer, so
 *     with no visitors nothing queries and Neon can scale to zero. A 60-second
 *     timer on two machines used up the free compute in October 2026. The
 *     10-minute read is for a second machine, which an admin save on the
 *     first never reaches, and for the open shifts on /work;
 *   - a caller waits at most 500ms for a reload, but a slow reload still goes
 *     in when it arrives, unless a later one got there first. Until November
 *     2026 a reload over 500ms was thrown away. A new machine's first
 *     connections and a database waking from sleep both take longer than
 *     that, so after a deploy the site kept the defaults until a reload
 *     happened to find the database awake;
 *   - if the database is down, the last good copy stays, and a visit a minute
 *     later tries again.
 *
 * Logs go to the console, not services/logger: this module is loaded by the
 * page renderer, and the logger starts a worker thread in development.
 *
 * Until prisma/seed-site-content.ts has run (it sets the "contentSeeded"
 * marker), the defaults stay in force even when the database answers, so an
 * empty content table can never blank a section of the live site.
 */

/** An open shift for the list on /work: what, when, where and the pay. */
export interface ShiftSummary {
  role: string;
  title: string;
  date: Date;
  area: string;
  payRate: number;
  payType: 'HOURLY' | 'DAILY' | 'FIXED';
}

export interface ContentDates {
  settings?: Date;
  testimonials?: Date;
  recentWork?: Date;
  photos?: Date;
  promos?: Date;
  /** By pageKey */
  faqs: Record<string, Date>;
}

export interface SiteContent {
  settings: SiteSettings;
  /** The rate card, every row (inactive and quote-only too), in order. */
  rates: RateContent[];
  testimonials: TestimonialContent[];
  recentWork: RecentWorkContent[];
  photos: PhotoContent[];
  faqs: Record<string, FaqContent[]>;
  promos: PromoContent[];
  /**
   * When each kind of content last changed in the database, published or not
   * (unpublishing is a change too). Drives the sitemap's lastmod. Empty on
   * the built-in defaults.
   */
  updated: ContentDates;
  /** Up to five upcoming open shifts from the job board, soonest first. */
  openShifts: ShiftSummary[];
  /** Where this copy came from, for the admin and the logs. */
  source: 'defaults' | 'database';
  loadedAt: Date;
}

export const SEEDED_MARKER = 'contentSeeded';
/** How long a caller (an admin save) waits for a reload. The reload itself carries on. */
const WAIT_MS = 500;
/** How long a new machine waits for its first copy before it takes visitors. */
const BOOT_WAIT_MS = 5_000;
const REFRESH_MS = 10 * 60_000;
/** After a failed reload, how soon a visit may try again. */
const RETRY_MS = 60_000;

function defaults(): SiteContent {
  return {
    settings: defaultSettings(),
    rates: defaultRates(),
    testimonials: defaultTestimonials(),
    recentWork: defaultRecentWork(),
    photos: defaultPhotos(),
    faqs: defaultFaqs(),
    promos: defaultPromos(),
    updated: { faqs: {} },
    openShifts: [],
    source: 'defaults',
    loadedAt: new Date(),
  };
}

let current: SiteContent = defaults();
applySettings(current.settings);
applyRates(current.rates);

/** When the latest reload started. */
let lastRefresh = 0;
/** Reloads are numbered as they start: the newest started... */
let started = 0;
/** ...the newest whose copy went in (or that a reset superseded)... */
let applied = 0;
/** ...and the newest to finish, and whether it failed. */
let settled = 0;
let lastFailed = false;

const listeners: Array<() => void> = [];

/** Runs after every change of content, e.g. to clear rendered-page caches. */
export function onContentChange(fn: () => void): void {
  listeners.push(fn);
}

/**
 * The built-in content (today's site, word for word), for a render to fall
 * back on if the live copy breaks it. Rates and terms stay as PRICING holds
 * them: only the editable blocks (FAQs, reviews, promos...) are swapped.
 */
export function builtInContent(): SiteContent {
  return { ...defaults(), settings: current.settings, rates: current.rates };
}

/** Set only while an admin preview renders: the content with drafts laid over it. */
const previewContent = new AsyncLocalStorage<SiteContent>();

/** Renders with this content in place of the live copy, for this call only (admin previews). */
export function withContent<T>(content: SiteContent, fn: () => T): T {
  return previewContent.run(content, fn);
}

export function siteContent(): SiteContent {
  const preview = previewContent.getStore();
  if (preview) return preview;
  if (process.env.NODE_ENV !== 'test' && Date.now() >= nextReloadAt()) void refreshContent();
  return current;
}

/** When a page read next starts a reload: 10 minutes after the last one began, or a minute if it failed. */
export function nextReloadAt(): number {
  return lastRefresh + (lastFailed ? RETRY_MS : REFRESH_MS);
}

function setContent(next: SiteContent): void {
  current = next;
  applySettings(next.settings);
  applyRates(next.rates);
  for (const fn of listeners) {
    try {
      fn();
    } catch (err) {
      console.error('[SITE-CONTENT] change listener failed', err);
    }
  }
}

/** Whether the promise settles within ms. It carries on either way. */
function settlesWithin(promise: Promise<void>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    void promise.then(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

async function loadFromDatabase(): Promise<SiteContent | null> {
  const [settingRows, rates, testimonials, recentWork, photos, faqs, promos] = await Promise.all([
    prisma.siteSetting.findMany(),
    prisma.rate.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
    prisma.testimonial.findMany({ where: { published: true }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] }),
    prisma.recentWork.findMany({ where: { published: true }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] }),
    prisma.galleryPhoto.findMany({ where: { published: true }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] }),
    prisma.faq.findMany({ where: { published: true }, orderBy: [{ pageKey: 'asc' }, { order: 'asc' }, { createdAt: 'asc' }] }),
    prisma.seasonalPromo.findMany({ where: { published: true }, orderBy: { startsAt: 'asc' } }),
  ]);

  if (!settingRows.some((row) => row.key === SEEDED_MARKER)) return null;

  const [t, w, ph, pr, faqDates] = await Promise.all([
    prisma.testimonial.aggregate({ _max: { updatedAt: true } }),
    prisma.recentWork.aggregate({ _max: { updatedAt: true } }),
    prisma.galleryPhoto.aggregate({ _max: { updatedAt: true } }),
    prisma.seasonalPromo.aggregate({ _max: { updatedAt: true } }),
    prisma.faq.groupBy({ by: ['pageKey'], _max: { updatedAt: true } }),
  ]);
  // A rate change dates the pages the same way a settings change does.
  const settingsDates = [
    ...settingRows.filter((r) => r.key !== SEEDED_MARKER).map((r) => r.updatedAt.getTime()),
    ...rates.map((r) => r.updatedAt.getTime()),
  ];
  const updated: ContentDates = {
    settings: settingsDates.length ? new Date(Math.max(...settingsDates)) : undefined,
    testimonials: t._max.updatedAt || undefined,
    recentWork: w._max.updatedAt || undefined,
    photos: ph._max.updatedAt || undefined,
    promos: pr._max.updatedAt || undefined,
    faqs: Object.fromEntries(faqDates.filter((f) => f._max.updatedAt).map((f) => [f.pageKey, f._max.updatedAt as Date])),
  };

  return {
    settings: parseSettings(settingRows),
    // An empty table (imported before the rate card had rows) keeps today's card.
    rates: rates.length ? rates.map(rateContent) : defaultRates(),
    testimonials: testimonials.map((t) => ({
      quote: t.quote,
      name: t.name,
      context: t.context,
      source: t.source,
      url: t.url,
      stars: t.stars,
      showOnHome: t.showOnHome,
      showOnHire: t.showOnHire,
      forParties: t.forParties,
      forKitchen: t.forKitchen,
      forGeneral: t.forGeneral,
    })),
    recentWork: recentWork.map((w) => ({
      title: w.title,
      detail: w.detail,
      scale: w.scale,
      image: w.imageSrc ? { src: w.imageSrc, alt: w.imageAlt || '', position: w.imagePosition } : null,
    })),
    photos: photos.map((p) => ({
      path: p.path,
      variants: p.variants,
      alt: p.alt,
      caption: p.caption,
      tags: p.tags,
      width: p.width,
      height: p.height,
    })),
    faqs: faqsByPage(faqs),
    promos: promoContents(promos),
    updated,
    openShifts: [],
    source: 'database',
    loadedAt: new Date(),
  };
}

/**
 * The next five open shifts VERGO is staffing itself (INTERNAL jobs, not
 * listings posted for others), with a date and a pay rate. Loaded on every
 * refresh whether or not the site content has been seeded: this is the job
 * board's data, not site content.
 */
async function loadOpenShifts(): Promise<ShiftSummary[]> {
  const startOfToday = new Date();
  startOfToday.setUTCHours(0, 0, 0, 0);
  const jobs = await prisma.job.findMany({
    where: { status: 'OPEN', type: 'INTERNAL', eventDate: { gte: startOfToday }, payRate: { not: null } },
    orderBy: [{ eventDate: 'asc' }, { createdAt: 'asc' }],
    take: 5,
    select: { title: true, location: true, eventDate: true, payRate: true, payType: true, role: { select: { name: true } } },
  });
  return jobs.map((j) => ({
    role: j.role.name,
    title: j.title,
    date: j.eventDate as Date,
    area: j.location,
    payRate: Number(j.payRate),
    payType: j.payType,
  }));
}

function rateContent(r: Rate): RateContent {
  return {
    id: r.id,
    key: r.key,
    label: r.label,
    amountPence: r.amountPence,
    unit: r.unit as RateUnit,
    category: r.category as RateCategory,
    visibility: r.visibility as RateVisibility,
    active: r.active,
    sortOrder: r.sortOrder,
  };
}

/** Published FAQ rows, in order, as each page's list. */
export function faqsByPage(rows: Faq[]): Record<string, FaqContent[]> {
  const out: Record<string, FaqContent[]> = {};
  for (const f of rows) {
    (out[f.pageKey] ||= []).push({ question: f.question, answer: f.answer });
  }
  return out;
}

/** Published promo rows as the site reads them. */
export function promoContents(rows: SeasonalPromo[]): PromoContent[] {
  return rows.map((p) => ({
    key: p.key,
    navLabel: p.navLabel,
    bannerText: p.bannerText,
    href: p.href,
    homeHeading: p.homeHeading,
    homeLines: homeLines(p.homeLines),
    homeCtaLabel: p.homeCtaLabel,
    homeCtaHref: p.homeCtaHref,
    startsAt: p.startsAt,
    endsAt: p.endsAt,
    navStartsAt: p.navStartsAt,
    navEndsAt: p.navEndsAt,
    pageLine: p.pageLine,
    pageUntil: p.pageUntil,
  }));
}

/** Stored JSON as homepage lines, dropping anything that is neither a sentence nor { label, price }. */
function homeLines(value: unknown): HomeLine[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((line): HomeLine[] => {
    if (typeof line === 'string') return [line];
    if (line && typeof line === 'object' && typeof (line as any).label === 'string' && typeof (line as any).price === 'string') {
      return [{ label: (line as any).label, price: (line as any).price }];
    }
    return [];
  });
}

type Loaded = [SiteContent | null, ShiftSummary[]];
const fromDatabase = (): Promise<Loaded> => Promise.all([loadFromDatabase(), loadOpenShifts()]);
let load: () => Promise<Loaded> = fromDatabase;

/**
 * Reloads from the database. Never throws. Resolves once the new copy is in,
 * or after waitMs if the database is slow: the reload carries on, and its
 * copy goes in when it arrives unless a later reload's copy got there first.
 * On a failure the last good copy stays.
 */
export async function refreshContent(waitMs = WAIT_MS): Promise<void> {
  const n = ++started;
  const began = Date.now();
  lastRefresh = began;
  let late = false;

  const reload = (async () => {
    try {
      const [next, openShifts] = await load();
      if (n > settled) {
        settled = n;
        lastFailed = false;
      }
      if (n <= applied) return; // a later reload's copy is already in
      applied = n;
      setContent({ ...(next || current), openShifts });
      if (late) console.log(`[SITE-CONTENT] reload went in after ${Date.now() - began}ms`);
    } catch (err) {
      if (n > settled) {
        settled = n;
        lastFailed = true;
      }
      console.warn('[SITE-CONTENT] reload failed, keeping the last good copy:', err instanceof Error ? err.message : err);
    }
  })();

  if (!(await settlesWithin(reload, waitMs))) {
    late = true;
    console.warn(`[SITE-CONTENT] reload taking over ${waitMs}ms; the site keeps its copy until it arrives`);
  }
}

/**
 * The first load, at boot. Resolves once the database copy is in, or after
 * waitMs if the database is slow or down (the load carries on). The server
 * waits on this before it listens. After that, siteContent() reloads on demand.
 */
export function startContentRefresh(waitMs = BOOT_WAIT_MS): Promise<void> {
  return refreshContent(waitMs);
}

/** Test hook: back to the built-in defaults. A reload still running when this is called never goes in. */
export function resetContentForTests(): void {
  applied = started;
  settled = started;
  lastFailed = false;
  lastRefresh = 0;
  setContent(defaults());
}

/** Test hook: reload from this instead of the database. No argument puts the database back. */
export function loadContentForTests(fn?: () => Promise<Loaded>): void {
  load = fn || fromDatabase;
}
