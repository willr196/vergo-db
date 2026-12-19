/**
 * The admin's tabs in a Google Sheet (/ops/sheets/export, ops/sheetExport.ts)
 * against a real database, with a fake Google that keeps each tab's cells:
 * the shift log and Paid check added the first time; settled shifts added to
 * the log; a second run adding only the new shift and filling in the paid
 * cells, with what a person typed (a note, their own row, a changed cell)
 * still there; the Paid check showing who is owed; a sheet shared only as
 * Viewer saying to share it as Editor; a linked tab refused; Stop leaving the
 * tabs alone.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { generateKeyPairSync } from 'node:crypto';

import { prisma, resetDatabase, disconnect, csrfHeaders, inject, truncate } from './helpers';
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

/** What the fake Google holds (each tab's cells, as text) and was asked to do. */
let tabs: Array<{ sheetId: number; title: string }> = [];
let cells: Record<string, string[][]> = {};
let calls: Array<{ method: string; url: string; body: any }> = [];

const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
/** "'Tab'!B3" -> tab, row index, col index */
function cellRef(range: string) {
  const m = /^'((?:[^']|'')+)'(?:!([A-Z]+)(\d+))?/.exec(range)!;
  return { tab: m[1].replace(/''/g, "'"), row: m[3] ? Number(m[3]) - 1 : 0, col: m[2] ? colIndex(m[2]) : 0 };
}
function put(range: string, values: unknown[][]) {
  const { tab, row, col } = cellRef(range);
  const grid = (cells[tab] ??= []);
  values.forEach((r, i) => r.forEach((v, j) => {
    const line = (grid[row + i] ??= []);
    while (line.length < col + j) line.push('');
    // As Google does with USER_ENTERED: a leading apostrophe means text and is not kept.
    line[col + j] = String(v).replace(/^'/, '');
  }));
}
/** Trailing blanks trimmed, as Google returns them. */
function read(tab: string) {
  const grid = Array.from(cells[tab] ?? [], (r) => { const c = Array.from(r ?? [], (v) => v ?? ''); while (c.length && !c[c.length - 1]) c.pop(); return c; });
  while (grid.length && !grid[grid.length - 1].length) grid.pop();
  return grid.map((r) => r.map((c) => c ?? ''));
}
const sheet = (tab: string) => read(tab);

function fakeGoogle() {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  return (async (url: string, init: any = {}) => {
    if (url.includes('oauth2')) return json(200, { access_token: 'tok', expires_in: 3600 });
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, url: decodeURIComponent(url), body });
    if (url.includes(VIEWER) && method !== 'GET') return json(403, { error: { message: 'The caller does not have permission' } });
    const path = decodeURIComponent(url);
    if (path.includes('values:batchUpdate')) { for (const d of body.data) put(d.range, d.values); return json(200, {}); }
    if (path.includes('values:batchClear')) {
      for (const range of body.ranges) {
        const m = /^'((?:[^']|'')+)'!([A-Z]+)(\d+):ZZ(\d+)?$/.exec(range)!;
        const tab = m[1].replace(/''/g, "'"); const c0 = colIndex(m[2]); const r0 = Number(m[3]) - 1; const r1 = m[4] ? Number(m[4]) : Infinity;
        (cells[tab] ?? []).forEach((r, i) => { if (r && i >= r0 && i < r1) for (let j = c0; j < r.length; j++) r[j] = ''; });
      }
      return json(200, {});
    }
    if (url.includes(':batchUpdate')) {
      for (const r of body.requests) if (r.addSheet) tabs.push({ sheetId: r.addSheet.properties.sheetId, title: r.addSheet.properties.title });
      return json(200, {});
    }
    if (path.includes(':append')) { put(body.range, body.values); return json(200, {}); }
    if (path.includes('/values/') && method === 'PUT') { put(body.range, body.values); return json(200, {}); }
    if (path.includes('/values/')) {
      const tab = cellRef(path.slice(path.indexOf('/values/') + 8).split('?')[0]).tab;
      return json(200, { values: read(tab) });
    }
    return json(200, { properties: { title: 'VERGO_Staff_hours' }, sheets: tabs.map((t, index) => ({ properties: { ...t, index } })) });
  }) as typeof fetch;
}

test.before(() => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  setSheetsTestDoubles({ fetch: fakeGoogle(), account: { client_email: EMAIL, private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, token_uri: 'https://oauth2.googleapis.com/token' } });
});

test.beforeEach(async () => {
  await resetDatabase();
  await truncate('TRUNCATE TABLE "SheetLink", "OpsSetting", "AuditLog", "OpsBookingCost", "OpsBookingSeries", "OpsBooking", "OpsRequirement", "WorkerProfile" RESTART IDENTITY CASCADE');
  tabs = [{ sheetId: 0, title: 'Shifts' }];
  cells = {};
  calls = [];
});

test.after(async () => {
  setSheetsTestDoubles();
  await disconnect();
});

test('the shift log is only added to; the Paid check shows who is owed', async () => {
  let n = 0;
  for (const [firstName, lastName] of [['Ana', 'Smith'], ['Bo', 'Jones'], ['Cy', 'Lee']]) {
    ok(await admin('POST', '/workers', { firstName, lastName, email: `w${++n}@example.com` }), 201);
  }
  ok(await admin('POST', '/clients', { companyName: 'Popcorn Events Ltd', contactName: 'Jo Bloggs', email: 'c@example.com', clientType: 'BUSINESS_HIRER', industry: 'Hospitality' }), 201);
  const day = addDays(londonDateKey(new Date()), -4);
  const paid = addDays(londonDateKey(new Date()), -1);
  ok(await admin('POST', '/staff-pay/import', { commit: true, csv: [
    'client,date,worker_name,hours,start,finish,break_mins,pay_rate,paid_on,pay_reference',
    `Popcorn,${day},Ana Smith,,09:00,17:30,30,14.5,${paid},Bank 77`,
    `Popcorn,${day},Bo Jones,,10:00,16:00,0,14.5,,`,
    `Popcorn,${day},Cy Lee,7,,,,14.5,,`,
  ].join('\r\n') }), 201);

  assert.deepEqual(ok(await admin('GET', '/sheets/export')), { export: null, defaultTab: 'From the admin', defaultPaidTab: 'Paid check' });

  const set = ok(await admin('PUT', '/sheets/export', { link: `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0` }));
  assert.equal(set.export.tabTitle, 'From the admin');
  assert.equal(set.export.paidTabTitle, 'Paid check');
  // Cy's 7 hours have no confirmed times yet, so they could still change: not in the log, but in the Paid check.
  assert.deepEqual([set.export.rows, set.export.added, set.export.unpaidPeople, set.export.lastError], [2, 2, 2, null]);
  assert.match(set.export.url, new RegExp(`${ID}/edit#gid=\\d+`));
  assert.match(set.export.paidUrl, new RegExp(`${ID}/edit#gid=\\d+`));
  assert.notEqual(set.export.url, set.export.paidUrl);

  // Both tabs added, each with a bold frozen header.
  const adds = calls.filter((c) => c.url.includes(':batchUpdate') && !c.url.includes('values:')).map((c) => c.body.requests[0].addSheet.properties);
  assert.deepEqual(adds.map((p) => [p.title, p.gridProperties.frozenRowCount]), [['From the admin', 1], ['Paid check', 1]]);

  let log = sheet('From the admin');
  assert.deepEqual(log[0].slice(0, 17), ['Date', 'Name', 'Client', 'Job', 'Reference', 'Start', 'Finish', 'Break (min)', 'Hours', 'Rate', 'Pay',
    'Times confirmed', 'Paid', 'Date paid', 'Payment ref', 'From', 'Shift ID']);
  assert.match(log[0][17], /^Added to by the VERGO admin/);
  const ana = log.find((r) => r[1] === 'Ana Smith')!;
  assert.deepEqual(ana.slice(0, 16), [day, 'Ana Smith', 'Popcorn Events Ltd', 'Hours from a pay sheet', ana[4], '09:00', '17:30', '30', '8', '14.5', '116', 'Yes', 'Paid', paid, 'Bank 77', 'Ops']);
  const boRow = log.findIndex((r) => r[1] === 'Bo Jones');
  assert.deepEqual([log[boRow][8], log[boRow][12], log[boRow][13]], ['6', 'Not paid', '']);

  assert.ok(!log.some((r) => r[1] === 'Cy Lee'));
  let check = sheet('Paid check');
  assert.deepEqual(check.slice(1, 3).map((r) => r.slice(0, 4)).sort(), [['Bo Jones', 'Owed', '87', '1'], ['Cy Lee', 'Owed', '101.5', '1']]);
  assert.deepEqual(check[3].slice(0, 2), ['Ana Smith', 'All paid']);
  assert.ok(check.some((r) => r[0] === day && r[1] === 'Bo Jones' && r[6] === 'Not paid'));

  // People use the log: a note in a new column, a row of their own, a cell changed by hand.
  put(`'From the admin'!T${boRow + 1}`, [['rang him Friday']]);
  put(`'From the admin'!A${log.length + 2}`, [['', 'Bonus for Ana', '', '', '', '', '', '', '', '', '20']]);
  const anaRow = log.findIndex((r) => r[1] === 'Ana Smith');
  put(`'From the admin'!I${anaRow + 1}`, [['8.5']]);
  const before = sheet('From the admin');

  // Bo is paid in the admin, and Cy's times are confirmed.
  ok(await admin('POST', '/staff-pay/import', { commit: true, csv: [
    'client,date,worker_name,hours,start,finish,break_mins,pay_rate,paid_on,pay_reference',
    `Popcorn,${day},Bo Jones,6,,,,14.5,${paid},Bank 78`,
    `Popcorn,${day},Cy Lee,,09:00,14:00,0,14.5,,`,
  ].join('\r\n') }), 201);

  calls = [];
  const again = ok(await admin('POST', '/sheets/export/run'));
  assert.deepEqual([again.export.rows, again.export.added, again.export.unpaidPeople], [3, 1, 1]);

  // A third write with nothing new adds nothing and changes nothing.
  const settledLog = sheet('From the admin');
  const third = ok(await admin('POST', '/sheets/export/run'));
  assert.deepEqual([third.export.rows, third.export.added], [3, 0]);
  assert.deepEqual(sheet('From the admin').slice(1), settledLog.slice(1));
  assert.equal(calls.filter((c) => c.url.includes(':batchUpdate') && !c.url.includes('values:')).length, 0, 'no tab added twice');
  assert.equal(calls.filter((c) => c.url.includes('batchClear') && c.body.ranges.some((r: string) => r.includes('From the admin'))).length, 0, 'the log is never cleared');

  log = sheet('From the admin');
  // Every cell people had is still there, except the admin's own note and Bo's paid cells.
  before.forEach((row, i) => row.forEach((v, j) => {
    if (i === 0 && j === 17) return;
    if (i === boRow && [12, 13, 14].includes(j)) return;
    assert.equal(log[i][j], v, `row ${i + 1} col ${j + 1} unchanged`);
  }));
  assert.equal(log[anaRow][8], '8.5', 'a cell changed by hand stays');
  assert.deepEqual([log[boRow][12], log[boRow][13], log[boRow][14], log[boRow][19]], ['Paid', paid, 'Bank 78', 'rang him Friday']);
  assert.equal(log.length, before.length + 1, 'one row added, below everything');
  assert.deepEqual(log[log.length - 1].slice(1, 3), ['Cy Lee', 'Popcorn Events Ltd']);

  check = sheet('Paid check');
  assert.deepEqual(check[1].slice(0, 3), ['Cy Lee', 'Owed', '72.5']);
  assert.deepEqual(check.slice(2, 4).map((r) => [r[0], r[1]]).sort(), [['Ana Smith', 'All paid'], ['Bo Jones', 'All paid']]);

  // Stop: the setting goes, the tabs stay, nothing more is written.
  ok(await admin('DELETE', '/sheets/export'));
  assert.equal(ok(await admin('GET', '/sheets/export')).export, null);
  assert.equal((await admin('POST', '/sheets/export/run')).statusCode, 404);
  assert.equal(tabs.filter((t) => t.title === 'From the admin' || t.title === 'Paid check').length, 2);
  const audit = await prisma.auditLog.findMany({ where: { action: { in: ['SHEET_EXPORT_SET', 'SHEET_EXPORT_STOPPED'] } }, orderBy: { at: 'asc' } });
  assert.deepEqual(audit.map((a) => a.action), ['SHEET_EXPORT_SET', 'SHEET_EXPORT_STOPPED']);
});

test('a log tab without its Shift ID heading is not written to', async () => {
  tabs.push({ sheetId: 9, title: 'From the admin' });
  put("'From the admin'!A1", [['Date', 'Name', 'Hours'], ['2026-12-01', 'Ana', '8']]);
  const res = await admin('PUT', '/sheets/export', { link: `https://docs.google.com/spreadsheets/d/${ID}/edit` });
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /no "Shift ID" heading/);
  assert.deepEqual(sheet('From the admin'), [['Date', 'Name', 'Hours'], ['2026-12-01', 'Ana', '8']]);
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
  const paidClash = await admin('PUT', '/sheets/export', { link: `https://docs.google.com/spreadsheets/d/${ID}/edit`, paidTabTitle: 'Shifts' });
  assert.equal(paidClash.statusCode, 409, 'the Paid check is rebuilt, so it can never be a tab the admin reads');
  const same = await admin('PUT', '/sheets/export', { link: `https://docs.google.com/spreadsheets/d/${ID}/edit`, tabTitle: 'Pay', paidTabTitle: 'pay' });
  assert.equal(same.statusCode, 400);
  assert.equal((await admin('PUT', '/sheets/export', { link: 'https://example.com/nope' })).statusCode, 400);
  assert.equal((await admin('PUT', '/sheets/export', { link: `https://docs.google.com/spreadsheets/d/${ID}/edit`, tabTitle: 'a/b' })).statusCode, 400);
  assert.equal((await admin('GET', '/sheets/export', undefined, null)).statusCode, 401);
});

test('one write at a time across servers: a write waits for another server\'s, and a stale lock is taken over', async () => {
  ok(await admin('PUT', '/sheets/export', { link: `https://docs.google.com/spreadsheets/d/${ID}/edit` }));
  const lock = (until: Date) => prisma.opsSetting.upsert({
    where: { key: 'sheetExportLock' },
    create: { key: 'sheetExportLock', value: { holder: 'other-machine', until: until.toISOString() }, updatedBy: 'other-machine' },
    update: { value: { holder: 'other-machine', until: until.toISOString() }, updatedBy: 'other-machine' },
  });

  // Another server is writing (its lease runs out in 3 seconds): this one waits, then writes.
  await lock(new Date(Date.now() + 3000));
  const started = Date.now();
  ok(await admin('POST', '/sheets/export/run'));
  assert.ok(Date.now() - started >= 2500, `waited ${Date.now() - started}ms`);

  // A lease left by a crashed write is taken straight away.
  await lock(new Date(Date.now() - 1000));
  const t0 = Date.now();
  ok(await admin('POST', '/sheets/export/run'));
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(await prisma.opsSetting.count({ where: { key: 'sheetExportLock' } }), 0, 'freed after the write');

  // Settings ignore the lock row.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { loadOpsSettings } = require('../ops/settings');
  await lock(new Date(Date.now() + 60_000));
  await loadOpsSettings();
});
