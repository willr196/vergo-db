#!/usr/bin/env node
/**
 * Asks the IndexNow search engines to recrawl vergoltd.com now, rather than
 * whenever they next come round. Bing is the one that matters: its index also
 * feeds DuckDuckGo, Yahoo, Ecosia and the AI assistants that search through
 * Bing. Yandex, Seznam, Naver and Yep share the submissions. Google doesn't take
 * IndexNow; it reads the sitemap (Search Console).
 *
 * Run it after a deploy that changes public pages:
 *
 *   node tools/indexnow.mjs                every sitemap page, plus the retired
 *                                          URLs that now 301 (LEGACY_REDIRECTS
 *                                          in apps/api/src/index.ts), so the
 *                                          engines drop their old copies
 *   node tools/indexnow.mjs /hire /about   just these paths
 *   node tools/indexnow.mjs --dry-run      list the URLs, send nothing
 *
 * The key is the 32-character file in apps/api/public/ (<key>.txt, served at
 * https://vergoltd.com/<key>.txt): an engine fetches it to check the request
 * came from the site. It isn't a secret. Submitting a URL only asks for a
 * recrawl; what gets indexed is still whatever the page serves.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = 'vergoltd.com';
const ORIGIN = `https://${HOST}`;
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apiDir = path.join(repo, 'apps', 'api');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const only = args.filter((a) => a.startsWith('/'));

// process.exit() with fetch's sockets still open trips a libuv assertion on
// Windows, so main() returns the exit code and Node exits when it's done.
async function main() {
  const keyFile = fs.readdirSync(path.join(apiDir, 'public')).find((f) => /^[0-9a-f]{32}\.txt$/.test(f));
  if (!keyFile) {
    console.error('No IndexNow key file (<32 hex characters>.txt) in apps/api/public.');
    return 1;
  }
  const key = keyFile.slice(0, -'.txt'.length);
  const keyLocation = `${ORIGIN}/${keyFile}`;

  let urls;
  if (only.length) {
    urls = only.map((p) => ORIGIN + p);
  } else {
    const sitemap = await (await fetch(`${ORIGIN}/sitemap.xml`)).text();
    const pages = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    if (!pages.length) throw new Error(`${ORIGIN}/sitemap.xml listed no pages`);
    const source = fs.readFileSync(path.join(apiDir, 'src', 'index.ts'), 'utf8');
    const block = source.match(/export const LEGACY_REDIRECTS[^{]*\{([\s\S]*?)\r?\n\};/);
    if (!block) throw new Error('LEGACY_REDIRECTS not found in apps/api/src/index.ts');
    // Each retired path redirects in both forms, bare and .html (the old site's).
    const retired = [...block[1].matchAll(/^\s*'(\/[^']*)':/gm)].flatMap((m) => [ORIGIN + m[1], `${ORIGIN}${m[1]}.html`]);
    urls = [...new Set([...pages, `${ORIGIN}/index.html`, ...retired])];
  }

  if (dryRun) {
    console.log(urls.join('\n'));
    console.log(`\n${urls.length} URLs; key file ${keyLocation}. Dry run: nothing sent.`);
    return 0;
  }

  // Every engine checks the key against the live file, so a missing or stale one
  // would get the whole batch refused. Check it first: it only exists once deployed.
  const live = await fetch(keyLocation);
  if (!live.ok || (await live.text()).trim() !== key) {
    console.error(`${keyLocation} isn't live yet (HTTP ${live.status}). Deploy first, then run this again.`);
    return 1;
  }

  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host: HOST, key, keyLocation, urlList: urls }),
  });
  const meaning = {
    200: 'accepted',
    202: 'received; the key is still being checked, which is normal the first time',
    400: 'bad request',
    403: 'key not valid for this host',
    422: 'a URL is not on this host',
    429: 'too many requests: try again later',
  }[res.status] || 'unexpected response';
  console.log(`IndexNow: HTTP ${res.status}, ${meaning}. ${urls.length} URLs submitted.`);
  if (res.status >= 400) {
    console.log(await res.text());
    return 1;
  }
  return 0;
}

process.exitCode = await main();
