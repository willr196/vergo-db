/**
 * Where a website enquiry came from, saved on the enquiry itself.
 *
 * Google Analytics only sees visitors who accept cookies, so most of them are
 * invisible to it. This needs no cookie and stores nothing on the visitor's
 * device: the form sends, as it is posted, the page it is on (with any ad or
 * campaign tags in that page's address) and document.referrer, the site the
 * browser says sent them to that page. We keep the page path, the sending
 * site's name (never its full address) and the campaign tags; nothing else.
 *
 * The limit of doing it without storage: someone who lands on /hire from
 * Google and then sends the planner on the homepage shows as "Another page on
 * this site", via /hire, not as Google. Most enquiries are sent from the page
 * people land on (the homepage planner, an ad's landing page), so most get a
 * real answer.
 *
 * The labels are read in Inbox > Requests (details.cameFrom, fromPage,
 * campaign, viaPage) and counted in the Monday email (weeklyDigest.ts).
 */

export interface SentFrom {
  /** The form page's path and query, e.g. "/hire/bar-staff?utm_source=google". */
  page?: unknown;
  /** document.referrer as the browser gave it. */
  referrer?: unknown;
}

export interface EnquirySource {
  /** A plain label: "Google search", "Google Ads", "Instagram", "Direct". */
  cameFrom: string;
  /** The path of the page the form was sent from. */
  fromPage?: string;
  /** Campaign tags, "source / medium / campaign". */
  campaign?: string;
  /** For "Another page on this site": the page before the form page. */
  viaPage?: string;
}

export const DIRECT = 'Direct (typed, bookmark or an app)';
export const INTERNAL = 'Another page on this site';

/** Sites people arrive from, by the end of the host name. First match wins. */
const SITES: Array<[RegExp, string]> = [
  // Before the search engines: these are hosts under google.com and yahoo.com too.
  [/(^|\.)gemini\.google\.com$/, 'Gemini'],
  [/(^|\.)(mail\.google\.com|outlook\.(live|office|office365)\.com|mail\.yahoo\.com)$/, 'Email'],
  [/(^|\.)google\.[a-z.]+$/, 'Google search'],
  [/(^|\.)bing\.com$/, 'Bing search'],
  [/(^|\.)duckduckgo\.com$/, 'DuckDuckGo search'],
  [/(^|\.)yahoo\.[a-z.]+$/, 'Yahoo search'],
  [/(^|\.)ecosia\.org$/, 'Ecosia search'],
  [/(^|\.)instagram\.com$/, 'Instagram'],
  [/(^|\.)facebook\.com$|(^|\.)fb\.(com|me)$/, 'Facebook'],
  [/(^|\.)linkedin\.com$|(^|\.)lnkd\.in$/, 'LinkedIn'],
  [/(^|\.)(t\.co|x\.com|twitter\.com)$/, 'X (Twitter)'],
  [/(^|\.)tiktok\.com$/, 'TikTok'],
  [/(^|\.)(chatgpt\.com|openai\.com)$/, 'ChatGPT'],
  [/(^|\.)perplexity\.ai$/, 'Perplexity'],
  [/(^|\.)claude\.ai$/, 'Claude'],
];

/** Ad click ids a platform adds to the landing page's address. */
const CLICK_IDS: Array<[string, string]> = [
  ['gclid', 'Google Ads'], ['gbraid', 'Google Ads'], ['wbraid', 'Google Ads'],
  ['msclkid', 'Microsoft Ads'],
  ['fbclid', 'Facebook or Instagram'],
  ['ttclid', 'TikTok'],
  ['li_fat_id', 'LinkedIn'],
];

/** utm_source values that mean a known place, as written in campaign links. */
const UTM_SOURCES: Record<string, string> = {
  google: 'Google', bing: 'Bing', instagram: 'Instagram', ig: 'Instagram', facebook: 'Facebook', fb: 'Facebook',
  linkedin: 'LinkedIn', tiktok: 'TikTok', twitter: 'X (Twitter)', x: 'X (Twitter)', email: 'Email', newsletter: 'Email',
  whatsapp: 'WhatsApp', chatgpt: 'ChatGPT', 'chatgpt.com': 'ChatGPT',
};

const PAID_MEDIUMS = /^(cpc|ppc|paid|paidsocial|paid_social|paid-social|display|cpm|ads?)$/i;

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** A URL's parts, or null for anything that isn't an http(s) address. */
function parse(value: string, base?: string): URL | null {
  try {
    const url = base ? new URL(value, base) : new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/** A path for display: no query, no trailing slash beyond the root, at most 120 characters. */
function cleanPath(path: string): string {
  const p = (path || '/').replace(/\/{2,}/g, '/');
  return (p.length > 1 ? p.replace(/\/+$/, '') : p).slice(0, 120) || '/';
}

function siteLabel(host: string): string {
  const h = host.toLowerCase().replace(/^www\./, '');
  for (const [pattern, label] of SITES) if (pattern.test(h)) return label;
  return h.slice(0, 80);
}

function ownHost(host: string, siteHosts: string[]): boolean {
  const h = host.toLowerCase().replace(/^www\./, '');
  return siteHosts.some((s) => s.toLowerCase().replace(/^www\./, '') === h);
}

/**
 * Reads where an enquiry came from. `sentFrom` is what the form posted;
 * `refererHeader` is the request's Referer, the form page itself, used when
 * an older cached page sends no sentFrom. `siteHosts` are our own hosts.
 * Null when the request carries neither (not sent from a page of ours, or
 * the browser sent no Referer): unknown, which is not the same as Direct.
 */
export function enquirySource(sentFrom: SentFrom | null | undefined, refererHeader: string | undefined, siteHosts: string[]): EnquirySource | null {
  if (!sentFrom && !refererHeader) return null;
  const base = `https://${siteHosts[0] || 'vergoltd.com'}`;
  const pageRaw = text(sentFrom?.page, 2000);
  const page = pageRaw.startsWith('/') ? parse(pageRaw, base) : parse(text(refererHeader, 2000));
  const pageIsOurs = page ? (pageRaw.startsWith('/') || ownHost(page.hostname, siteHosts)) : false;
  const q = pageIsOurs && page ? page.searchParams : new URLSearchParams();
  const out: EnquirySource = { cameFrom: DIRECT };
  if (pageIsOurs && page) out.fromPage = cleanPath(page.pathname);

  const utm = ['utm_source', 'utm_medium', 'utm_campaign'].map((k) => text(q.get(k), 60)).filter(Boolean);
  if (utm.length) out.campaign = utm.join(' / ').slice(0, 180);

  // 1. An ad click id says which platform's ad it was.
  for (const [key, label] of CLICK_IDS) {
    if (q.get(key)) { out.cameFrom = label; return out; }
  }

  // 2. Campaign tags.
  const utmSource = text(q.get('utm_source'), 60).toLowerCase();
  if (utmSource) {
    const named = UTM_SOURCES[utmSource] || text(q.get('utm_source'), 60);
    const paid = PAID_MEDIUMS.test(text(q.get('utm_medium'), 40));
    out.cameFrom = paid ? `${named} (paid)` : named;
    return out;
  }

  // 3. The site the browser says sent them.
  const ref = parse(text(sentFrom?.referrer, 2000));
  if (ref) {
    if (ownHost(ref.hostname, siteHosts)) {
      out.cameFrom = INTERNAL;
      const via = cleanPath(ref.pathname);
      if (via !== out.fromPage) out.viaPage = via;
    } else {
      out.cameFrom = siteLabel(ref.hostname);
    }
  }
  return out;
}

/** The label used when counting sources: an internal hop counts as its own bucket. */
export function sourceBucket(details: unknown): string {
  const d = details && typeof details === 'object' ? (details as Record<string, unknown>) : {};
  return typeof d.cameFrom === 'string' && d.cameFrom ? d.cameFrom : 'Not recorded';
}
