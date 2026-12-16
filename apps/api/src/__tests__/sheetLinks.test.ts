/**
 * Google Sheets in the admin (services/googleSheets.ts, ops/sheetLinks.ts):
 * reading a sheet link, turning a tab's values into headers and rows, guessing
 * and applying the import mapping, and the Google calls against a fake fetch
 * (a real RSA key signs the token request). No database, no network.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { parseSheetLink, getSpreadsheet, getTabValues, setSheetsTestDoubles, sheetsServiceEmail } from '../services/googleSheets';
import { parseCsv } from '../ops/records';

// ops/sheetLinks loads the Prisma client, which reads env at import (no .env in CI). Nothing here queries.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://user:pass@localhost:5432/vergo_test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-please-change-123456';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-jwt-refresh-secret-please-change-123456';
process.env.WEB_ORIGIN = process.env.WEB_ORIGIN || 'http://localhost:8080';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { columnLetter, snapshotFrom, guessMapping, cleanMapping, mappedCsv } = require('../ops/sheetLinks') as typeof import('../ops/sheetLinks');

test('a sheet link gives the spreadsheet id and the tab gid; a bare id works', () => {
  const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789-ab';
  assert.deepEqual(parseSheetLink(`https://docs.google.com/spreadsheets/d/${id}/edit#gid=123456`), { spreadsheetId: id, gid: 123456 });
  assert.deepEqual(parseSheetLink(`https://docs.google.com/spreadsheets/d/${id}/edit?usp=sharing`), { spreadsheetId: id, gid: null });
  assert.deepEqual(parseSheetLink(`https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=7`), { spreadsheetId: id, gid: 7 });
  assert.deepEqual(parseSheetLink(` ${id} `), { spreadsheetId: id, gid: null });
  assert.equal(parseSheetLink('https://example.com/not-a-sheet'), null);
  assert.equal(parseSheetLink('short'), null);
});

test('column letters run A..Z, AA..', () => {
  assert.deepEqual([0, 25, 26, 27, 51, 52, 701, 702].map(columnLetter), ['A', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
});

test('the header row is the first with two filled cells; empty rows go, row numbers stay', () => {
  const snap = snapshotFrom([
    ['Popcorn weekly hours'],
    [],
    ['Name', 'Date', '', 'Hours', 'Name', ''],
    ['Amy Jones', '01/12/2026', 'x', '6', 'dup', ''],
    ['', '', '', ''],
    ['Ben Lee', '02/12/2026', '', '5.5'],
  ]);
  assert.equal(snap.headerRow, 3);
  assert.deepEqual(snap.headers, ['Name', 'Date', 'Column C', 'Hours', 'Name (2)']);
  assert.deepEqual(snap.rows, [
    { r: 4, c: ['Amy Jones', '01/12/2026', 'x', '6', 'dup'] },
    { r: 6, c: ['Ben Lee', '02/12/2026', '', '5.5', ''] },
  ]);
  assert.deepEqual(snapshotFrom([['Title'], ['a', 'b'], ['1', '2']], 1).headers, ['Title', 'Column B'], 'a given header row wins; wider data keeps its columns');
  assert.deepEqual(snapshotFrom([]).headers, []);
});

test('the mapping guess takes exact names, then common ones, each column once', () => {
  const m = guessMapping(['Staff Name', 'Date', 'Hrs', 'Rate', 'Email', 'Paid', 'Notes', 'client']);
  assert.deepEqual(m, {
    client: { col: 'client' }, date: { col: 'Date' }, worker_name: { col: 'Staff Name' }, worker_email: { col: 'Email' },
    hours: { col: 'Hrs' }, pay_rate: { col: 'Rate' }, paid_on: { col: 'Paid' }, notes: { col: 'Notes' },
  });
  const cleaned = cleanMapping({ client: { value: ' Popcorn ' }, date: { col: 'Gone' }, hours: { col: 'Hrs' }, bogus: { col: 'Hrs' } }, ['Hrs']);
  assert.deepEqual(cleaned, { client: { value: 'Popcorn' }, hours: { col: 'Hrs' } });
});

test('the guess reads what is in the columns: "Paid" as an amount is not the paid date', () => {
  // The layout of VERGO_Staff_hours > Shifts (Dec 2026), names made up.
  const headers = ['Date', 'Staff ID', 'Name', 'Job / client', 'Hours', 'Rate', 'Gross', 'Paid', 'Owed', 'Date paid', 'Notes'];
  const rows = [
    { r: 2, c: ['06/08/2026', '', 'Amy', 'popcorn', '10.00', '£15.00', '', '£150.00', '', '07/08/2026', ''] },
    { r: 3, c: ['17/08/2026', '', 'Ben', 'popcorn', '10.00', '£14.50', '£145.00', '£145.00', '£0.00', '18/08/2026', ''] },
    { r: 4, c: ['08/09/2026', '', 'Cat', 'Dan Smith', '5.00', '£15.50', '', '£77.50', '', '09/09/2026', '+ £3.60 tip'] },
    { r: 5, c: ['28/11/2026', '', 'Dev', 'Jo Bloggs', '4.25', '£15.50', '', '£66.00', '', '', ''] },
  ];
  assert.deepEqual(guessMapping(headers, rows), {
    client: { col: 'Job / client' }, date: { col: 'Date' }, worker_name: { col: 'Name' },
    hours: { col: 'Hours' }, pay_rate: { col: 'Rate' }, paid_on: { col: 'Date paid' }, notes: { col: 'Notes' },
  });
  // A "Paid" column of dates is still the paid date.
  assert.deepEqual(guessMapping(['Name', 'Date', 'Paid'], [{ r: 2, c: ['Amy', '01/12/2026', '03/12/2026'] }]).paid_on, { col: 'Paid' });
  // Hours that are words are not hours.
  assert.equal(guessMapping(['Name', 'Hours'], [{ r: 2, c: ['Amy', 'see rota'] }]).hours, undefined);
});

test('the mapped copy becomes the import CSV, one value for all rows, totals left out', () => {
  const headers = ['Name', 'Date', 'Hours', 'Rate'];
  const rows = [
    { r: 4, c: ['Amy "AJ" Jones', '01/12/2026', '6', '£12.50'] },
    { r: 5, c: ['Ben Lee, Jr', '02/12/2026', '5.5', '12.5'] },
    { r: 9, c: ['', '', '', ''] },
    { r: 10, c: ['', '', '11.5', ''] },
    { r: 11, c: ['Total', '', '11.5', ''] },
  ];
  const mapping = { client: { value: 'Popcorn' }, worker_name: { col: 'Name' }, date: { col: 'Date' }, hours: { col: 'Hours' }, pay_rate: { col: 'Rate' } };
  const { csv, sheetRows, notLines } = mappedCsv(headers, rows, mapping);
  assert.deepEqual(sheetRows, [4, 5]);
  assert.deepEqual(notLines, [10, 11], 'totals lines have no name or no date');
  assert.deepEqual(parseCsv(csv), [
    ['client', 'date', 'worker_name', 'hours', 'pay_rate'],
    ['Popcorn', '01/12/2026', 'Amy "AJ" Jones', '6', '£12.50'],
    ['Popcorn', '02/12/2026', 'Ben Lee, Jr', '5.5', '12.5'],
  ]);
  assert.throws(() => mappedCsv(headers, rows, { client: { value: 'Popcorn' } }), /Map these first: date, worker_name, hours, pay_rate/);
});

test('Google calls: a signed token request, then the file and the tab; a 403 says who to share with', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const email = 'vergo-sheets@vergo-admin.iam.gserviceaccount.com';
  const calls: string[] = [];
  let tokenRequests = 0;
  const fake = (async (url: string, init?: RequestInit) => {
    calls.push(url);
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (url === 'https://oauth2.googleapis.com/token') {
      tokenRequests++;
      const form = new URLSearchParams(String(init?.body));
      assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
      const claims = jwt.verify(form.get('assertion')!, publicKey.export({ type: 'spki', format: 'pem' }), { algorithms: ['RS256'] }) as any;
      assert.equal(claims.iss, email);
      assert.equal(claims.scope, 'https://www.googleapis.com/auth/spreadsheets');
      return json(200, { access_token: 'tok', expires_in: 3600 });
    }
    assert.equal((init?.headers as any)?.Authorization, 'Bearer tok');
    if (url.includes('/values/')) {
      assert.ok(url.includes(encodeURIComponent("'Week''s hours'")), 'tab title quoted, quote doubled');
      return json(200, { values: [['Name', 'Hours'], ['Amy', 6]] });
    }
    if (url.includes('/NOPE')) return json(403, { error: { message: 'denied' } });
    return json(200, { properties: { title: 'Popcorn' }, sheets: [{ properties: { sheetId: 9, title: 'B', index: 1 } }, { properties: { sheetId: 0, title: "Week's hours", index: 0 } }] });
  }) as typeof fetch;

  setSheetsTestDoubles({ fetch: fake, account: { client_email: email, private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, token_uri: 'https://oauth2.googleapis.com/token' } });
  try {
    assert.equal(sheetsServiceEmail(), email);
    const file = await getSpreadsheet('ID');
    assert.deepEqual(file, { title: 'Popcorn', tabs: [{ gid: 0, title: "Week's hours" }, { gid: 9, title: 'B' }] });
    assert.deepEqual(await getTabValues('ID', "Week's hours"), [['Name', 'Hours'], ['Amy', '6']]);
    await assert.rejects(getSpreadsheet('NOPE'), (e: any) => e.statusCode === 403 && e.message.includes(email));
    assert.equal(tokenRequests, 1, 'the access token is reused');
  } finally {
    setSheetsTestDoubles();
  }
});

test('times as sheets write them; hours from times; a finish after midnight; start and finish guessed from what is in them', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { parseClock, timesHours, timesInstants } = require('../ops/shiftTimes') as typeof import('../ops/shiftTimes');
  assert.deepEqual(['9:00', '09:00:00', '9.30', '9am', '9:30 PM', '12am', '12:15pm', '1730', '23:59'].map(parseClock),
    ['09:00', '09:00', '09:30', '09:00', '21:30', '00:00', '12:15', '17:30', '23:59']);
  assert.deepEqual(['', '9', '17', '24:00', '13pm', '9:60', 'noon'].map(parseClock), [null, null, null, null, null, null, null]);
  assert.equal(timesHours('09:00', '17:30', 30).toString(), '8');
  assert.equal(timesHours('18:00', '02:00', 0).toString(), '8', 'past midnight');
  // BST in summer, GMT in winter; a finish before the start is the next day.
  const summer = timesInstants('2026-07-10', '18:00', '01:30');
  assert.equal(summer.inAt.toISOString(), '2026-07-10T17:00:00.000Z');
  assert.equal(summer.outAt.toISOString(), '2026-07-11T00:30:00.000Z');
  assert.equal(timesInstants('2026-12-10', '09:00', '17:00').inAt.toISOString(), '2026-12-10T09:00:00.000Z');

  const m = guessMapping(['Name', 'Date', 'Start', 'Finish', 'Break', 'Hours', 'Rate'], [{ r: 2, c: ['Amy', '01/12/2026', '09:00', '5:30 pm', '30', '8', '£14'] }]);
  assert.deepEqual([m.start, m.finish, m.break_mins], [{ col: 'Start' }, { col: 'Finish' }, { col: 'Break' }]);
  assert.equal(guessMapping(['Name', 'From'], [{ r: 2, c: ['Amy', '01/12/2026'] }]).start, undefined, '"From" with dates in it is not a start time');
});

test('the admin tab: text that would be a formula stays text; board shifts have no paid date', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { exportRows, EXPORT_HEADERS } = require('../ops/sheetExport') as typeof import('../ops/sheetExport');
  const base = {
    personKey: 'k', staffId: 's', date: '2026-12-01', start: '09:00', finish: '17:00', client: null, venue: null, reference: 'VB-1',
    jobId: 'j', hours: 8, rate: '14.50', pay: '116.00', draft: false, times: null, paidOn: null, payReference: null, invoiced: false, disputed: false,
  };
  const rows = exportRows([
    { ...base, id: 'a', source: 'ops', name: '=HYPERLINK("x")', title: '+44 line', client: '@client', state: 'AWAITING' },
    { ...base, id: 'b', source: 'board', name: 'Bo', title: '-minus', state: 'LOGGED' },
  ] as any, new Date('2026-12-16T12:00:00Z'));
  assert.equal(rows[0].length, EXPORT_HEADERS.length + 1);
  assert.equal(rows[0][EXPORT_HEADERS.length], 'Written by the VERGO admin, 2026-12-16 12:00. Replaced every hour: type in your own tab, not here.');
  assert.deepEqual(rows[1].slice(0, 4), ['2026-12-01', `'=HYPERLINK("x")`, "'@client", "'+44 line"]);
  assert.deepEqual([rows[1][11], rows[1][12], rows[1][15]], ['No', 'Not paid: times to confirm', 'Ops']);
  assert.deepEqual([rows[2][3], rows[2][11], rows[2][12], rows[2][15]], ["'-minus", '', 'No paid date (board)', 'Board']);
});
