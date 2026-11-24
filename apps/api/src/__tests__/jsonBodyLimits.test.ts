import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';

process.env.NODE_ENV = 'test';
process.env.PORT = '0';
// Nothing listens here: no route in these tests should get as far as the database.
process.env.DATABASE_URL = 'postgresql://nobody:nothing@127.0.0.1:1/vergo_test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-please-change';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-jwt-refresh-secret-please-change';
process.env.WEB_ORIGIN = process.env.WEB_ORIGIN || 'http://localhost:8080';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { default: app } = require('../index');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { jsonShapeProblem, MAX_ARRAY_ITEMS, MAX_TOTAL_ITEMS } = require('../middleware/jsonShape');

let base = '';
let server: any;

test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.after(() => new Promise((resolve) => server.close(resolve)));

const post = (path: string, body: string) =>
  fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });

test('the shape check passes every real form and refuses oversized lists', () => {
  // The contact form, an Ops booking with dates, a candidate group at its 500 cap.
  assert.equal(jsonShapeProblem({ name: 'Sam', roles: ['Bar staff'], staffCount: 4, message: 'Hello there' }), null);
  assert.equal(jsonShapeProblem({ dates: Array(366).fill('2026-12-01'), venueAddresses: ['1 High St'] }), null);
  assert.equal(jsonShapeProblem({ applicationIds: Array(500).fill('cm123') }), null);
  // Big uploads are one long string, not many items.
  assert.equal(jsonShapeProblem({ sql: 'x'.repeat(4_500_000), commit: false }), null);
  assert.equal(jsonShapeProblem(undefined), null);
  assert.equal(jsonShapeProblem(Buffer.alloc(50_000)), null, 'a raw body is bytes, not items');

  assert.match(jsonShapeProblem({ roles: Array(MAX_ARRAY_ITEMS + 1).fill(0) }) || '', /list/);
  // Many lists each under the cap still add up.
  const nested = { rows: Array(30).fill(0).map(() => Array(MAX_ARRAY_ITEMS - 1).fill(0)) };
  assert.ok(30 * (MAX_ARRAY_ITEMS - 1) > MAX_TOTAL_ITEMS);
  assert.ok(jsonShapeProblem(nested));
  // So do keys.
  const wide: Record<string, number> = {};
  for (let i = 0; i <= MAX_TOTAL_ITEMS; i++) wide[`k${i}`] = i;
  assert.ok(jsonShapeProblem({ settings: wide }));
});

// 23 November 2026: zod 3 builds an issue for every bad item before it applies
// .max(), and this one request ran the API out of memory (259MB heap, as on Fly).
test('a long list of bad items to the public contact form is refused before validation', async () => {
  const list = (n: number) => '{"roles":[' + Array(n).fill('0').join(',') + ']}';
  // The 5MB body that crashed it: now over a form route's size limit.
  const crash = await post('/api/v1/contact/staff-request', list(2_500_000));
  assert.equal(crash.status, 413);
  assert.deepEqual(await crash.json(), { ok: false, error: 'Request too large' });

  // Within the size limit, the list is still refused for its length.
  const body = list(200_000);
  assert.ok(body.length < 512 * 1024, 'inside the 512kb limit');
  const heapBefore = process.memoryUsage().heapUsed;
  const res = await post('/api/v1/contact/staff-request', body);
  assert.equal(res.status, 413);
  assert.deepEqual(await res.json(), { ok: false, error: 'Too many items in the request' });
  assert.ok(process.memoryUsage().heapUsed - heapBefore < 50e6, 'no per-item validation');
});

test('a small form still reaches its route', async () => {
  const res = await post('/api/v1/contact/staff-request', JSON.stringify({ roles: ['Bar staff'] }));
  assert.notEqual(res.status, 413);
});

test('a form route takes 512kb; only the upload routes take more', async () => {
  const body = (bytes: number) => JSON.stringify({ message: 'x'.repeat(bytes) });
  // The longest text field (an Ops document template) fits with room to spare.
  assert.notEqual((await post('/api/v1/contact/general', body(400_000))).status, 413);
  assert.equal((await post('/api/v1/contact/general', body(600_000))).status, 413);
  // 600kb is refused on a form but reaches an upload route (which then wants a login).
  for (const path of ['/api/v1/user/profile/avatar', '/api/v1/admin/right-to-work/abc', '/api/v1/applications/abc/email', '/api/v1/ops/legacy-import', '/api/v1/scheduling/restore']) {
    assert.notEqual((await post(path, body(600_000))).status, 413, path);
  }
  // A 10MB document is within the right-to-work limit, not the attachment one.
  assert.notEqual((await post('/api/v1/admin/right-to-work/abc', body(13_000_000))).status, 413);
  assert.equal((await post('/api/v1/applications/abc/email', body(6_000_000))).status, 413);
});

test('a body over the size limit is a 413 and broken JSON a 400, not a 500', async () => {
  const tooBig = await post('/api/v1/contact/general', JSON.stringify({ message: 'x'.repeat(5 * 1024 * 1024 + 10) }));
  assert.equal(tooBig.status, 413);
  assert.deepEqual(await tooBig.json(), { ok: false, error: 'Request too large' });

  const broken = await post('/api/v1/contact/general', '{"name": "Sam",');
  assert.equal(broken.status, 400);
  assert.deepEqual(await broken.json(), { ok: false, error: 'Invalid JSON' });
});
