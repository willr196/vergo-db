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
    assert.deepEqual(file, { title: 'Popcorn', tabs: [{ gid: 0, title: "Week's hours", rows: 1000 }, { gid: 9, title: 'B', rows: 1000 }] });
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

// eslint-disable-next-line @typescript-eslint/no-var-requires
const exportMod = () => require('../ops/sheetExport') as typeof import('../ops/sheetExport');
const shiftBase = {
  personKey: 'k', staffId: 's', date: '2026-12-01', start: '09:00', finish: '17:00', client: null, venue: null, reference: 'VB-1',
  jobId: 'j', hours: 8, rate: '14.50', pay: '116.00', draft: false, times: null, paidOn: null, payReference: null, invoiced: false, disputed: false,
};

test('the shift log, empty tab: a header, then settled shifts only; formula-like text stays text', () => {
  const { planLog, EXPORT_HEADERS } = exportMod();
  const plan = planLog([], [
    { ...shiftBase, id: 'a', source: 'ops', name: '=HYPERLINK("x")', title: '+44 line', client: '@client', state: 'PAID', paidOn: '2026-12-02' },
    { ...shiftBase, id: 'b', source: 'board', name: 'Bo', title: '-minus', state: 'LOGGED' },
    { ...shiftBase, id: 'c', source: 'ops', name: 'Cy', title: 'Bar', state: 'AWAITING' },
    { ...shiftBase, id: 'e', source: 'ops', name: 'Ed', title: 'Bar', state: 'WORKED' },
    { ...shiftBase, id: 'd', source: 'ops', name: 'Di', title: 'Bar', state: 'AWAITING', times: { start: '09:00', finish: '17:00', breakMins: 0 } },
  ] as any, new Date('2026-12-16T12:00:00Z')) as any;
  assert.equal(plan.fresh, true);
  assert.equal(plan.startRow, 2);
  assert.deepEqual(plan.header.slice(0, EXPORT_HEADERS.length), EXPORT_HEADERS);
  assert.match(plan.header[EXPORT_HEADERS.length], /^Added to by the VERGO admin, last 2026-12-16 12:00\. New shifts are added below/);
  assert.deepEqual(plan.add.map((r: any[]) => r[16]), ["'a", "'b", "'d"], 'c and e wait: confirming their times can still change their hours');
  assert.deepEqual(plan.add[0].slice(0, 4), ['2026-12-01', `'=HYPERLINK("x")`, "'@client", "'+44 line"]);
  assert.equal(plan.add[0][4], "'VB-1", 'text is always written as text');
  assert.deepEqual([plan.add[0][11], plan.add[0][12], plan.add[0][13], plan.add[0][15]], ['No', 'Paid', '2026-12-02', 'Ops']);
  assert.deepEqual([plan.add[1][3], plan.add[1][11], plan.add[1][12], plan.add[1][15]], ["'-minus", '', 'No paid date (board)', 'Board']);
  assert.equal(plan.add[2][11], 'Yes');
  assert.equal(plan.total, 3);
  assert.deepEqual(plan.cells, []);
});

test('the shift log, tab in use: adds below, keeps what people typed, fills in paid cells only', () => {
  const { planLog } = exportMod();
  // People moved columns, added "Notes", typed in a Paid cell and sorted the rows.
  const existing = [
    ['Shift ID', 'Name', 'Hours', 'Notes', 'paid', 'Date paid', 'Payment ref', 'Written by the VERGO admin, 2026-12-15 09:00. Replaced every hour.'],
    ['x2', 'Bo', '6', 'left early', 'Not paid', '', ''],
    ['x1', 'Ana', '8', '', 'paid cash', '', ''],
    ['x3', 'Cy', '4', '', 'Not paid', '14/12/2026', ''],
    ['', 'my own row', '', 'hello'],
  ];
  const plan = planLog(existing, [
    { ...shiftBase, id: 'x1', source: 'ops', name: 'Ana', title: 'Bar', state: 'PAID', paidOn: '2026-12-15', payReference: 'Bank 1' },
    { ...shiftBase, id: 'x2', source: 'ops', name: 'Bo', title: 'Bar', state: 'PAID', paidOn: '2026-12-15', payReference: '=1+1' },
    { ...shiftBase, id: 'x3', source: 'ops', name: 'Cy', title: 'Bar', state: 'WORKED' },
    { ...shiftBase, id: 'x4', source: 'ops', name: 'Di', title: 'Bar', state: 'WORKED', date: '2026-12-10', hours: 5, times: { start: '09:00', finish: '14:00', breakMins: 0 } },
    { ...shiftBase, id: 'x5', source: 'ops', name: 'Fi', title: 'Bar', state: 'WORKED', date: '2026-12-11', invoiced: true },
    { ...shiftBase, id: 'x6', source: 'ops', name: 'Gus', title: 'Bar', state: 'WORKED', date: '2026-12-12' },
  ] as any, new Date('2026-12-16T12:00:00Z')) as any;
  assert.equal(plan.fresh, false);
  assert.equal(plan.startRow, 6, 'below everything, own rows included');
  assert.deepEqual(plan.add, [["'x4", "'Di", 5, '', 'Not paid', '', '', ''], ["'x5", "'Fi", 8, '', 'Not paid', '', '', '']], 'in the tab\'s own column order; Gus waits for his times');
  const cell = (row: number, col: number) => plan.cells.find((c: any) => c.row === row && c.col === col)?.value;
  assert.match(cell(1, 8), /^Added to by the VERGO admin/, 'the admin\'s own note is brought up to date');
  assert.equal(cell(2, 5), 'Paid', 'Bo: "Not paid" was the admin\'s word');
  assert.equal(cell(2, 6), '2026-12-15');
  assert.equal(cell(2, 7), "'=1+1");
  assert.equal(cell(3, 5), undefined, 'Ana: "paid cash" was typed by a person, so it stays');
  assert.equal(cell(3, 6), '2026-12-15', 'her blank Date paid is filled in');
  assert.equal(cell(3, 7), "'Bank 1");
  assert.deepEqual(plan.cells.filter((c: any) => c.row === 4), [], 'Cy: nothing changed; a typed date is kept');
  assert.equal(plan.cells.filter((c: any) => [2, 3, 4].includes(c.col)).length, 0, 'never names, hours or notes');
  assert.equal(plan.total, 5);
});

test('the shift log: a row the old export wrote before the shift settled is brought up to date once', () => {
  const { planLog, EXPORT_HEADERS } = exportMod();
  // As the live tab was on 19 Dec 2026: planned 07:00-17:00, 10 hours, times to confirm.
  const header = [...EXPORT_HEADERS, 'Written by the VERGO admin, 2026-12-19 15:10. Replaced every hour: type in your own tab, not here.'];
  const old = ['2026-09-07', 'Khaled Hussein', 'Popcorn Catering', 'Kitchen porter', 'VB-2026-0009', '7:00', '17:00', '', '10', '12.71', '127.1', 'No', 'Not paid: times to confirm', '', '', 'Ops', 'cmuyefz6z003lr2i768x8hgcc'];
  const shift = { ...shiftBase, id: 'cmuyefz6z003lr2i768x8hgcc', source: 'ops', name: 'Khaled Hussein', title: 'Kitchen porter', date: '2026-09-07', rate: '12.71' };
  const cellsOf = (plan: any) => Object.fromEntries(plan.cells.filter((c: any) => c.row === 2).map((c: any) => [header[c.col - 1], c.value]));

  // Still waiting: left alone.
  assert.deepEqual(cellsOf(planLog([header, old], [{ ...shift, state: 'AWAITING', hours: 10, pay: '127.10' }] as any)), {});

  // Times confirmed at 07:30-16:00 less 30 minutes: 8 hours.
  const fixed = cellsOf(planLog([header, old], [{ ...shift, state: 'WORKED', hours: 8, pay: '101.68', times: { start: '07:30', finish: '16:00', breakMins: 30 } }] as any));
  assert.deepEqual(fixed, { Start: '07:30', Finish: '16:00', 'Break (min)': 30, Hours: 8, Pay: 101.68, 'Times confirmed': 'Yes', Paid: 'Not paid' });

  // Next hour the Paid cell says "Not paid", so the row is not touched again, even if a person corrects its hours.
  const after = [...old]; after[5] = '07:30'; after[6] = '16:00'; after[7] = '30'; after[8] = '7.5'; after[10] = '101.68'; after[11] = 'Yes'; after[12] = 'Not paid';
  assert.deepEqual(cellsOf(planLog([header, after], [{ ...shift, state: 'WORKED', hours: 8, pay: '101.68', times: { start: '07:30', finish: '16:00', breakMins: 30 } }] as any)), {});
});

test('the shift log refuses a tab it cannot read its own rows in', () => {
  const { planLog } = exportMod();
  assert.deepEqual(planLog([['Date', 'Name'], ['2026-12-01', 'Ana']], []), { error: 'no Shift ID column' });
  assert.deepEqual(planLog([[], ['', 'data below a blank first row']], []), { error: 'no Shift ID column' }, 'not treated as empty');
});

test('the Paid check: who is owed first, longest waiting at the top, then every unpaid shift', () => {
  const { paidCheckRows } = exportMod();
  const { rows, unpaidPeople } = paidCheckRows([
    { ...shiftBase, id: '1', personKey: 'ana', source: 'ops', name: 'Ana', title: 'Bar', state: 'PAID', paidOn: '2026-12-05' },
    { ...shiftBase, id: '2', personKey: 'ana', source: 'ops', name: 'Ana', title: 'Bar', state: 'PAID', paidOn: '2026-12-09' },
    { ...shiftBase, id: '3', personKey: 'bo', source: 'ops', name: 'Bo', title: 'Bar', state: 'WORKED', date: '2026-12-08', pay: '60.50' },
    { ...shiftBase, id: '4', personKey: 'bo', source: 'ops', name: 'Bo', title: 'Bar', state: 'WORKED', date: '2026-12-02', pay: '40.25' },
    { ...shiftBase, id: '5', personKey: 'cy', source: 'ops', name: 'Cy', title: 'Bar', state: 'WORKED', date: '2026-12-01' },
    { ...shiftBase, id: '6', personKey: 'di', source: 'ops', name: 'Di', title: 'Bar', state: 'AWAITING', date: '2026-11-30', pay: '50' },
    { ...shiftBase, id: '7', personKey: 'ed', source: 'board', name: 'Ed', title: 'Bar', state: 'LOGGED' },
  ] as any, new Date('2026-12-16T12:00:00Z'));
  assert.deepEqual(rows[0].slice(0, 11), ['Name', 'Check', 'Owed (£)', 'Not paid', 'Times to confirm', 'Pay to confirm (£)', 'Paid', 'Oldest unpaid', 'Last paid', 'Shifts', 'Board shifts (no paid date)']);
  assert.match(String(rows[0][11]), /^Checked by the VERGO admin, 2026-12-16 12:00/);
  assert.deepEqual(rows.slice(1, 6).map((r) => [r[0], r[1], r[2]]), [
    ["'Cy", 'Owed', 116], ["'Bo", 'Owed', 100.75], ["'Di", 'Times to confirm', 0], ["'Ana", 'All paid', 0], ["'Ed", 'No paid record (board)', 0],
  ]);
  assert.deepEqual(rows[2].slice(3, 10), [2, 0, 0, 0, '2026-12-02', '', 2]);
  assert.deepEqual([rows[4][6], rows[4][8]], [2, '2026-12-09']);
  assert.equal(unpaidPeople, 3);
  const list = rows.slice(rows.findIndex((r) => r[0] === 'Not paid yet'));
  assert.equal(list[0][1], '4 shifts');
  assert.deepEqual(list.slice(2).map((r) => [r[0], r[1], r[6]]), [
    ['2026-11-30', "'Di", 'Times to confirm'], ['2026-12-01', "'Cy", 'Not paid'], ['2026-12-02', "'Bo", 'Not paid'], ['2026-12-08', "'Bo", 'Not paid'],
  ]);
});
