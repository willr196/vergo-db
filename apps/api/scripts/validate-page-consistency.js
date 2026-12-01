#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const publicRoot = path.join(process.cwd(), 'public');

// Public pages are checked as they are served: the shared <!--#head-->,
// <!--#header--> and <!--#footer--> blocks filled in by src/site/render.ts.
// That needs the compiled API, so run `npm run build` first.
let renderPublicSource;
try {
  ({ renderPublicSource } = require(path.join(process.cwd(), 'dist', 'src', 'lib', 'publicHtml.js')));
} catch {
  console.error('ERROR: build the API first (npm run build); pages are validated as rendered.');
  process.exit(2);
}

// Pages that exist only as redirect stubs and so are exempt from the shell and
// metadata checks. The two client-auth stubs that used to be listed here were
// deleted with the client portal; keep this empty rather than naming files that
// are not there, or the summary reports exemptions for nothing.
const legacyAliasRedirects = new Map([]);

function toPosix(value) {
  return value.split(path.sep).join('/');
}

function walkDir(dir) {
  /** @type {string[]} */
  const out = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkDir(abs));
      continue;
    }
    if (entry.isFile() && abs.endsWith('.html')) out.push(abs);
  }
  return out;
}

function hasTitle(html) {
  const match = html.match(/<title>([^<]+)<\/title>/i);
  return Boolean(match && match[1].trim());
}

function hasThemeColor(html) {
  return /<meta\b[^>]*name=["']theme-color["'][^>]*content=["'][^"']+["'][^>]*>/i.test(html);
}

function hasViewport(html) {
  return /<meta\b[^>]*name=["']viewport["'][^>]*content=["']width=device-width,\s*initial-scale=1["'][^>]*>/i.test(html);
}

function hasDescription(html) {
  return /<meta\b[^>]*name=["']description["'][^>]*content=["'][^"']+["'][^>]*>/i.test(html);
}

function hasCanonical(html) {
  return /<link\b[^>]*rel=["']canonical["'][^>]*href=["'][^"']+["'][^>]*>/i.test(html);
}

// There is no logo: pages declare a blank tab icon, so browsers don't ask for /favicon.ico.
function hasFavicon(html) {
  return /<link\b[^>]*rel=["']icon["'][^>]*href=["']data:,["'][^>]*>/i.test(html);
}

function hasOpenGraph(html, property) {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`<meta\\b[^>]*property=["']${escaped}["'][^>]*content=["'][^"']+["'][^>]*>`, 'i').test(html);
}

function validateSharedMeta(html) {
  /** @type {string[]} */
  const issues = [];

  if (!hasDescription(html)) issues.push('missing description meta');
  if (!hasViewport(html)) issues.push('missing standard viewport meta');
  if (!hasThemeColor(html)) issues.push('missing theme-color meta');
  if (!hasCanonical(html)) issues.push('missing canonical link');
  if (!hasFavicon(html)) issues.push('missing blank tab icon link');
  if (!hasOpenGraph(html, 'og:title')) issues.push('missing og:title meta');
  if (!hasOpenGraph(html, 'og:description')) issues.push('missing og:description meta');
  if (!hasOpenGraph(html, 'og:image')) issues.push('missing og:image meta');
  if (!hasOpenGraph(html, 'og:url')) issues.push('missing og:url meta');
  if (!hasOpenGraph(html, 'og:type')) issues.push('missing og:type meta');

  return issues;
}

// Asset references carry a cache-busting query string (?v=2, ?v=7). Matching the
// bare path only meant every page that bumped its cache key read as missing the
// asset entirely, which is how 12 of these checks came to fail on pages that do
// load the file.
function hasPublicShell(html) {
  return /<script\b[^>]*src=["']\/vergo-public-shell\.js(?:\?[^"']*)?["'][^>]*><\/script>/i.test(html);
}

// Marketing pages ship a static header in the HTML; 404, blog and login mount an
// empty div and let /vergo-public-shell.js inject the nav. Both are current.
function hasStaticHeader(html) {
  return /<header\b[^>]*class=["'][^"']*\bsite-header\b[^"']*["']/i.test(html);
}

function hasHeaderShellMount(html) {
  return /<div\b[^>]*id=["']site-header["']/i.test(html);
}

// The shared header and footer rendered from src/site/partials.ts.
function hasSharedChrome(html) {
  return /<header\b[^>]*data-shared-header/i.test(html) && /<footer\b[^>]*data-shared-footer/i.test(html);
}

function hasEmptyHeaderShellMount(html) {
  const match = html.match(/<div\b[^>]*id=["']site-header["'][^>]*>([\s\S]*?)<\/div>/i);
  return Boolean(match && match[1].trim() === '');
}

function hasFooterShellMount(html) {
  return /<footer\b[^>]*role=["']contentinfo["'][^>]*>/i.test(html);
}

function hasSkipLink(html) {
  return /<a\b[^>]*href=["']#main-content["'][^>]*class=["'][^"']*\bskip-link\b[^"']*["'][^>]*>/i.test(html)
    || /<a\b[^>]*class=["'][^"']*\bskip-link\b[^"']*["'][^>]*href=["']#main-content["'][^>]*>/i.test(html);
}

function hasMainTarget(html) {
  return /id=["']main-content["']/i.test(html);
}

function hasAdminSharedCss(html) {
  return /<link\b[^>]*href=["']\/pages\/css\/admin-shared\.css(?:\?[^"']*)?["'][^>]*>/i.test(html);
}

function hasAdminCore(html) {
  return /<script\b[^>]*src=["']\/js\/admin-core\.js(?:\?[^"']*)?["'][^>]*><\/script>/i.test(html);
}

function hasAdminNav(html) {
  return /<script\b[^>]*src=["']\/js\/admin-nav\.js(?:\?[^"']*)?["'][^>]*><\/script>/i.test(html);
}

function hasNoindexRobots(html) {
  return /<meta\b[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex[^"']*["'][^>]*>/i.test(html);
}

function isAdminPage(rel) {
  return /^admin[^/]*\.html$/i.test(rel);
}

function isLegacyAlias(rel) {
  return legacyAliasRedirects.has(rel);
}

// The admin sign-in (login.html) has its own small header since November 2026,
// not the public site's chrome: it needs a title, noindex, a skip link and a
// main landmark.
function validateLoginPage(rel, html) {
  const issues = [];
  if (!hasTitle(html)) issues.push('missing non-empty <title>');
  if (!hasNoindexRobots(html)) issues.push('missing noindex robots meta');
  if (!hasSkipLink(html)) issues.push('missing skip link to #main-content');
  if (!hasMainTarget(html)) issues.push('missing #main-content target');
  return issues;
}

function validatePublicPage(rel, html) {
  const issues = validateSharedMeta(html);

  if (!hasTitle(html)) issues.push('missing non-empty <title>');

  // A page carries its navigation one of two ways, and both are in use: a static
  // <header class="site-header"> written into the HTML, or an empty #site-header
  // div that /vergo-public-shell.js fills in. Only the second needs the shell.
  const shellMount = hasHeaderShellMount(html);
  if (!shellMount && !hasStaticHeader(html)) {
    issues.push('missing site header: needs a static <header class="site-header"> or a #site-header shell mount');
  }
  if (shellMount && !hasEmptyHeaderShellMount(html)) {
    issues.push('#site-header shell mount must be empty; shared navigation is injected by /vergo-public-shell.js');
  }
  if (shellMount && !hasPublicShell(html)) {
    issues.push('missing /vergo-public-shell.js, which the #site-header shell mount depends on');
  }
  if (!hasFooterShellMount(html)) issues.push('missing footer[role="contentinfo"] shell mount');
  // Every public page uses the shared server-rendered header and footer.
  if (!hasSharedChrome(html)) {
    issues.push('missing the shared header/footer (<!--#header--> and <!--#footer-->)');
  }
  if (!hasSkipLink(html)) issues.push('missing skip link to #main-content');
  if (!hasMainTarget(html)) issues.push('missing #main-content target');

  return issues;
}

// Admin pages are noindex, so the search and sharing tags public pages need
// (description, canonical, og:*) have no job there.
function validateAdminPage(rel, html) {
  const issues = [];

  const titleMatch = html.match(/<title>([^<]*)<\/title>/i);
  const title = titleMatch ? titleMatch[1].trim() : '';

  if (!title) issues.push('missing non-empty <title>');
  if (!hasNoindexRobots(html)) issues.push('missing noindex robots meta');
  if (!hasAdminSharedCss(html)) issues.push('missing /pages/css/admin-shared.css');
  if (!hasAdminCore(html)) issues.push('missing /js/admin-core.js');
  if (!hasAdminNav(html)) issues.push('missing /js/admin-nav.js');

  return issues;
}

function main() {
  if (!fs.existsSync(publicRoot)) {
    console.error(`ERROR: public root not found: ${publicRoot}`);
    process.exit(2);
  }

  const htmlFiles = walkDir(publicRoot)
    .map((abs) => ({
      abs,
      rel: toPosix(path.relative(publicRoot, abs)),
      html: isAdminPage(toPosix(path.relative(publicRoot, abs)))
        ? fs.readFileSync(abs, 'utf8')
        : renderPublicSource(fs.readFileSync(abs, 'utf8'), abs, publicRoot),
    }))
    .sort((a, b) => a.rel.localeCompare(b.rel));

  /** @type {{ rel: string, kind: string, issues: string[] }[]} */
  const failures = [];
  let publicCount = 0;
  let adminCount = 0;
  let ignoredCount = 0;

  for (const file of htmlFiles) {
    // public/scheduling/ is the built VERGO Scheduling app, not a site page.
    if (file.rel.startsWith('scheduling/')) {
      ignoredCount += 1;
      continue;
    }
    if (isLegacyAlias(file.rel)) {
      ignoredCount += 1;
      continue;
    }

    if (isAdminPage(file.rel)) {
      adminCount += 1;
      const issues = validateAdminPage(file.rel, file.html);
      if (issues.length) failures.push({ rel: file.rel, kind: 'admin', issues });
      continue;
    }

    publicCount += 1;
    const issues = file.rel === 'login.html' ? validateLoginPage(file.rel, file.html) : validatePublicPage(file.rel, file.html);
    if (issues.length) failures.push({ rel: file.rel, kind: 'public', issues });
  }

  console.log(`Total HTML files found: ${htmlFiles.length}`);
  console.log(`Public pages checked: ${publicCount}`);
  console.log(`Admin pages checked: ${adminCount}`);
  console.log(`Ignored legacy alias pages: ${ignoredCount}`);
  for (const [rel, target] of legacyAliasRedirects.entries()) {
    console.log(`- ${rel} -> ${target}`);
  }

  console.log('');
  if (!failures.length) {
    console.log('All checked pages passed consistency validation.');
    console.log('How to run: npm run validate:pages');
    return;
  }

  console.log(`Pages with consistency issues: ${failures.length}`);
  for (const failure of failures) {
    console.log(`- ${failure.rel} [${failure.kind}]`);
    for (const issue of failure.issues) {
      console.log(`  - ${issue}`);
    }
  }

  console.log('');
  console.log('How to run: npm run validate:pages');
  process.exitCode = 1;
}

main();
