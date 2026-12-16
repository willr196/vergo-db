/**
 * The admin's own tab in a Google Sheet: every shift on People > Hours (Ops
 * shifts and Scheduling board crew), written in full every hour and on "Write
 * now" (Ops > Google Sheets). One row per person per shift, with its times,
 * hours, pay and whether it is paid.
 *
 * The tab is the admin's: each write replaces it, so anything typed there is
 * lost; people keep their own rows on their own tabs. Only this tab is ever
 * written; linked tabs are only read. The spreadsheet must be shared with the
 * service account as Editor.
 *
 * Where to write is one Ops setting (SHEET_EXPORT_KEY), outside the generic
 * settings route, with the last write's time, row count and error beside it.
 */

import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { addTab, getSpreadsheet, replaceTabValues, sheetsConfigured, SheetsError } from '../services/googleSheets';
import { loadHoursLog, type HoursShift } from './hoursLog';
import { londonClock, londonDateKey } from './time';

export const SHEET_EXPORT_KEY = 'sheetExport';
export const DEFAULT_EXPORT_TAB = 'From the admin';
/** Hours begin here: the earliest shift any part of the admin holds is later. */
const FROM = '2020-01-01';

const exportSchema = z.object({
  spreadsheetId: z.string().min(20).max(200),
  tabTitle: z.string().min(1).max(100),
  fileTitle: z.string().max(300).nullable(),
  gid: z.number().int().nullable(),
  lastWrittenAt: z.string().nullable(),
  rows: z.number().int().nullable(),
  lastError: z.string().nullable(),
});
export type SheetExport = z.infer<typeof exportSchema>;

export async function loadSheetExport(): Promise<SheetExport | null> {
  const row = await prisma.opsSetting.findUnique({ where: { key: SHEET_EXPORT_KEY } });
  const parsed = row ? exportSchema.safeParse(row.value) : null;
  return parsed?.success ? parsed.data : null;
}

export async function saveSheetExport(value: SheetExport | null, actor: string) {
  if (!value) {
    await prisma.opsSetting.deleteMany({ where: { key: SHEET_EXPORT_KEY } });
    return;
  }
  const json = exportSchema.parse(value) as unknown as Prisma.InputJsonValue;
  await prisma.opsSetting.upsert({
    where: { key: SHEET_EXPORT_KEY },
    create: { key: SHEET_EXPORT_KEY, value: json, updatedBy: actor.slice(0, 100) },
    update: { value: json, updatedBy: actor.slice(0, 100) },
  });
}

export const EXPORT_HEADERS = [
  'Date', 'Name', 'Client', 'Job', 'Reference', 'Start', 'Finish', 'Break (min)', 'Hours', 'Rate', 'Pay',
  'Times confirmed', 'Paid', 'Date paid', 'Payment ref', 'From', 'Shift ID',
];

/** Text that Sheets would read as a formula (=, +, -, @) is kept as text. */
const text = (v: string | null | undefined) => {
  const s = (v ?? '').trim();
  return /^[=+\-@]/.test(s) ? `'${s}` : s;
};
const num = (v: string | number | null) => (v == null || v === '' ? '' : Number(v));

function status(s: HoursShift): string {
  if (s.source === 'board') return 'No paid date (board)';
  if (s.state === 'PAID') return 'Paid';
  if (s.state === 'AWAITING') return 'Not paid: times to confirm';
  return 'Not paid';
}

/** The tab's rows: a header (with when it was written, to the right), then every shift, oldest first. */
export function exportRows(shifts: HoursShift[], now = new Date()): Array<Array<string | number>> {
  const note = `Written by the VERGO admin, ${londonDateKey(now)} ${londonClock(now)}. Replaced every hour: type in your own tab, not here.`;
  return [
    [...EXPORT_HEADERS, note],
    ...shifts.map((s) => [
      s.date, // ISO: Sheets reads it as a date in any locale
      text(s.name), text(s.client), text(s.title), text(s.reference),
      s.times ? s.times.start : s.start ?? '', s.times ? s.times.finish : s.finish ?? '', s.times ? s.times.breakMins : '',
      s.hours, num(s.rate), num(s.pay),
      s.source === 'ops' ? (s.times ? 'Yes' : 'No') : '',
      status(s), s.paidOn ?? '', text(s.payReference),
      s.source === 'ops' ? 'Ops' : 'Board', s.id,
    ]),
  ];
}

/** Saves how a write went, unless the export was stopped or moved while it ran. */
async function saveIfStill(was: SheetExport, value: SheetExport, actor: string) {
  const now = await loadSheetExport();
  if (!now || now.spreadsheetId !== was.spreadsheetId || now.tabTitle !== was.tabTitle) return;
  await saveSheetExport(value, actor);
}

let running: Promise<SheetExport | null> | null = null;

/**
 * Writes the tab now (adding it the first time, or again if someone deleted
 * it) and saves how it went. A failure is saved as lastError and rethrown.
 * A second call while one is running waits for that one.
 */
export function writeSheetExport(actor = 'system'): Promise<SheetExport | null> {
  running ??= (async () => {
    const config = await loadSheetExport();
    if (!config || !sheetsConfigured()) return config;
    try {
      const file = await getSpreadsheet(config.spreadsheetId);
      let gid = file.tabs.find((t) => t.title === config.tabTitle)?.gid ?? null;
      if (gid == null) gid = await addTab(config.spreadsheetId, config.tabTitle);
      const { shifts } = await loadHoursLog(FROM, londonDateKey(new Date()));
      const rows = exportRows(shifts);
      await replaceTabValues(config.spreadsheetId, config.tabTitle, rows);
      const done = { ...config, fileTitle: file.title.slice(0, 300), gid, lastWrittenAt: new Date().toISOString(), rows: rows.length - 1, lastError: null };
      await saveIfStill(config, done, actor);
      return done;
    } catch (error: any) {
      const message = error instanceof SheetsError ? error.message : `Could not write the sheet (${String(error?.message ?? error).slice(0, 300)})`;
      await saveIfStill(config, { ...config, lastError: message.slice(0, 500) }, actor).catch(() => {});
      throw error;
    }
  })().finally(() => { running = null; });
  return running;
}
