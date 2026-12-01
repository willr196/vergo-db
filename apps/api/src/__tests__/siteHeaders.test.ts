import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

process.env.NODE_ENV = 'test';
process.env.PORT = '0';
process.env.DATABASE_URL = 'postgresql://nobody:nothing@127.0.0.1:1/vergo_test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-please-change';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-jwt-refresh-secret-please-change';
process.env.WEB_ORIGIN = process.env.WEB_ORIGIN || 'http://localhost:8080';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { default: app } = require('../index');

const PUBLIC = path.resolve(__dirname, '..', '..', '..', 'public');
let server: any;
let port = 0;

test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  port = (server.address() as AddressInfo).port;
});
test.after(() => new Promise((resolve) => server.close(resolve)));

function get(pathname: string, host = 'vergoltd.com'): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: pathname, headers: { Host: host } }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body }));
    }).on('error', reject);
  });
}

test('every response switches off the browser features no page uses', async () => {
  const res = await get('/');
  assert.match(String(res.headers['permissions-policy']), /camera=\(\), microphone=\(\), geolocation=\(\)/);
  // Only names browsers know: interest-cohort made Chrome log a warning on every page.
  assert.doesNotMatch(String(res.headers['permissions-policy']), /interest-cohort/);
});

test('only vergoltd.com is indexable: the fly.dev copy of the site is noindex', async () => {
  assert.equal((await get('/hire', 'vergo-app.fly.dev')).headers['x-robots-tag'], 'noindex');
  assert.equal((await get('/hire', 'vergoltd.com')).headers['x-robots-tag'], undefined);
});

test('there is no logo: a blank tab icon, no home-screen icon, and fonts come from this site only', async () => {
  const home = await get('/');
  // data:, stops browsers asking for /favicon.ico, which would 404.
  assert.match(home.body, /<link rel="icon" href="data:,">/);
  assert.doesNotMatch(home.body, /favicon\.ico|apple-touch-icon|site\.webmanifest|logo\.png/);
  for (const gone of ['favicon.ico', 'apple-touch-icon.png', 'logo.png', 'site.webmanifest', 'images/icons']) {
    assert.ok(!fs.existsSync(path.join(PUBLIC, gone)), `${gone} is back`);
  }

  const csp = String(home.headers['content-security-policy']);
  assert.doesNotMatch(csp, /fonts\.googleapis|fonts\.gstatic/);
  for (const file of fs.readdirSync(PUBLIC).filter((f) => /^(admin.*|login)\.html$/.test(f))) {
    const html = fs.readFileSync(path.join(PUBLIC, file), 'utf8');
    assert.doesNotMatch(html, /fonts\.googleapis/, `${file} still loads Google Fonts`);
    assert.match(html, /\/pages\/css\/admin-fonts\.css/, `${file} is missing the admin fonts`);
  }
});

test('the focused header keeps Call and WhatsApp in view, each with its full name', async () => {
  const book = await get('/book');
  // Icons with visible text on wider screens; the accessible name is always the full one.
  assert.match(book.body, /<a class="quick-icon" href="tel:[^"]+" aria-label="Call [^"]+">/);
  assert.match(book.body, /<a class="quick-icon" href="https:\/\/wa\.me\/\d+" data-whatsapp target="_blank" rel="noopener" aria-label="WhatsApp us \(opens WhatsApp\)">/);
});
