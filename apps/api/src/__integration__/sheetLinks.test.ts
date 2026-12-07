/**
 * Google Sheets in the admin (/ops/sheets, ops/sheetLinks.ts) against a real
 * database, with Google faked: linking a tab, the guessed mapping, a client
 * typed once for every row, preview then import as past shifts (each line
 * keeps its sheet row), a second import adding nothing, and the errors an
 * admin sees (not shared, already linked, wrong purpose).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { generateKeyPairSync } from 'node:crypto';

import { prisma, resetDatabase, disconnect, csrfHeaders, inject } from './helpers';
import { setSheetsTestDoubles } from '../services/googleSheets';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ADMIN_TEST_SESSION_ID } = require('../testing/csrf');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { londonDateKey, addDays } = require('../ops/time');

function createApp() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const opsApi = require('../routes/ops').default;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const cookieParser = require('cookie-parser');
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use((req: any, _res: any, next: any) => {
    req.session = req.headers['x-test-as'] === 'admin' ? { id: ADMIN_TEST_SESSION_ID, username: 'will', isAdmin: true } : undefined;
    next();
  });
  app.use('/api/v1/ops', opsApi);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ ok: false, error: String(err?.message ?? err) }));
  return app;
}

const app = createApp();
const admin = (method: string, url: string, body?: unknown, as: string | null = 'admin') =>
  inject(app, { method, url: `/api/v1/ops${url}`, headers: { ...csrfHeaders(), ...(as ? { 'x-test-as': as } : {}) }, body });
const ok = (res: { statusCode: number; body: any }, status = 200) => {
  assert.equal(res.statusCode, status, JSON.stringify(res.body).slice(0, 800));
  return res.body.data;
};

const ID = '1PopcornHoursSheetIdAbcdefghijk_0123';
const EMAIL = 'vergo-sheets@vergo-admin.iam.gserviceaccount.com';
const day = addDays(londonDateKey(new Date()), -10);
const [y, m, d] = day.split('-');

/** The sheet as Google would show it: a title line, headers, rows, a total. */
let values: string[][] = [];
function fakeGoogle() {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  return (async (url: string) => {
    if (url.includes('oauth2')) return json(200, { access_token: 'tok', expires_in: 3600 });
    if (url.includes('NOTSHARED')) return json(403, { error: { message: 'The caller does not have permission' } });
    if (url.includes('/values/')) return json(200, { values });
    return json(200, { properties: { title: 'Popcorn – weekly hours & pay' }, sheets: [{ properties: { sheetId: 0, title: 'Hours', index: 0 } }, { properties: { sheetId: 55, title: 'Notes', index: 1 } }] });
  }) as typeof fetch;
}

test.before(() => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  setSheetsTestDoubles({ fetch: fakeGoogle(), account: { client_email: EMAIL, private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, token_uri: 'https://oauth2.googleapis.com/token' } });
});

test.beforeEach(async () => {
  await resetDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "SheetLink", "OpsSetting", "AuditLog", "OpsBookingCost", "OpsBookingSeries", "OpsBooking", "OpsRequirement", "WorkerProfile" RESTART IDENTITY CASCADE');
  values = [
    ['Popcorn hours, December'],
    ['Staff', 'Date', 'Hrs', 'Rate', 'Paid'],
    ['Ana Smith', `${d}/${m}/${y}`, '6', '£14.00', ''],
    ['Bo Jones', `${d}/${m}/${y}`, '4.5', '£14.00', `${d}/${m}/${y}`],
    ['Nobody Known', `${d}/${m}/${y}`, '3', '£14.00', ''],
    [],
    ['', '', '13.5', '', ''],
  ];
});

test.after(async () => {
  setSheetsTestDoubles();
  await disconnect();
});

test('link a tab, map it, preview, import, and a second import adds nothing', async () => {
  let n = 0;
  for (const [firstName, lastName] of [['Ana', 'Smith'], ['Bo', 'Jones']]) {
    ok(await admin('POST', '/workers', { firstName, lastName, email: `w${++n}@example.com` }), 201);
  }
  ok(await admin('POST', '/clients', { companyName: 'Popcorn Events Ltd', contactName: 'Jo Bloggs', email: 'c@example.com', clientType: 'BUSINESS_HIRER', industry: 'Hospitality' }), 201);

  const list0 = ok(await admin('GET', '/sheets'));
  assert.equal(list0.configured, true);
  assert.equal(list0.serviceEmail, EMAIL);

  const link = ok(await admin('POST', '/sheets', { link: `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`, purpose: 'shift_import' }), 201);
  assert.equal(link.name, 'Popcorn – weekly hours & pay – Hours');
  assert.equal(link.rowCount, 4, 'the total line is a row in the copy');

  const again = await admin('POST', '/sheets', { link: `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0` });
  assert.equal(again.statusCode, 409);

  const open = ok(await admin('GET', `/sheets/${link.id}`));
  assert.deepEqual(open.headers, ['Staff', 'Date', 'Hrs', 'Rate', 'Paid']);
  assert.equal(open.headerRow, null);
  assert.deepEqual(open.mapping, { date: { col: 'Date' }, worker_name: { col: 'Staff' }, hours: { col: 'Hrs' }, pay_rate: { col: 'Rate' }, paid_on: { col: 'Paid' } });

  const noClient = await admin('POST', `/sheets/${link.id}/import`, {});
  assert.equal(noClient.statusCode, 400);
  assert.match(noClient.body.error, /Map these first: client/);

  ok(await admin('PATCH', `/sheets/${link.id}`, { mapping: { ...open.mapping, client: { value: 'Popcorn' } } }));

  const preview = ok(await admin('POST', `/sheets/${link.id}/import`, { pullFirst: true }));
  assert.equal(preview.committed, false);
  assert.deepEqual(preview.lines.map((l: any) => [l.sheetRow, l.result]), [[3, 'import'], [4, 'import'], [5, 'no_worker']]);
  assert.deepEqual(preview.notLines, [7], 'the totals line is left out, and said so');
  assert.equal(preview.summary.pay, '147.00');

  const done = ok(await admin('POST', `/sheets/${link.id}/import`, { commit: true }), 201);
  assert.equal(done.created, 2);
  const shifts = await prisma.booking.findMany({ where: { eventDate: new Date(`${day}T00:00:00.000Z`) }, select: { staffPaidAt: true, staffPayRate: true } });
  assert.equal(shifts.length, 2);
  assert.equal(shifts.filter((s) => s.staffPaidAt).length, 1);

  const second = await admin('POST', `/sheets/${link.id}/import`, { commit: true });
  assert.equal(second.statusCode, 409);
  assert.deepEqual(second.body.lines.map((l: any) => l.result), ['duplicate', 'duplicate', 'no_worker']);

  const audit = await prisma.auditLog.findMany({ where: { entityType: 'SheetLink' }, select: { action: true }, orderBy: { at: 'asc' } });
  assert.deepEqual(audit.map((a) => a.action), ['SHEET_LINKED', 'SHEET_UPDATED', 'SHEET_IMPORTED']);
});

test('a tab can be switched, a reference sheet does not import, unlinking leaves nothing', async () => {
  const link = ok(await admin('POST', '/sheets', { link: ID, name: 'Rota' }), 201);
  assert.equal(link.purpose, 'reference');
  assert.equal(link.sheetGid, 0, 'no gid in the link: the first tab');

  const wrong = await admin('POST', `/sheets/${link.id}/import`, {});
  assert.equal(wrong.statusCode, 400);
  assert.match(wrong.body.error, /for reference/);

  values = [['Venue', 'Contact'], ['Hall', 'Sam']];
  const switched = ok(await admin('PATCH', `/sheets/${link.id}`, { sheetGid: 55 }));
  assert.equal(switched.repulled, true);
  const open = ok(await admin('GET', `/sheets/${link.id}`));
  assert.equal(open.tabTitle, 'Notes');
  assert.deepEqual(open.rows, [{ r: 2, c: ['Hall', 'Sam'] }]);

  assert.equal((await admin('PATCH', `/sheets/${link.id}`, { sheetGid: 999 })).statusCode, 400);

  ok(await admin('DELETE', `/sheets/${link.id}`));
  assert.equal(await prisma.sheetLink.count(), 0);
});

test('a sheet not shared with the service account says who to share it with', async () => {
  const res = await admin('POST', '/sheets', { link: `https://docs.google.com/spreadsheets/d/NOTSHARED_abcdefghijklmnop/edit` });
  assert.equal(res.statusCode, 403);
  assert.match(res.body.error, new RegExp(`Share it with ${EMAIL.replace(/\./g, '\\.')}`));
  assert.equal((await admin('POST', '/sheets', { link: 'https://example.com/x' })).statusCode, 400);
  assert.equal((await admin('GET', '/sheets', undefined, null)).statusCode, 401);
});
