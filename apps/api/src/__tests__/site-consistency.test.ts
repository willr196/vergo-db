/**
 * Site consistency: every public page, checked as it is served (shared blocks
 * and {{TOKENS}} filled in), against the values in config/pricing.ts and
 * site/content.ts. This is what stops a price, a promise or a placeholder
 * drifting back onto one page.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PRICING, SITE_TERMS, formatRate, nationalLivingWage } from '../config/pricing';
import { renderPublicSource } from '../lib/publicHtml';
import { renderView, VIEW_ROUTES } from '../site/view';
import { loadBlog, publishedPosts, renderBlogPage } from '../site/blog';
import { cancellationLine, exampleBooking, newYearsEveExample, paymentLine, specialEventCharges } from '../site/content';
import { SERVICE_PAGES, servicePath } from '../site/servicePages';
import { exampleTeams } from '../site/exampleTeams';

function setRequiredEnv() {
  process.env.NODE_ENV = 'test';
  process.env.PORT = '0';
  process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://user:pass@localhost:5432/vergo_test';
  process.env.JWT_SECRET = process.env.JWT_SECRET || '0123456789abcdef0123456789abcdef';
  process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'fedcba9876543210fedcba9876543210';
  process.env.WEB_ORIGIN = process.env.WEB_ORIGIN || 'http://localhost:8080';
}
setRequiredEnv();
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { LEGACY_REDIRECTS } = require('../index') as { LEGACY_REDIRECTS: Record<string, string> };

const publicDir = path.join(process.cwd(), 'public');

// Used by parse(), which runs as the page list below is built.
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style']);

/* ------------------------------------------------------------ the pages */

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'pages' ? [] : walk(full);
    return e.name.endsWith('.html') ? [full] : [];
  });
}

interface Page {
  rel: string; // "hire/quote.html"
  url: string; // "/hire/quote"
  html: string;
  root: Node;
}

// The admin panel, its login page and VERGO Scheduling (an admin app, built
// from apps/scheduling) are out of scope.
const pages: Page[] = walk(publicDir)
  .map((file) => path.relative(publicDir, file).split(path.sep).join('/'))
  .filter((rel) => !/^admin/.test(rel) && !rel.startsWith('scheduling/') && rel !== 'login.html')
  .map((rel) => {
    const file = path.join(publicDir, rel);
    const html = renderPublicSource(fs.readFileSync(file, 'utf8'), file, publicDir);
    const url = '/' + rel.replace(/\.html$/, '').replace(/(^|\/)index$/, '');
    return { rel, url: url === '/' ? '/' : url.replace(/\/$/, ''), html, root: parse(html) };
  })
  // And every page served from a template, rendered as the server sends it.
  .concat(
    VIEW_ROUTES.map((route) => {
      const html = renderView(route.view, { path: route.path });
      return { rel: `views/pages/${route.view}.eta`, url: route.path, html, root: parse(html) };
    }),
  )
  // The not-found page, as the 404 handler renders it.
  .concat([{ rel: 'views/pages/404.eta', url: '/404', html: renderView('404', { path: '/404' }), root: parse(renderView('404', { path: '/404' })) }])
  // And the blog, rendered from content/blog/*.md.
  .concat(
    ['/blog', ...publishedPosts().map((post) => post.route)].map((url) => {
      const html = renderBlogPage(url) as string;
      return { rel: url === '/blog' ? 'content/blog (index)' : `content/blog${url.slice(5)}.md`, url, html, root: parse(html) };
    }),
  );

const LEGAL = new Set(['/terms', '/privacy', '/legal']);
// Pages the owner has taken out of the house-style checks (word budget,
// sentence and FAQ caps). Prices, links and the shared chrome still apply.
const STYLE_FREE = new Set(['/special-events/christmas']);

const isExempt = (p: Page) => LEGAL.has(p.url) || p.url === '/blog' || p.url.startsWith('/blog/') || p.url === '/404';

function page(url: string): Page {
  const p = pages.find((x) => x.url === url);
  assert.ok(p, `page ${url} exists`);
  return p!;
}

/* ------------------------------------------------ a very small HTML tree */

interface Node {
  tag: string; // '#text' for text
  attrs: Record<string, string>;
  children: Node[];
  text?: string;
  parent?: Node;
}


function parse(html: string): Node {
  const root: Node = { tag: '#root', attrs: {}, children: [] };
  let cur = root;
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)|</g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[0].startsWith('<!--')) continue;
    if (m[5] !== undefined || m[0] === '<') {
      cur.children.push({ tag: '#text', attrs: {}, children: [], text: m[0], parent: cur });
      continue;
    }
    const tag = m[2].toLowerCase();
    if (m[1]) {
      let n: Node | undefined = cur;
      while (n && n.tag !== tag) n = n.parent;
      if (n && n.parent) cur = n.parent;
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of m[3].matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? '';
    }
    const node: Node = { tag, attrs, children: [], parent: cur };
    cur.children.push(node);
    if (RAW.has(tag)) {
      const end = html.indexOf(`</${tag}`, re.lastIndex);
      node.children.push({ tag: '#text', attrs: {}, children: [], text: html.slice(re.lastIndex, end), parent: node });
      re.lastIndex = html.indexOf('>', end) + 1;
      continue;
    }
    if (!VOID.has(tag) && !m[4]) cur = node;
  }
  return root;
}

function all(node: Node, pred: (n: Node) => boolean, out: Node[] = []): Node[] {
  for (const c of node.children) {
    if (c.tag === '#text') continue;
    if (pred(c)) out.push(c);
    all(c, pred, out);
  }
  return out;
}
const byTag = (tag: string) => (n: Node) => n.tag === tag;
const hasClass = (cls: string) => (n: Node) => (n.attrs.class || '').split(/\s+/).includes(cls);

function decode(s: string): string {
  return s
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&pound;/g, '£').replace(/&rsquo;|&lsquo;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"').replace(/&mdash;|&ndash;/g, '-').replace(/&rarr;/g, '→').replace(/&times;/g, '×')
    .replace(/&eacute;/g, 'é').replace(/&middot;/g, '·').replace(/&#(\d+);/g, (_m, d) => String.fromCharCode(Number(d)));
}

/** Visible text: no scripts, styles or comments. skip() prunes subtrees. */
function text(node: Node, skip: (n: Node) => boolean = () => false): string {
  if (node.tag === '#text') return decode(node.text || '');
  if (RAW.has(node.tag) || skip(node)) return '';
  const inline = /^(a|span|strong|em|b|i|small|abbr|time|label|sup|sub)$/.test(node.tag);
  const inner = node.children.map((c) => text(c, skip)).join('');
  return inline ? inner : ` ${inner} `;
}

// A word has at least one letter: step numbers ("01") and phone digits don't
// count, prices ("£18.50/hr") do via their unit.
const words = (s: string) => (s.match(/[A-Za-z0-9£][\w'’£.,/+-]*/g) || []).filter((w) => /[A-Za-z]/.test(w)).length;

/* ------------------------------------------------------ banned strings */

test('no page carries a placeholder, an old price or a retired line', () => {
  const banned: Array<[RegExp, string]> = [
    [/TO CONFIRM/, 'TO CONFIRM'],
    [/\bTBC\b/, 'TBC'],
    [/coming soon/i, 'coming soon'],
    [/First draft/i, 'First draft'],
    [/In development/i, 'In development'],
    [/lorem/i, 'lorem'],
    [/£18\.50?\b/, '£18.50'],
    [/pounds an hour/i, 'pounds an hour'],
    [/small enough to mean it/i, 'small enough to mean it'],
    [/no surcharges/i, 'no surcharges'],
    [/Someone doesn't show, you don't pay/i, "Someone doesn't show"],
    [/Private client/, 'Private client'],
    [/Lorraine, Host/, 'Lorraine, Host'],
    [/Jake, Chef/, 'Jake, Chef'],
    [/VERGO Events/, 'VERGO Events'],
    [/William Robb/, 'William Robb'],
    [/Back to \//, 'Back to /'],
    [/All staff employed on PAYE/i, 'All staff employed on PAYE'],
    [/Every VERGO worker is PAYE/i, 'Every VERGO worker is PAYE'],
    [/8am and 10pm|8am.{0,3}10pm/i, '8am-10pm'],
    [/Squid Game/i, 'Squid Game'],
    [/Tim Burton/i, 'Tim Burton'],
    [/See shifts/i, 'See shifts'],
    [/\{\{[A-Z_]+\}\}/, 'unfilled {{TOKEN}}'],
    [/<!--#/, 'unfilled block marker'],
  ];
  const problems: string[] = [];
  for (const p of pages) {
    const body = all(p.root, byTag('body'))[0] || p.root;
    const visible = text(body);
    const meta = [...p.html.matchAll(/<(?:title|meta[^>]*content=")([^<"]*)/g)].map((m) => m[1]).join(' ');
    for (const [re, label] of banned) {
      // The owner chose the 8am-10pm wording for the Christmas FAQ (Oct 2026).
      if (label === '8am-10pm' && STYLE_FREE.has(p.url)) continue;
      if (re.test(visible) || re.test(meta) || (label.startsWith('unfilled') && re.test(p.html))) problems.push(`${p.rel}: ${label}`);
    }
    if (/placeholder/i.test(visible)) problems.push(`${p.rel}: "placeholder" in visible text`);
    for (const m of p.html.matchAll(/(?:src|href|srcset)="([^"]*placeholder[^"]*)"/gi)) problems.push(`${p.rel}: placeholder asset ${m[1]}`);
  }
  assert.deepEqual(problems, []);
});

test('public scripts carry no placeholder or retired wording', () => {
  const dir = path.join(publicDir);
  const files = ['vergo-site.js', 'vergo-whatsapp.js', 'vergo-consent.js', 'pages/js/book.js', 'pages/js/message.js', 'pages/js/quote-calc.js', 'pages/js/special-events-brief.js', 'pages/js/work-apply.js', 'pages/js/planner.js', 'pages/js/planner-engine.js', 'pages/js/palette.js'];
  const problems: string[] = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    // String literals only: comments may explain what was removed.
    const strings = [...src.matchAll(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`[^`]*`/g)].map((m) => m[0]).join('\n');
    for (const re of [/TO CONFIRM/, /\bTBC\b/, /coming soon/i, /8am.{0,6}10pm/i, /£19/, /no surcharges/i]) {
      if (re.test(strings)) problems.push(`${f}: ${re}`);
    }
  }
  assert.deepEqual(problems, []);
});

/* --------------------------------------------------------------- chrome */

test('every public page has the shared header and footer, with Cookie settings', () => {
  const problems: string[] = [];
  for (const p of pages) {
    if (!/<header[^>]*data-shared-header/.test(p.html)) problems.push(`${p.rel}: no shared header`);
    if (!/<footer[^>]*data-shared-footer/.test(p.html)) problems.push(`${p.rel}: no shared footer`);
    if (!/>Cookie settings</.test(p.html)) problems.push(`${p.rel}: no Cookie settings link`);
  }
  assert.deepEqual(problems, []);
});

test('the header is flat: no dropdowns, a Book staff button to /book, a season page only while it is live', () => {
  const problems: string[] = [];
  for (const p of pages) {
    for (const header of all(p.root, (n) => n.tag === 'header' && 'data-shared-header' in n.attrs)) {
      // Focused pages (booking form, apply, links) carry a header with no nav.
      const hasNav = all(header, (n) => n.tag === 'nav').length > 0;
      if (!hasNav) continue;
      if (all(header, (n) => 'data-nav-menu' in n.attrs).length) problems.push(`${p.rel}: header has a dropdown`);
      const links = all(header, byTag('a'));
      // Book staff is the header's direct route (planner round 1, 2 Dec 2026); the homepage is the planner.
      if (!links.some((a) => a.attrs.href === '/book' && /Book staff/.test(text(a)))) problems.push(`${p.rel}: no Book staff button`);
      const season = all(header, (n) => n.tag === 'li' && /\bnav-item--season\b/.test(n.attrs.class || ''));
      if (season.length > 1) problems.push(`${p.rel}: ${season.length} season items`);
      const inside = new Set(season.flatMap((li) => all(li, byTag('a'))));
      for (const a of links) {
        const href = a.attrs.href || '';
        if (href.startsWith('/special-events') && !inside.has(a)) problems.push(`${p.rel}: header links ${href} outside the season item`);
      }
    }
  }
  assert.deepEqual(problems, []);
});

/* ------------------------------------------------------- word budgets */

const BUDGETS: Record<string, number> = {
  // The Greenroom homepage (brief of 1 Dec 2026): the planner, how it works, what we
  // do, recent work, the founder, reviews and the closing call. Was 220 for the
  // one-button homepage of 30 Nov. 420 until 19 Dec 2026, when the hero gained a
  // client's line and captioned photos of our work (proof by the button); 550 the
  // same day for the price and pay ticks, "Before you book" (three folded answers
  // from the terms) and the closing's confirmation line.
  '/': 570 /* Weddings row in What we do, owner 22 Dec 2026 */,
  '/hire': 250,
  '/birmingham': 225,
  // The four main role pages: their old budgets (160, 160, 160, 180) plus the
  // three folded FAQs the owner added for search depth (Nov 2026; SIX_FAQS).
  '/links': 60,
  '/about': 150,
  '/work': 185,
  '/book': 80,
  '/message': 40,
  '/work/apply': 80,
};

function mainWords(p: Page): number {
  const main = all(p.root, byTag('main'))[0];
  assert.ok(main, `${p.rel} has <main>`);
  const excluded = (n: Node) =>
    n.tag === 'form' ||
    n.attrs['data-block'] === 'rates' ||
    n.attrs['data-block'] === 'guarantees' ||
    // Clients' own words, as many as are ticked in Admin > Site content.
    n.attrs['data-block'] === 'testimonials' ||
    // Live job-board rows on /work, capped at five.
    n.attrs['data-block'] === 'shifts' ||
    // The "Now booking next year" band, there only once an event's season has passed.
    n.attrs['data-block'] === 'event-season' ||
    ('hidden' in n.attrs && !('data-season' in n.attrs));
  // Seasonal slots ship hidden and only one shows at a time: count the largest.
  const seasonal = all(main, (n) => 'data-season' in n.attrs).map((n) => words(text(n)));
  const rest = words(text(main, (n) => excluded(n) || 'data-season' in n.attrs));
  return rest + (seasonal.length ? Math.max(...seasonal) : 0);
}

test('every page stays inside its word budget', () => {
  const problems: string[] = [];
  for (const [url, budget] of Object.entries(BUDGETS)) {
    const count = mainWords(page(url));
    if (count > budget) problems.push(`${url}: ${count} words, budget ${budget}`);
  }
  assert.deepEqual(problems, []);
});

// A folded answer doesn't slow a scan, so the owner gave the four main role
// pages six FAQs instead of three, for search depth (Nov 2026).
// The role pages that carried six FAQs were folded into /hire on 30 Nov 2026.
// The service pages under /hire/ (SEO Run 1, Dec 2026) answer three to six buyer
// questions each, per the owner's brief.
const SIX_FAQS = new Set<string>(SERVICE_PAGES.map(servicePath));

test('paragraphs run to two sentences at most, and FAQs to three (six on the main role pages)', () => {
  const problems: string[] = [];
  for (const p of pages.filter((x) => !isExempt(x) && !STYLE_FREE.has(x.url))) {
    const main = all(p.root, byTag('main'))[0];
    if (!main) continue;
    const inBlock = (n: Node) => {
      for (let x: Node | undefined = n; x; x = x.parent) if (x.attrs['data-block'] || x.tag === 'form') return true;
      return false;
    };
    for (const para of all(main, byTag('p')).filter((n) => !inBlock(n))) {
      // The payment line is the owner's wording, three short sentences that go together: it counts as one.
      const t = text(para).replace(/\s+/g, ' ').trim().replace(SITE_TERMS.paymentTerms, 'Payment terms.').replace(/\be\.g\./g, 'eg');
      const sentences = t.split(/(?<=[.!?])\s+(?=[A-Z"£0-9])/).filter((s) => s.trim());
      if (sentences.length > 2) problems.push(`${p.rel}: ${sentences.length} sentences: "${t.slice(0, 70)}…"`);
    }
    const faqs = all(main, hasClass('faq')).length;
    if (faqs > (SIX_FAQS.has(p.url) ? 6 : 3)) problems.push(`${p.rel}: ${faqs} FAQs`);
  }
  assert.deepEqual(problems, []);
});

/* ------------------------------------------------------- prices, terms */

test('every £ amount on a public page comes from config', () => {
  const money = (n: number) => [formatRate(n), `£${n}`, `£${n.toFixed(2)}`];
  const allowed = new Set<string>([
    ...money(PRICING.standardRate),
    ...(PRICING.premiumEnabled ? money(PRICING.premiumRate) : []),
    ...money(PRICING.specialEvents.themedHospitality),
    ...money(PRICING.specialEvents.characterPerformer),
    ...money(PRICING.specialEvents.makeupArtist),
    ...money(PRICING.specialEvents.santa),
    ...money(PRICING.specialEvents.facePainting),
    ...money(PRICING.chefFromRate),
    ...money(PRICING.eventManagerRate),
    ...money(PRICING.baristaRate),
    ...money(PRICING.supervisorRate),
    ...money(PRICING.specialEvents.costumeFee),
    // The worker pay line: the National Living Wage of the day.
    ...money(nationalLivingWage()),
    // Example teams, worked by the planner (site/exampleTeams.ts).
    ...SERVICE_PAGES.flatMap((s) => (s.examples ? exampleTeams(s.examples.event, s.examples.guests).flatMap((e) => [e.price, ...(e.buffet ? [e.buffet.price] : []), ...e.worked.lines.map((l) => l.amount), e.worked.total, e.worked.deposit || '', e.worked.balance || '']) : [])),
    // Worked from the special-events rates, so they move with them.
    ...Object.values(specialEventCharges()),
    // The worked examples, under the rates and on the New Year's Eve page: sums done by quoteShift.
    ...[...Object.values(exampleBooking()), ...Object.values(newYearsEveExample())].flatMap((v) => (v || '').match(/£[\d.,]+/g) || []),
  ]);
  // The cost of employing someone at the 2026/27 statutory floor, worked in the
  // blog posts (which carry the "correct for 2026/27" caveat the lint requires).
  // Not VERGO prices, so allowed in posts only; revisit every April.
  const statutoryArithmetic = new Set(['£1.53', '£14.24', '£0.43', '£2.14', '£14.67', '£16.81']);
  const problems: string[] = [];
  for (const p of pages) {
    // The blog post's cost table is worked arithmetic, not a price list.
    if (p.url === '/blog/paye-vs-self-employed-event-staff') continue;
    const isPost = p.url.startsWith('/blog/');
    const visible = text(p.root) + ' ' + [...p.html.matchAll(/content="([^"]*)"/g)].map((m) => m[1]).join(' ');
    for (const amount of decode(visible).match(/£\d+(?:,\d{3})*(?:\.\d+)?/g) || []) {
      if (!allowed.has(amount) && !(isPost && statutoryArithmetic.has(amount))) problems.push(`${p.rel}: ${amount}`);
    }
  }
  assert.deepEqual(problems, []);
});

test('Premium is shown only while it is enabled', () => {
  for (const p of pages) {
    if (PRICING.premiumEnabled) continue;
    assert.ok(!/Premium/.test(text(p.root)), `${p.rel} mentions Premium`);
  }
});

test('no page keeps the payment, cancellation or self-employed wording replaced on 27 December 2026', () => {
  const OLD = /first booking (is )?paid|paid upfront|invoices? (are )?(due|payable) within|14 days of the invoice|48h\+|within (24|48)h|10% within|refundable|may be self-employed|switch to Standard|Confirmed in writing by VERGO/i;
  assert.ok(pages.length > 30);
  // The whole source, so structured data and descriptions count too.
  assert.deepEqual(pages.filter((p) => OLD.test(p.html)).map((p) => `${p.url}: ${p.html.match(OLD)![0]}`), []);
  for (const js of ['planner.js', 'planner-engine.js', 'book.js', 'quote-calc.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(publicDir, 'pages', 'js', js), 'utf8'), OLD, js);
  }
});

test('rate, guarantee and employment wording matches config exactly', () => {
  const ratePages = ['/hire', '/birmingham'];
  for (const url of ratePages) {
    const p = page(url);
    const blocks = all(p.root, (n) => n.attrs['data-block'] === 'rates');
    assert.equal(blocks.length, 1, `${url}: one rate block`);
    const t = text(blocks[0]).replace(/\s+/g, ' ');
    assert.ok(t.includes(`Standard, ${formatRate(PRICING.standardRate)}.`), `${url}: standard rate`);
    if (PRICING.premiumEnabled) assert.ok(t.includes(`Premium, ${formatRate(PRICING.premiumRate)}.`), `${url}: premium rate`);
    assert.ok(t.includes(paymentLine()) && t.includes(cancellationLine()), `${url}: terms small print`);
  }

  const problems: string[] = [];
  for (const p of pages) {
    const t = text(p.root).replace(/\s+/g, ' ');
    const guarantee = all(p.root, (n) => n.attrs['data-block'] === 'guarantees');
    if (guarantee.length > 1) problems.push(`${p.rel}: ${guarantee.length} guarantee blocks`);
    for (const g of guarantee) {
      const gt = text(g).replace(/\s+/g, ' ');
      if (!gt.includes(SITE_TERMS.confirmationPromise) || !gt.includes(SITE_TERMS.noShowPromise + SITE_TERMS.noShowExtra)) problems.push(`${p.rel}: guarantee block wording`);
    }
    if (all(p.root, (n) => n.attrs['data-block'] === 'rates').length > 1) problems.push(`${p.rel}: more than one rate block`);
    // Any line saying how our staff are engaged must be one of the two
    // approved lines, word for word.
    for (const el of all(p.root, (n) => /^(p|li|td|dd)$/.test(n.tag))) {
      const s = text(el).replace(/\s+/g, ' ').trim();
      if (!/employed by us|our own payroll/.test(s)) continue;
      if (s !== SITE_TERMS.employmentShort && s !== SITE_TERMS.employmentLine) problems.push(`${p.rel}: employment line "${s}"`);
    }
  }
  assert.deepEqual(problems, []);
});

/* ------------------------------------------------------------- links */

test('every internal link resolves to a page, a file, a redirect or an anchor', () => {
  const urls = new Set(pages.map((p) => p.url));
  const idsOn = (p: Page) => new Set(all(p.root, (n) => 'id' in n.attrs).map((n) => n.attrs.id));
  const problems: string[] = [];
  for (const p of pages) {
    for (const a of all(p.root, byTag('a'))) {
      const href = a.attrs.href;
      if (!href || !href.startsWith('/') || href.startsWith('//')) {
        if (href && href.startsWith('#') && href.length > 1 && !idsOn(p).has(href.slice(1))) problems.push(`${p.rel}: ${href}`);
        continue;
      }
      const [pathPart, hash] = href.split('#');
      const clean = pathPart.split('?')[0].replace(/\/$/, '') || '/';
      let target: Page | undefined;
      if (urls.has(clean)) target = page(clean);
      else if (LEGACY_REDIRECTS[clean]) target = pages.find((x) => x.url === LEGACY_REDIRECTS[clean]);
      else if (fs.existsSync(path.join(publicDir, clean))) continue;
      else { problems.push(`${p.rel}: ${href}`); continue; }
      // A share link opens a plan, not a place on the page (planner-engine.js decodeState).
      if (/^v\d+\./.test(hash || '') && target?.url === '/plan') continue;
      if (hash && target && !idsOn(target).has(hash)) problems.push(`${p.rel}: ${href} (no #${hash})`);
    }
  }
  assert.deepEqual(problems, []);
});

test('every blog post passes the editorial lint', () => {
  // The same checks the old build step refused to publish without. A post
  // that fails them isn't served, so a failure here is a post gone missing.
  const { posts, problems } = loadBlog();
  assert.deepEqual(problems, []);
  assert.ok(posts.length > 0, 'content/blog has at least one post');
});
