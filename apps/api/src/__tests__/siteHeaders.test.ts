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

test('pages offer a home-screen icon, and fonts come from this site only', async () => {
  const home = await get('/');
  // Local asset links carry a ?v= version once rendered.
  assert.match(home.body, /<link rel="manifest" href="\/site\.webmanifest(\?v=[0-9a-f]+)?">/);
  assert.match(home.body, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png(\?v=[0-9a-f]+)?">/);
  const manifest = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'site.webmanifest'), 'utf8'));
  for (const icon of manifest.icons) assert.ok(fs.existsSync(path.join(PUBLIC, icon.src)), icon.src);

  const csp = String(home.headers['content-security-policy']);
  assert.doesNotMatch(csp, /fonts\.googleapis|fonts\.gstatic/);
  for (const file of fs.readdirSync(PUBLIC).filter((f) => /^(admin.*|login)\.html$/.test(f))) {
    const html = fs.readFileSync(path.join(PUBLIC, file), 'utf8');
    assert.doesNotMatch(html, /fonts\.googleapis/, `${file} still loads Google Fonts`);
    assert.match(html, /\/pages\/css\/admin-fonts\.css/, `${file} is missing the admin fonts`);
  }
});

test('the phone number in the focused header reads "Call" on small screens and keeps its full name', async () => {
  const quote = await get('/hire/quote');
  assert.match(quote.body, /<a class="nav-call" href="tel:[^"]+" aria-label="Call [^"]+"><span class="nav-call-short" aria-hidden="true">Call<\/span><span class="nav-call-number">/);
});
