/**
 * The admin's own tab in a Google Sheet (/ops/sheets/export, ops/sheetExport.ts)
 * against a real database, with Google faked: the tab added the first time
 * with a bold frozen header, every shift on People > Hours written to it (and
 * anything left below cleared), written again without adding the tab twice, a
 * sheet shared only as Viewer saying to share it as Editor, a linked tab
 * refused as the place to write, and Stop leaving the tab alone.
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

const ID = '1StaffHoursSheetIdAbcdefghijk_0123';
const VIEWER = '1SharedAsViewerOnlyAbcdefghij_0123';
const EMAIL = 'vergo-sheets@vergo-admin.iam.gserviceaccount.com';

/** What the fake Google holds and was asked to do. */
let tabs: Array<{ sheetId: number; title: string }> = [];
let calls: Array<{ method: string; url: string; body: any }> = [];

function fakeGoogle() {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  return (async (url: string, init: any = {}) => {
    if (url.includes('oauth2')) return json(200, { access_token: 'tok', expires_in: 3600 });
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, url: decodeURIComponent(url), body });
    if (url.includes(VIEWER) && method !== 'GET') return json(403, { error: { message: 'The caller does not have permission' } });
    if (url.includes(':batchUpdate')) {
      for (const r of body.requests) if (r.addSheet) tabs.push({ sheetId: r.addSheet.properties.sheetId, title: r.addSheet.properties.title });
      return json(200, {});
    }
    if (url.includes('/values')) return json(200, {});
    return json(200, { properties: { title: 'VERGO_Staff_hours' }, sheets: tabs.map((t, index) => ({ properties: { ...t, index } })) });
  }) as typeof fetch;
}

test.before(() => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  setSheetsTestDoubles({ fetch: fakeGoogle(), account: { client_email: EMAIL, private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, token_uri: 'https://oauth2.googleapis.com/token' } });
});

test.beforeEach(async () => {
  await resetDatabase();
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "SheetLink", "OpsSetting", "AuditLog", "OpsBookingCost", "OpsBookingSeries", "OpsBooking", "OpsRequirement", "WorkerProfile" RESTART IDENTITY CASCADE');
  tabs = [{ sheetId: 0, title: 'Shifts' }];
  calls = [];
});

test.after(async () => {
  setSheetsTestDoubles();
  await disconnect();
});

test('every shift goes to the admin\'s own tab: added once, written in full, the rest cleared', async () => {
  let n = 0;
  for (const [firstName, lastName] of [['Ana', 'Smith'], ['Bo', 'Jones']]) {
    ok(await admin('POST', '/workers', { firstName, lastName, email: `w${++n}@example.com` }), 201);
  }
  ok(await admin('POST', '/clients', { companyName: 'Popcorn Events Ltd', contactName: 'Jo Bloggs', email: 'c@example.com', clientType: 'BUSINESS_HIRER', industry: 'Hospitality' }), 201);
  const day = addDays(londonDateKey(new Date()), -4);
  const paid = addDays(londonDateKey(new Date()), -1);
  ok(await admin('POST', '/staff-pay/import', { commit: true, csv: [
    'client,date,worker_name,hours,start,finish,break_mins,pay_rate,paid_on,pay_reference',
    `Popcorn,${day},Ana Smith,,09:00,17:30,30,14.5,${paid},Bank 77`,
    `Popcorn,${day},Bo Jones,6,,,,14.5,,`,
  ].join('\r\n') }), 201);

  assert.deepEqual(ok(await admin('GET', '/sheets/export')), { export: null, defaultTab: 'From the admin' });

  const set = ok(await admin('PUT', '/sheets/export', { link: `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0` }));
  assert.equal(set.export.tabTitle, 'From the admin');
  assert.equal(set.export.rows, 2);
  assert.equal(set.export.fileTitle, 'VERGO_Staff_hours');
  assert.equal(set.export.lastError, null);
  assert.match(set.export.url, new RegExp(`${ID}/edit#gid=\\d+`));

  // The tab added with a bold, frozen header; the rows written as typed; what is below and to the right cleared.
  const add = calls.find((c) => c.url.includes(':batchUpdate'))!;
  assert.equal(add.body.requests[0].addSheet.properties.title, 'From the admin');
  assert.equal(add.body.requests[0].addSheet.properties.gridProperties.frozenRowCount, 1);
  assert.equal(add.body.requests[1].repeatCell.cell.userEnteredFormat.textFormat.bold, true);
  const put = calls.find((c) => c.method === 'PUT')!;
  assert.match(put.url, /values\/'From the admin'!A1\?valueInputOption=USER_ENTERED/);
  const [header, ...rows] = put.body.values;
  assert.deepEqual(header.slice(0, 17), ['Date', 'Name', 'Client', 'Job', 'Reference', 'Start', 'Finish', 'Break (min)', 'Hours', 'Rate', 'Pay',
    'Times confirmed', 'Paid', 'Date paid', 'Payment ref', 'From', 'Shift ID']);
  assert.match(header[17], /Written by the VERGO admin/);
  const ana = rows.find((r: any[]) => r[1] === 'Ana Smith');
  assert.deepEqual(ana.slice(0, 16), [day, 'Ana Smith', 'Popcorn Events Ltd', 'Hours from a pay sheet', ana[4], '09:00', '17:30', 30, 8, 14.5, 116, 'Yes', 'Paid', paid, 'Bank 77', 'Ops']);
  const bo = rows.find((r: any[]) => r[1] === 'Bo Jones');
  assert.deepEqual([bo[5], bo[6], bo[7], bo[8], bo[11], bo[12], bo[13]], ['', '', '', 6, 'No', 'Not paid', '']);
  const clear = calls.find((c) => c.url.includes('batchClear'))!;
  assert.deepEqual(clear.body.ranges, ["'From the admin'!A4:ZZ", "'From the admin'!S1:ZZ3"]);

  // Written again: the tab is there, so it is not added twice.
  calls = [];
  const again = ok(await admin('POST', '/sheets/export/run'));
  assert.equal(again.export.rows, 2);
  assert.equal(calls.filter((c) => c.url.includes(':batchUpdate')).length, 0);
  assert.equal(tabs.filter((t) => t.title === 'From the admin').length, 1);

  // Stop: the setting goes, the tab stays, nothing more is written.
  ok(await admin('DELETE', '/sheets/export'));
  assert.equal(ok(await admin('GET', '/sheets/export')).export, null);
  assert.equal((await admin('POST', '/sheets/export/run')).statusCode, 404);
  assert.equal(tabs.filter((t) => t.title === 'From the admin').length, 1);
  const audit = await prisma.auditLog.findMany({ where: { action: { in: ['SHEET_EXPORT_SET', 'SHEET_EXPORT_STOPPED'] } }, orderBy: { at: 'asc' } });
  assert.deepEqual(audit.map((a) => a.action), ['SHEET_EXPORT_SET', 'SHEET_EXPORT_STOPPED']);
});

test('a sheet shared as Viewer says to share it as Editor; a linked tab or a bad link is refused', async () => {
  const res = await admin('PUT', '/sheets/export', { link: `https://docs.google.com/spreadsheets/d/${VIEWER}/edit` });
  assert.equal(res.statusCode, 403);
  assert.match(res.body.error, new RegExp(`Share it with ${EMAIL} as Editor`));
  const kept = ok(await admin('GET', '/sheets/export')).export;
  assert.equal(kept.spreadsheetId, VIEWER, 'kept, so the next hourly try or Write now works once it is shared');
  assert.match(kept.lastError, /as Editor/);

  ok(await admin('POST', '/sheets', { link: `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`, purpose: 'reference' }), 201);
  const clash = await admin('PUT', '/sheets/export', { link: `https://docs.google.com/spreadsheets/d/${ID}/edit`, tabTitle: 'Shifts' });
  assert.equal(clash.statusCode, 409);
  assert.match(clash.body.error, /is linked here/);
  assert.equal((await admin('PUT', '/sheets/export', { link: 'https://example.com/nope' })).statusCode, 400);
  assert.equal((await admin('PUT', '/sheets/export', { link: `https://docs.google.com/spreadsheets/d/${ID}/edit`, tabTitle: 'a/b' })).statusCode, 400);
  assert.equal((await admin('GET', '/sheets/export', undefined, null)).statusCode, 401);
});
