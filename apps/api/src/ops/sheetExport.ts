/**
 * The admin's two tabs in a Google Sheet, written every hour and on "Write
 * now" (Ops > Google Sheets).
 *
 * The shift log (default "From the admin") is only ever added to. Each write
 * reads the tab, finds the shifts already there by their Shift ID, and adds
 * the new ones below the last row. A shift is added once its hours are
 * settled: an Ops shift once its times are confirmed, its timesheet approved
 * or it is paid; a board shift once logged. Rows already there are left as
 * they are, with one exception: when a shift is paid the admin fills in its
 * Paid, Date paid and Payment ref cells, and only where a cell is blank or
 * still holds the admin's own words ("Not paid"). Rows written before
 * 16 Dec 2026, when the admin replaced the whole tab and wrote shifts before
 * their hours were settled, say "Not paid: times to confirm": once such a
 * shift settles, its times, hours and pay are brought up to date once, and the
 * Paid cell moves on, so it never happens again. Anything people type,
 * columns they add, rows they sort or colour, stays. Columns are found by
 * their header, so they can be moved.
 *
 * The Paid check (default "Paid check") is a report, not a log: one row per
 * person (shifts, paid, not paid, owed, oldest unpaid, last paid) and then
 * every unpaid shift. It is rebuilt each time from the admin's pay records,
 * so it always shows today's position.
 *
 * Linked tabs are only read. The spreadsheet must be shared with the service
 * account as Editor. Where to write is one Ops setting (SHEET_EXPORT_KEY),
 * outside the generic settings route, with the last write's result beside it.
 */

import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import {
  addTab, getSpreadsheet, getTabValues, replaceTabValues, setCells, sheetsConfigured, SheetsError, writeRowsAt, type SheetTab,
} from '../services/googleSheets';
import { loadHoursLog, type HoursShift } from './hoursLog';
import { londonClock, londonDateKey } from './time';

export const SHEET_EXPORT_KEY = 'sheetExport';
export const DEFAULT_EXPORT_TAB = 'From the admin';
export const DEFAULT_PAID_TAB = 'Paid check';
/** Hours begin here: the earliest shift any part of the admin holds is later. */
const FROM = '2020-01-01';

const exportSchema = z.object({
  spreadsheetId: z.string().min(20).max(200),
  tabTitle: z.string().min(1).max(100),
  /** Settings saved before the Paid check existed get the default. */
  paidTabTitle: z.string().min(1).max(100).default(DEFAULT_PAID_TAB),
  fileTitle: z.string().max(300).nullable(),
  gid: z.number().int().nullable(),
  paidGid: z.number().int().nullable().default(null),
  lastWrittenAt: z.string().nullable(),
  /** Shifts in the log tab after the last write. */
  rows: z.number().int().nullable(),
  /** Shifts the last write added. */
  added: z.number().int().nullable().default(null),
  /** People with shifts not yet paid, at the last write. */
  unpaidPeople: z.number().int().nullable().default(null),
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
const NOTE_PREFIX = 'Added to by the VERGO admin';
/** Notes the admin has put in the header row, now or before; the admin may update its own. */
const OWN_NOTE = /^(Added to by|Written by) the VERGO admin/;

/**
 * Text written as text: the leading apostrophe stops Sheets reading it as a
 * formula (=, +, -, @), a number ("00123" losing its zeros, "1E3" becoming
 * 1000) or a date. Sheets hides the apostrophe and never returns it, so the
 * Shift ID read back is the one written.
 */
const text = (v: string | null | undefined) => {
  const s = (v ?? '').trim();
  return s ? `'${s}` : '';
};
const num = (v: string | number | null) => (v == null || v === '' ? '' : Number(v));

export const PAID_WORDS = {
  paid: 'Paid',
  notPaid: 'Not paid',
  toConfirm: 'Not paid: times to confirm',
  board: 'No paid date (board)',
} as const;
const OWN_PAID_WORDS = new Set<string>(Object.values(PAID_WORDS));

function status(s: HoursShift): string {
  if (s.source === 'board') return PAID_WORDS.board;
  if (s.state === 'PAID') return PAID_WORDS.paid;
  if (s.state === 'AWAITING') return PAID_WORDS.toConfirm;
  return PAID_WORDS.notPaid;
}

/**
 * Settled: its hours will not change, so it can go in the log. An Ops shift
 * once its times are confirmed, or it is paid or invoiced (hours locked):
 * confirming times on a worked, unpaid shift resets its hours (ops/shiftTimes.ts).
 */
export const settled = (s: HoursShift) => s.source === 'board' || s.times != null || s.state === 'PAID' || s.invoiced;

const noteText = (now: Date) =>
  `${NOTE_PREFIX}, last ${londonDateKey(now)} ${londonClock(now)}. New shifts are added below; the admin only fills in Paid, Date paid and Payment ref when a shift is paid. Nothing else here is changed.`;

/** One shift as a log row, by header name. */
function shiftCells(s: HoursShift): Record<string, string | number> {
  return {
    Date: s.date, // ISO: Sheets reads it as a date in any locale
    Name: text(s.name), Client: text(s.client), Job: text(s.title), Reference: text(s.reference),
    Start: s.times ? s.times.start : s.start ?? '', Finish: s.times ? s.times.finish : s.finish ?? '', 'Break (min)': s.times ? s.times.breakMins : '',
    Hours: s.hours, Rate: num(s.rate), Pay: num(s.pay),
    'Times confirmed': s.source === 'ops' ? (s.times ? 'Yes' : 'No') : '',
    Paid: status(s), 'Date paid': s.paidOn ?? '', 'Payment ref': text(s.payReference),
    From: s.source === 'ops' ? 'Ops' : 'Board', 'Shift ID': text(s.id),
  };
}

const norm = (h: string) => h.trim().toLowerCase();
/** What a shift written before it settled may have had wrong. */
const PROVISIONAL = ['Start', 'Finish', 'Break (min)', 'Hours', 'Pay', 'Times confirmed'];

/**
 * What to do to the log tab, given what is in it now (as the sheet shows it):
 * the header to write if the tab is empty, the rows to add below, and the
 * cells to fill in. Pure, so it is tested without Google.
 */
export function planLog(existing: string[][], shifts: HoursShift[], now = new Date()) {
  // Empty only if nothing at all is in it: a blank row 1 above data is not an empty tab.
  const fresh = existing.every((row) => row.every((c) => !c.trim()));
  const header = fresh ? [...EXPORT_HEADERS, noteText(now)] : existing[0];
  const col = new Map<string, number>();
  header.forEach((h, i) => { if (!col.has(norm(h))) col.set(norm(h), i); });
  const idCol = col.get(norm('Shift ID'));
  if (idCol == null) return { error: 'no Shift ID column' as const };

  const at = new Map<string, number>(); // shift id -> 1-based row
  existing.slice(1).forEach((row, i) => { const id = (row[idCol] ?? '').trim(); if (id && !at.has(id)) at.set(id, i + 2); });

  const cells: Array<{ row: number; col: number; value: string | number }> = [];
  if (!fresh) {
    const noteCol = header.findIndex((h) => OWN_NOTE.test(h.trim()));
    if (noteCol >= 0) cells.push({ row: 1, col: noteCol + 1, value: noteText(now) });
  }

  const add: Array<Array<string | number>> = [];
  const order = [...shifts].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  for (const s of order) {
    const row = at.get(s.id);
    const want = shiftCells(s);
    const wantBy = new Map(Object.entries(want).map(([k, v]) => [norm(k), v]));
    if (row == null) {
      if (!settled(s)) continue;
      add.push(header.map((h) => wantBy.get(norm(h)) ?? ''));
      continue;
    }
    // Already there: only the paid cells, and only where blank or still the admin's own words.
    const have = existing[row - 1] ?? [];
    const paidCol = col.get(norm('Paid'));
    // A row the old full-replace export wrote before the shift settled: bring its hours up to date, once.
    if (paidCol != null && (have[paidCol] ?? '').trim() === PAID_WORDS.toConfirm && settled(s)) {
      for (const name of PROVISIONAL) {
        const c = col.get(norm(name));
        if (c != null && String(want[name]) !== (have[c] ?? '').trim()) cells.push({ row, col: c + 1, value: want[name] });
      }
    }
    if (paidCol != null) {
      const cur = (have[paidCol] ?? '').trim();
      if ((cur === '' || OWN_PAID_WORDS.has(cur)) && cur !== want.Paid) cells.push({ row, col: paidCol + 1, value: want.Paid });
    }
    for (const name of ['Date paid', 'Payment ref']) {
      const c = col.get(norm(name));
      if (c != null && !(have[c] ?? '').trim() && want[name] !== '') cells.push({ row, col: c + 1, value: want[name] });
    }
  }
  return { fresh, header, add, cells, startRow: fresh ? 2 : existing.length + 1, total: at.size + add.length };
}

const money = (n: number) => Math.round(n * 100) / 100;

/**
 * The Paid check: one row per person, people owed first (longest waiting at
 * the top), then every shift not yet paid. Board shifts carry no paid date,
 * so they are counted apart and not called owed.
 */
export function paidCheckRows(shifts: HoursShift[], now = new Date()): { rows: Array<Array<string | number>>; unpaidPeople: number } {
  interface P { name: string; shifts: number; paid: number; unpaid: number; owed: number; toConfirm: number; toConfirmPay: number; board: number; oldest: string | null; lastPaid: string | null }
  const people = new Map<string, P>();
  for (const s of shifts) {
    const p = people.get(s.personKey) ?? { name: s.name, shifts: 0, paid: 0, unpaid: 0, owed: 0, toConfirm: 0, toConfirmPay: 0, board: 0, oldest: null, lastPaid: null };
    people.set(s.personKey, p);
    p.shifts++;
    if (s.source === 'board') { p.board++; continue; }
    if (s.state === 'PAID') {
      p.paid++;
      if (s.paidOn && (!p.lastPaid || s.paidOn > p.lastPaid)) p.lastPaid = s.paidOn;
      continue;
    }
    if (s.state === 'AWAITING' && !s.times) { p.toConfirm++; p.toConfirmPay += Number(s.pay) || 0; } else { p.unpaid++; p.owed += Number(s.pay) || 0; }
    if (!p.oldest || s.date < p.oldest) p.oldest = s.date;
  }
  const list = [...people.values()];
  const check = (p: P) => (p.unpaid ? 'Owed' : p.toConfirm ? 'Times to confirm' : p.paid ? 'All paid' : 'No paid record (board)');
  const rank = (p: P) => (p.unpaid ? 0 : p.toConfirm ? 1 : p.paid ? 2 : 3);
  list.sort((a, b) => rank(a) - rank(b) || (a.oldest ?? '9').localeCompare(b.oldest ?? '9') || a.name.localeCompare(b.name));

  const note = `Checked by the VERGO admin, ${londonDateKey(now)} ${londonClock(now)}, from its pay records (People > Pay run). Rebuilt every hour: type in another tab, not here.`;
  const rows: Array<Array<string | number>> = [
    ['Name', 'Check', 'Owed (£)', 'Not paid', 'Times to confirm', 'Pay to confirm (£)', 'Paid', 'Oldest unpaid', 'Last paid', 'Shifts', 'Board shifts (no paid date)', note],
    ...list.map((p) => [text(p.name), check(p), money(p.owed), p.unpaid, p.toConfirm, money(p.toConfirmPay), p.paid, p.oldest ?? '', p.lastPaid ?? '', p.shifts, p.board]),
  ];
  const unpaid = shifts
    .filter((s) => s.source === 'ops' && s.state !== 'PAID')
    .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  rows.push([], ['Not paid yet', `${unpaid.length} shift${unpaid.length === 1 ? '' : 's'}`],
    ['Date', 'Name', 'Client', 'Job', 'Hours', 'Pay (£)', 'Why', 'Shift ID'],
    ...unpaid.map((s) => [s.date, text(s.name), text(s.client), text(s.title), s.hours, num(s.pay), s.state === 'AWAITING' && !s.times ? 'Times to confirm' : 'Not paid', text(s.id)]));
  return { rows, unpaidPeople: list.filter((p) => p.unpaid || p.toConfirm).length };
}

/** Saves how a write went, unless the export was stopped or moved while it ran. */
async function saveIfStill(was: SheetExport, value: SheetExport, actor: string) {
  const now = await loadSheetExport();
  if (!now || now.spreadsheetId !== was.spreadsheetId || now.tabTitle !== was.tabTitle || now.paidTabTitle !== was.paidTabTitle) return;
  await saveSheetExport(value, actor);
}

let running: Promise<SheetExport | null> | null = null;

/** The tab, adding it (bold, frozen header, Google's 1,000 rows) if it is not there, or was deleted. */
async function ensureTab(spreadsheetId: string, tabs: SheetTab[], title: string): Promise<SheetTab> {
  return tabs.find((t) => t.title === title) ?? { gid: await addTab(spreadsheetId, title), title, rows: 1000 };
}

/*
 * One write at a time across every server: each machine runs the hourly
 * write, and two adding to the log at once would add the same shifts twice.
 * A lease row in OpsSetting, taken only if free or expired (a crashed write
 * frees it after LEASE_MS). Unknown keys are ignored by loadOpsSettings.
 */
const LOCK_KEY = 'sheetExportLock';
const LEASE_MS = 5 * 60_000;

async function takeLock(holder: string): Promise<boolean> {
  const value = JSON.stringify({ holder, until: new Date(Date.now() + LEASE_MS).toISOString() });
  const got = await prisma.$queryRaw<Array<{ key: string }>>`
    INSERT INTO "OpsSetting" ("key", "value", "updatedAt", "updatedBy")
    VALUES (${LOCK_KEY}, ${value}::jsonb, now(), ${holder.slice(0, 100)})
    ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updatedAt" = now(), "updatedBy" = EXCLUDED."updatedBy"
    WHERE ("OpsSetting"."value"->>'until')::timestamptz < now()
    RETURNING "key"`;
  return got.length === 1;
}

async function freeLock(holder: string) {
  await prisma.$executeRaw`DELETE FROM "OpsSetting" WHERE "key" = ${LOCK_KEY} AND "value"->>'holder' = ${holder}`;
}

/** Waits up to two minutes for another server's write to finish (they take seconds). */
async function withLock<T>(work: () => Promise<T>): Promise<T> {
  const holder = `${process.env.FLY_MACHINE_ID ?? 'local'}:${process.pid}:${randomUUID()}`;
  const giveUp = Date.now() + 120_000;
  while (!(await takeLock(holder))) {
    if (Date.now() > giveUp) throw new SheetsError('Another write to the sheet is still running. Try again in a minute.', 409);
    await new Promise((r) => setTimeout(r, 2000));
  }
  try { return await work(); } finally { await freeLock(holder).catch(() => {}); }
}

/**
 * Adds to the log tab and rebuilds the Paid check, then saves how it went.
 * A failure is saved as lastError and rethrown. A second call while one is
 * running waits for that one.
 */
export function writeSheetExport(actor = 'system'): Promise<SheetExport | null> {
  running ??= withLock(async () => {
    const config = await loadSheetExport();
    if (!config || !sheetsConfigured()) return config;
    try {
      const file = await getSpreadsheet(config.spreadsheetId);
      const logTab = await ensureTab(config.spreadsheetId, file.tabs, config.tabTitle);
      const paidTab = await ensureTab(config.spreadsheetId, file.tabs, config.paidTabTitle);
      const { shifts } = await loadHoursLog(FROM, londonDateKey(new Date()));

      const existing = await getTabValues(config.spreadsheetId, config.tabTitle);
      const plan = planLog(existing, shifts);
      if ('error' in plan) {
        throw new SheetsError(`Row 1 of "${config.tabTitle}" has no "Shift ID" heading, so the admin cannot tell which shifts are already there and has added nothing. Put the heading back, or pick a new tab name.`, 409);
      }
      if (plan.fresh) await setCells(config.spreadsheetId, config.tabTitle, plan.header.map((value, i) => ({ row: 1, col: i + 1, value })));
      await writeRowsAt(config.spreadsheetId, logTab, plan.startRow, plan.add);
      await setCells(config.spreadsheetId, config.tabTitle, plan.cells);

      const check = paidCheckRows(shifts);
      await replaceTabValues(config.spreadsheetId, config.paidTabTitle, check.rows);

      const done: SheetExport = {
        ...config, fileTitle: file.title.slice(0, 300), gid: logTab.gid, paidGid: paidTab.gid, lastWrittenAt: new Date().toISOString(),
        rows: plan.total, added: plan.add.length, unpaidPeople: check.unpaidPeople, lastError: null,
      };
      await saveIfStill(config, done, actor);
      return done;
    } catch (error: any) {
      const message = error instanceof SheetsError ? error.message : `Could not write the sheet (${String(error?.message ?? error).slice(0, 300)})`;
      await saveIfStill(config, { ...config, lastError: message.slice(0, 500) }, actor).catch(() => {});
      throw error;
    }
  }).finally(() => { running = null; });
  return running;
}
