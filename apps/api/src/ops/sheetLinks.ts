/**
 * Google Sheets in the admin (Ops > Sheets). A SheetLink is one tab of one
 * Google Sheet: pulled on demand and every hour, kept as a copy (headers and
 * rows as the sheet shows them), searchable in the admin.
 *
 * A sheet of hours and pay (purpose shift_import) also has a mapping from the
 * past-shifts import's fields (ops/shiftImport.ts) to its columns, or to one
 * value for every row ("client" is often the whole sheet, Popcorn's hours).
 * The mapped copy becomes the same CSV the Staff pay import takes, so it goes
 * through the same preview, matching and duplicate checks before anything is
 * written. Nothing is imported on a timer: a pull only refreshes the copy.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { getSpreadsheet, getTabValues, sheetsConfigured, SheetsError, type SheetTab } from '../services/googleSheets';
import { SHIFT_IMPORT_HEADERS } from './shiftImport';
import { writeSheetExport } from './sheetExport';

export const PURPOSES = ['reference', 'shift_import'] as const;
export type Purpose = (typeof PURPOSES)[number];

const MAX_ROWS = 10_000;
const MAX_COLS = 100;

export interface SheetRow { r: number; c: string[] }
export type MappingEntry = { col: string } | { value: string };
export type Mapping = Record<string, MappingEntry>;

/** A1 column letters: 0 is A, 26 is AA. */
export function columnLetter(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/**
 * Headers and rows from a tab's values. The header row is the one given
 * (1-based), else the first with two or more filled cells, so a title line
 * above the table is skipped. Blank headers become "Column D"; a repeated
 * header gets " (2)". Empty rows are dropped; each row keeps its sheet row number.
 */
export function snapshotFrom(values: string[][], headerRow: number | null = null) {
  const filled = (row: string[]) => row.filter((c) => c.trim() !== '').length;
  const hi = headerRow != null ? headerRow - 1 : values.findIndex((row) => filled(row) >= 2);
  if (hi < 0 || hi >= values.length) return { headers: [] as string[], rows: [] as SheetRow[], headerRow: null as number | null, truncated: false };

  const width = Math.min(MAX_COLS, Math.max(0, ...values.slice(hi).map((row) => {
    let w = row.length;
    while (w > 0 && !(row[w - 1] ?? '').trim()) w--;
    return w;
  })));
  const seen = new Map<string, number>();
  const headers = Array.from({ length: width }, (_, i) => {
    const base = (values[hi][i] ?? '').trim().replace(/\s+/g, ' ') || `Column ${columnLetter(i)}`;
    const n = (seen.get(base.toLowerCase()) ?? 0) + 1;
    seen.set(base.toLowerCase(), n);
    return n > 1 ? `${base} (${n})` : base;
  });

  const rows: SheetRow[] = [];
  let truncated = false;
  for (let i = hi + 1; i < values.length; i++) {
    const c = Array.from({ length: width }, (_, j) => (values[i][j] ?? '').trim());
    if (!c.some((x) => x !== '')) continue;
    if (rows.length >= MAX_ROWS) { truncated = true; break; }
    rows.push({ r: i + 1, c });
  }
  return { headers, rows, headerRow: hi + 1, truncated };
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Column names that usually mean each import field, squashed (lowercase, letters and digits). */
const SYNONYMS: Record<string, string[]> = {
  client: ['client', 'clientname', 'jobclient', 'clientjob', 'company', 'customer', 'venue', 'account'],
  date: ['date', 'shiftdate', 'day', 'workdate', 'weekcommencing', 'weekstarting', 'wc', 'week'],
  worker_name: ['workername', 'name', 'staff', 'staffname', 'worker', 'employee', 'employeename', 'fullname', 'person'],
  worker_email: ['workeremail', 'email', 'emailaddress', 'staffemail'],
  hours: ['hours', 'hoursworked', 'hrs', 'totalhours', 'hour'],
  start: ['start', 'starttime', 'started', 'timein', 'clockin', 'signin', 'from'],
  finish: ['finish', 'finishtime', 'finished', 'end', 'endtime', 'timeout', 'clockout', 'signout', 'to'],
  break_mins: ['breakmins', 'break', 'breakminutes', 'unpaidbreak', 'breaks'],
  pay_rate: ['payrate', 'rate', 'hourlyrate', 'rateperhour', 'phr', 'payperhour', 'staffrate'],
  charge_rate: ['chargerate', 'clientrate', 'billrate', 'chargeperhour', 'billingrate'],
  paid_on: ['paidon', 'datepaid', 'paiddate', 'paymentdate', 'paid'],
  pay_reference: ['payreference', 'paymentreference', 'reference', 'ref'],
  notes: ['notes', 'note', 'comments', 'comment'],
  job_label: ['joblabel', 'job', 'event', 'eventname', 'shift', 'role', 'position'],
  job_notes: ['jobnotes', 'eventnotes'],
  invoice_ref: ['invoiceref', 'invoice', 'invoicenumber', 'invoiceno'],
  invoiced_on: ['invoicedon', 'invoicedate', 'dateinvoiced'],
  client_paid_on: ['clientpaidon', 'clientpaid', 'datereceived', 'receivedon'],
};

export const REQUIRED_FIELDS = ['client', 'date', 'worker_name', 'hours', 'pay_rate'];

const DATE_FIELDS = new Set(['date', 'paid_on', 'invoiced_on', 'client_paid_on']);
const NUMBER_FIELDS = new Set(['hours', 'pay_rate', 'charge_rate', 'break_mins']);
const TIME_FIELDS = new Set(['start', 'finish']);
const looksLikeTime = (v: string) => /^\d{1,2}([:.]\d{2}){1,2}\s*([ap]\.?m\.?)?$|^\d{1,2}\s*[ap]m$/i.test(v);
const looksLikeDate = (v: string) => /^\d{4}-\d{1,2}-\d{1,2}$/.test(v) || /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(v);
const looksLikeNumber = (v: string) => /^-?£?\s*-?[\d,]*\.?\d+$/.test(v);

/**
 * Whether a column's filled cells fit the field: a date field wants dates, a
 * number field numbers. "Paid" is a date on one sheet and an amount on
 * another (VERGO_Staff_hours has both "Paid" £150.00 and "Date paid"), so the
 * name alone is not enough. Most cells, not all: a stray note is allowed.
 * With no rows to look at, every column fits.
 */
function fits(field: string, col: number, rows: SheetRow[]): boolean {
  const test = DATE_FIELDS.has(field) ? looksLikeDate : NUMBER_FIELDS.has(field) ? looksLikeNumber : TIME_FIELDS.has(field) ? looksLikeTime : null;
  if (!test) return true;
  const filled = rows.map((r) => (r.c[col] ?? '').trim()).filter((v) => v !== '');
  if (!filled.length) return true;
  return filled.filter(test).length >= filled.length * 0.8;
}

/**
 * A first guess at the mapping from column names (and, given the rows, what
 * is in the columns); each column is used once.
 */
export function guessMapping(headers: string[], rows: SheetRow[] = []): Mapping {
  const out: Mapping = {};
  const used = new Set<string>();
  const ok = (field: string, h: string) => !used.has(h) && fits(field, headers.indexOf(h), rows);
  // Exact field names first, then synonyms in their order of preference.
  for (const field of SHIFT_IMPORT_HEADERS) {
    const h = headers.find((x) => squash(x) === squash(field) && ok(field, x));
    if (h) { out[field] = { col: h }; used.add(h); }
  }
  for (const field of SHIFT_IMPORT_HEADERS) {
    if (out[field]) continue;
    for (const syn of SYNONYMS[field] ?? []) {
      const h = headers.find((x) => squash(x) === syn && ok(field, x));
      if (h) { out[field] = { col: h }; used.add(h); break; }
    }
  }
  return out;
}

/** Keeps known fields whose column still exists or whose value is filled. */
export function cleanMapping(input: unknown, headers: string[]): Mapping {
  const out: Mapping = {};
  if (!input || typeof input !== 'object') return out;
  for (const field of SHIFT_IMPORT_HEADERS) {
    const e = (input as any)[field];
    if (e && typeof e.col === 'string' && headers.includes(e.col)) out[field] = { col: e.col };
    else if (e && typeof e.value === 'string' && e.value.trim()) out[field] = { value: e.value.trim().slice(0, 200) };
  }
  return out;
}

const csvCell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/**
 * The mapped copy as the import's CSV, and the sheet row behind each CSV line
 * (line n, counting the header as 1, is sheetRows[n - 2]). Rows with nothing in
 * any mapped column are dropped. A row with no worker name or no date (from
 * their columns) cannot be a shift, such as a totals line under the table: it
 * is left out and listed in notLines, so no row disappears unseen.
 */
export function mappedCsv(headers: string[], rows: SheetRow[], mapping: Mapping) {
  const missing = REQUIRED_FIELDS.filter((f) => !mapping[f]);
  if (missing.length) throw new SheetsError(`Map these first: ${missing.join(', ')}.`, 400);
  const fields = SHIFT_IMPORT_HEADERS.filter((f) => mapping[f]);
  const fromCols = fields.filter((f) => 'col' in mapping[f]);
  const cell = (row: SheetRow, f: string) => {
    const m = mapping[f];
    return 'value' in m ? m.value : row.c[headers.indexOf(m.col)] ?? '';
  };
  const lines = [fields.join(',')];
  const sheetRows: number[] = [];
  const notLines: number[] = [];
  for (const row of rows) {
    if (!fromCols.some((f) => cell(row, f).trim() !== '')) continue;
    if (['worker_name', 'date'].some((f) => cell(row, f).trim() === '')) { notLines.push(row.r); continue; }
    lines.push(fields.map((f) => csvCell(cell(row, f))).join(','));
    sheetRows.push(row.r);
  }
  return { csv: lines.join('\r\n') + '\r\n', sheetRows, notLines };
}

/** The tab to read: the one asked for, else the one saved, else the first. */
function pickTab(tabs: SheetTab[], gid: number | null): SheetTab {
  const tab = gid == null ? tabs[0] : tabs.find((t) => t.gid === gid);
  if (!tab) throw new SheetsError(gid == null ? 'That spreadsheet has no tabs.' : 'That tab is no longer in the spreadsheet.', 404);
  return tab;
}

/** Reads the file and the tab, without saving: used before a link is created. */
export async function readSheet(spreadsheetId: string, gid: number | null, headerRow: number | null = null) {
  const file = await getSpreadsheet(spreadsheetId);
  const tab = pickTab(file.tabs, gid);
  const values = await getTabValues(spreadsheetId, tab.title);
  return { file, tab, snap: snapshotFrom(values, headerRow) };
}

/** Pulls a link's tab again and saves the copy; a failure is saved as lastError and rethrown. */
export async function syncSheetLink(id: string) {
  const link = await prisma.sheetLink.findUniqueOrThrow({ where: { id } });
  try {
    const { file, tab, snap } = await readSheet(link.spreadsheetId, link.sheetGid, link.headerRow);
    return await prisma.sheetLink.update({
      where: { id },
      data: {
        fileTitle: file.title.slice(0, 300), tabTitle: tab.title.slice(0, 200), tabs: file.tabs.map(({ gid, title }) => ({ gid, title })) as unknown as Prisma.InputJsonValue,
        headers: snap.headers, rows: snap.rows as unknown as Prisma.InputJsonValue, rowCount: snap.rows.length,
        lastSyncedAt: new Date(),
        lastError: snap.truncated ? `Only the first ${MAX_ROWS} rows are kept.` : snap.headers.length ? null : 'The tab is empty.',
      },
    });
  } catch (error: any) {
    await prisma.sheetLink.update({ where: { id }, data: { lastError: String(error?.message ?? error).slice(0, 500) } }).catch(() => {});
    throw error;
  }
}

/** Every link marked autoSync, one at a time, so a slow sheet holds no one else up for long. */
export async function syncAllSheetLinks() {
  if (!sheetsConfigured()) return { synced: 0, failed: 0 };
  const links = await prisma.sheetLink.findMany({ where: { autoSync: true }, select: { id: true } });
  let synced = 0, failed = 0;
  for (const l of links) {
    try { await syncSheetLink(l.id); synced++; } catch { failed++; }
  }
  return { synced, failed };
}

let timer: NodeJS.Timeout | null = null;

/** Hourly, and once five minutes after start: pull linked tabs, then write the admin's tab. Off when no service account is set. */
export function startSheetSync() {
  if (timer || !sheetsConfigured()) return;
  const run = () => void syncAllSheetLinks()
    .then((n) => { if (n.failed) console.warn(`[SHEETS] Pulled ${n.synced} sheet(s), ${n.failed} failed`); })
    .catch((e) => console.error('[SHEETS] Sheet sync failed', e))
    // Then the admin's tabs, if set: the shift log it adds to and the Paid check (ops/sheetExport.ts); its error is kept on the setting.
    .then(() => writeSheetExport())
    .catch((e) => console.warn('[SHEETS] Writing the admin tab failed:', e?.message ?? e));
  setTimeout(run, 5 * 60_000).unref();
  timer = setInterval(run, 60 * 60 * 1000);
  timer.unref();
}

export function stopSheetSync() {
  if (timer) clearInterval(timer);
  timer = null;
}
