import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Duplex } from 'node:stream';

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
const { default: app } = require('../index');

class MockSocket extends Duplex {
  public chunks: Buffer[] = [];
  public remoteAddress = '127.0.0.1';
  public encrypted = false;

  constructor() {
    // A stream's default 16KB highWaterMark applies backpressure once the
    // response passes it, and nothing here ever drains, so the write stalls
    // and the 'finish' inject() waits on never fires. A page only has to
    // outgrow 16KB for its test to hang rather than fail, which is what
    // happened when new JSON-LD pushed the CSP header up by ~530 bytes and
    // carried /hire/quote over the line. Buffer the whole response instead.
    super({ highWaterMark: 1024 * 1024 });
  }

  _read() {}

  _write(chunk: any, _encoding: BufferEncoding, callback: (error?: Error | null) => void) {
    this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    callback(null);
  }
}

async function inject(appInstance: any, opts: { method: string; url: string; headers?: Record<string, string> }) {
  const socket = new MockSocket();
  const req = new http.IncomingMessage(socket as any);
  req.method = opts.method;
  req.url = opts.url;
  req.headers = {};

  for (const [k, v] of Object.entries(opts.headers || {})) {
    req.headers[k.toLowerCase()] = v;
  }

  const res = new http.ServerResponse(req);
  res.assignSocket(socket as any);

  return await new Promise<{ statusCode: number; headers: http.OutgoingHttpHeaders; body: string }>((resolve, reject) => {
    res.on('finish', () => {
      const raw = Buffer.concat(socket.chunks).toString('utf8');
      const body = raw.includes('\r\n\r\n') ? raw.split('\r\n\r\n').slice(1).join('\r\n\r\n') : raw;
      resolve({ statusCode: res.statusCode, headers: res.getHeaders(), body });
      socket.destroy();
    });
    res.on('error', reject);
    appInstance.handle(req, res);
    process.nextTick(() => req.emit('end'));
  });
}

test('legacy hire-us routes redirect permanently to hire', async () => {
  const res = await inject(app, { method: 'GET', url: '/hire-us' });

  assert.equal(res.statusCode, 301);
  assert.equal(res.headers.location, '/hire');
});

test('legacy hire-staff routes redirect permanently to hire', async () => {
  const res = await inject(app, { method: 'GET', url: '/hire-staff' });

  assert.equal(res.statusCode, 301);
  assert.equal(res.headers.location, '/hire');
});

test('retired rates page redirects permanently to the booking form', async () => {
  const res = await inject(app, { method: 'GET', url: '/rates' });

  assert.equal(res.statusCode, 301);
  assert.equal(res.headers.location, '/book');
});

test('the weddings and New Year pages redirect, along with their older addresses (owner, 30 Dec 2026)', async () => {
  for (const [from, to] of [['/hire/weddings', '/hire/private-parties'], ['/weddings', '/hire/private-parties'], ['/special-events/new-years-eve', '/book']]) {
    const res = await inject(app, { method: 'GET', url: from });
    assert.equal(res.statusCode, 301, from);
    assert.equal(res.headers.location, to, from);
  }
});

test('old blog URLs still in Google redirect permanently to their closest page', async () => {
  const res1 = await inject(app, { method: 'GET', url: '/blog/event-staffing-costs-london-2024' });
  const res2 = await inject(app, { method: 'GET', url: '/blog/how-to-hire-bartenders-london' });
  const res3 = await inject(app, { method: 'GET', url: '/jobs' });

  assert.equal(res1.statusCode, 301);
  assert.equal(res1.headers.location, '/book');
  assert.equal(res2.statusCode, 301);
  // Bartending has its own page again (SEO Run 1, Dec 2026).
  assert.equal(res2.headers.location, '/hire/bar-staff');
  assert.equal(res3.statusCode, 301);
  assert.equal(res3.headers.location, '/work');
});

test('every legacy URL redirects in one hop to a page that serves', async () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { LEGACY_REDIRECTS } = require('../index') as { LEGACY_REDIRECTS: Record<string, string> };
  assert.ok(Object.keys(LEGACY_REDIRECTS).length > 0);

  for (const [from, to] of Object.entries(LEGACY_REDIRECTS)) {
    for (const url of [from, `${from}.html`]) {
      const res = await inject(app, { method: 'GET', url });
      assert.equal(res.statusCode, 301, `${url} should 301`);
      assert.equal(res.headers.location, to, `${url} should go to ${to}`);
    }

    const target = await inject(app, { method: 'GET', url: to });
    assert.equal(target.statusCode, 200, `${from} redirects to ${to}, which must serve 200 rather than hop again`);
    assert.ok(!LEGACY_REDIRECTS[to.split(/[?#]/)[0]], `${from} redirects to ${to}, which is itself a redirect`);
  }
});

test('old service URLs land on the service pages in one hop, and the pages themselves serve', async () => {
  const moved: Record<string, string> = {
    '/waiting-staff-london': '/hire/waiting-staff',
    '/temporary-bar-staff-london': '/hire/bar-staff',
    '/kitchen-porters-london': '/hire/kitchen-porters',
    '/corporate-event-staff-london': '/hire/corporate-events',
    '/blog/how-to-hire-bartenders-london': '/hire/bar-staff',
    '/blog/bartender-to-guest-ratio': '/hire/bar-staff',
    '/blog/corporate-event-planning-checklist': '/hire/corporate-events',
  };
  for (const [from, to] of Object.entries(moved)) {
    const res = await inject(app, { method: 'GET', url: from });
    assert.equal(res.statusCode, 301, `${from} should 301`);
    assert.equal(res.headers.location, to, `${from} should go to ${to}`);
  }
  for (const url of ['/hire/production-catering', '/hire/corporate-events', '/hire/bar-staff', '/hire/waiting-staff', '/hire/kitchen-porters', '/hire/regular-staff']) {
    const res = await inject(app, { method: 'GET', url });
    assert.equal(res.statusCode, 200, `${url} should serve`);
    const old = await inject(app, { method: 'GET', url: `${url}.html` });
    assert.equal(old.statusCode, 301, `${url}.html should 301`);
    assert.equal(old.headers.location, url);
  }
});

test('the old /apply URL goes to the worker application form', async () => {
  const res = await inject(app, { method: 'GET', url: '/apply' });
  assert.equal(res.statusCode, 301);
  assert.equal(res.headers.location, '/work/apply');
});

test('legacy redirects keep the query string', async () => {
  const res = await inject(app, { method: 'GET', url: '/user-login?verified=true' });
  assert.equal(res.statusCode, 301);
  assert.equal(res.headers.location, '/staff/login?verified=true');
});

test('a reset link from an older email reaches the set-password page with its token', async () => {
  const token = 'a'.repeat(64);
  const res = await inject(app, { method: 'GET', url: `/reset-password?token=${token}` });
  assert.equal(res.statusCode, 301);
  assert.equal(res.headers.location, `/staff/set-password?token=${token}`);
});

test('job links from old alert emails land on /work', async () => {
  const res = await inject(app, { method: 'GET', url: '/jobs/abc123' });
  assert.equal(res.statusCode, 301);
  assert.equal(res.headers.location, '/work');
});

test('pages link stylesheets and scripts by content hash, and those URLs cache for a year', async () => {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  try {
    for (const page of ['/', '/hire', '/special-events/christmas']) {
      const html = await (await fetch(`http://127.0.0.1:${port}${page}`)).text();
      const css = html.match(/href="(\/vergo-site\.css\?v=[0-9a-f]{10})"/);
      assert.ok(css, `${page} links a versioned vergo-site.css`);
      assert.doesNotMatch(html, /fonts\.googleapis\.com/, `${page} no longer loads Google Fonts`);

      const res = await fetch(`http://127.0.0.1:${port}${css[1]}`);
      await res.arrayBuffer();
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    }

    const font = await fetch(`http://127.0.0.1:${port}/fonts/work-sans-latin.woff2`);
    await font.arrayBuffer();
    assert.equal(font.status, 200);
    assert.equal(font.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('stylesheets and scripts revalidate rather than cache for a week', async () => {
  // A real server: static files stream, and the mock socket above never sees
  // the stream finish.
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  try {
    for (const url of ['/vergo-site.css', '/vergo-site-config.js']) {
      const res = await fetch(`http://127.0.0.1:${port}${url}`);
      await res.arrayBuffer();
      assert.equal(res.status, 200, url);
      assert.equal(res.headers.get('cache-control'), 'public, no-cache', url);
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('pages revalidate on every view, and only vergoltd.com is indexable', async () => {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  try {
    const base = `http://127.0.0.1:${port}`;
    const page = await fetch(`${base}/`, { headers: { 'x-forwarded-host': 'vergoltd.com' } });
    const html = await page.text();
    assert.equal(page.headers.get('cache-control'), 'public, max-age=0, s-maxage=60, stale-while-revalidate=30');
    assert.equal(page.headers.get('x-robots-tag'), null, 'the real domain stays indexable');
    // Any versioned asset will do: the site stylesheet is on every page.
    const asset = html.match(/href="(\/vergo-site\.css\?v=[0-9a-f]{10})"/);
    assert.ok(asset, 'the stylesheet is versioned');
    {
      const res = await fetch(base + asset[1]);
      await res.arrayBuffer();
      assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    }

    const origin = await fetch(`${base}/hire`, { headers: { 'x-forwarded-host': 'vergo-app.fly.dev' } });
    await origin.text();
    assert.equal(origin.headers.get('x-robots-tag'), 'noindex');

    const admin = await fetch(`${base}/admin.html`, { headers: { 'x-forwarded-host': 'vergoltd.com' }, redirect: 'manual' });
    await admin.arrayBuffer();
    assert.equal(admin.headers.get('x-robots-tag'), 'noindex');

    for (const file of ['/sitemap.xml', '/robots.txt']) {
      const res = await fetch(base + file);
      await res.arrayBuffer();
      assert.equal(res.headers.get('cache-control'), 'public, max-age=300', file);
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('every server-rendered page serves, and its old .html URL redirects to it', async () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { VIEW_ROUTES } = require('../site/view') as { VIEW_ROUTES: Array<{ path: string; view: string }> };
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  try {
    for (const route of VIEW_ROUTES) {
      const res = await fetch(`http://127.0.0.1:${port}${route.path}`);
      const html = await res.text();
      assert.equal(res.status, 200, route.path);
      assert.match(res.headers.get('content-type') || '', /text\/html/, route.path);
      assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, `${route.path} has one h1`);
      assert.ok(html.includes(`<link rel="canonical" href="https://vergoltd.com${route.path === '/' ? '/' : route.path}">`), `${route.path} canonical`);

      // Every inline script the page carries is allowed by the CSP it was sent with.
      const csp = res.headers.get('content-security-policy') || '';
      for (const m of html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
        if (!m[1].trim()) continue;
        const hash = require('node:crypto').createHash('sha256').update(m[1], 'utf8').digest('base64');
        assert.ok(csp.includes(`'sha256-${hash}'`), `${route.path}: inline script allowed by CSP`);
      }

      if (route.path !== '/') {
        const old = await fetch(`http://127.0.0.1:${port}${route.path}.html`, { redirect: 'manual' });
        assert.equal(old.status, 301, `${route.path}.html`);
        assert.equal(old.headers.get('location'), route.path);
      }
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('the sitemap lists every indexable page, and only pages that serve', async () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { sitemapPaths } = require('../site/sitemap') as { sitemapPaths: () => string[] };
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { VIEW_ROUTES } = require('../site/view') as { VIEW_ROUTES: Array<{ path: string }> };
  const listed = new Set(sitemapPaths());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  try {
    const xml = await (await fetch(`http://127.0.0.1:${port}/sitemap.xml`)).text();
    assert.equal([...xml.matchAll(/<loc>/g)].length, listed.size);

    for (const p of listed) {
      const res = await fetch(`http://127.0.0.1:${port}${p}`, { redirect: 'manual' });
      const html = await res.text();
      assert.equal(res.status, 200, `${p} is in the sitemap, so it must serve`);
      assert.doesNotMatch(html, /<meta name="robots" content="[^"]*noindex/, `${p} is in the sitemap, so it can't be noindex`);
      assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, `${p} has exactly one h1`);
      assert.ok(html.includes(`<link rel="canonical" href="https://vergoltd.com${p}">`), `${p} has its own canonical`);
      const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] || '';
      assert.match(title, /\S.* \| VERGO Staffing$/, `${p} has a real title`);
    }

    // And nothing indexable is missing: every template page that isn't noindex.
    for (const route of VIEW_ROUTES) {
      const html = await (await fetch(`http://127.0.0.1:${port}${route.path}`)).text();
      if (/<meta name="robots" content="[^"]*noindex/.test(html)) continue;
      assert.ok(listed.has(route.path), `${route.path} is indexable but not in the sitemap`);
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('an unknown page gets the 404 page, with a 404 status', async () => {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  try {
    const res = await fetch(`http://127.0.0.1:${port}/no-such-page`);
    const html = await res.text();
    assert.equal(res.status, 404);
    assert.match(html, /<title>Page Not Found \| VERGO Staffing<\/title>/);
    assert.match(html, /data-shared-header/);
    assert.match(html, /name="robots" content="noindex, nofollow"/);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
