/**
 * Google Sheets in the admin (Ops > Sheets): link a tab, pull it, read it,
 * and, for a sheet of hours and pay, map its columns and send it through the
 * past-shifts import. See ops/sheetLinks.ts.
 */

import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../prisma';
import { writeAudit, actorOf } from '../../ops/audit';
import { loadOpsSettings } from '../../ops/settings';
import { londonDateKey } from '../../ops/time';
import { planShiftImport, commitShiftImport, SHIFT_IMPORT_HEADERS } from '../../ops/shiftImport';
import { parseSheetLink, sheetsConfigured, sheetsServiceEmail, SheetsError } from '../../services/googleSheets';
import {
  PURPOSES, REQUIRED_FIELDS, readSheet, syncSheetLink, guessMapping, cleanMapping, mappedCsv,
  type SheetRow, type Mapping,
} from '../../ops/sheetLinks';
import { handle, fail } from './common';
import { loadSheetExport, saveSheetExport, writeSheetExport, DEFAULT_EXPORT_TAB, DEFAULT_PAID_TAB } from '../../ops/sheetExport';

const r = Router();

/** Google's errors carry a status the admin can act on; keep it. */
async function google<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (error: any) {
    if (error instanceof SheetsError) fail(error.statusCode, error.message);
    throw error;
  }
}

const listSelect = {
  id: true, name: true, spreadsheetId: true, sheetGid: true, tabTitle: true, fileTitle: true, purpose: true,
  autoSync: true, rowCount: true, lastSyncedAt: true, lastError: true, createdBy: true, createdAt: true,
} as const;

const sheetUrl = (l: { spreadsheetId: string; sheetGid: number }) =>
  `https://docs.google.com/spreadsheets/d/${l.spreadsheetId}/edit#gid=${l.sheetGid}`;

r.get('/sheets', handle(async (_req, res) => {
  const links = await prisma.sheetLink.findMany({ select: listSelect, orderBy: [{ purpose: 'asc' }, { name: 'asc' }] });
  res.json({
    ok: true,
    data: {
      configured: sheetsConfigured(),
      serviceEmail: sheetsServiceEmail(),
      links: links.map((l) => ({ ...l, url: sheetUrl(l) })),
    },
  });
}));

// ── The admin's tabs: a shift log it adds to and a Paid check, hourly (ops/sheetExport.ts) ──

const exportView = (x: Awaited<ReturnType<typeof loadSheetExport>>) => x && {
  ...x, url: `https://docs.google.com/spreadsheets/d/${x.spreadsheetId}/edit${x.gid != null ? `#gid=${x.gid}` : ''}`,
  paidUrl: `https://docs.google.com/spreadsheets/d/${x.spreadsheetId}/edit${x.paidGid != null ? `#gid=${x.paidGid}` : ''}`,
};

r.get('/sheets/export', handle(async (_req, res) => {
  res.json({ ok: true, data: { export: exportView(await loadSheetExport()), defaultTab: DEFAULT_EXPORT_TAB, defaultPaidTab: DEFAULT_PAID_TAB } });
}));

/** Where to write. Writes straight away, so a sheet not shared as Editor says so now, not in an hour. */
r.put('/sheets/export', handle(async (req, res) => {
  const tabName = (fallback: string) => z.string().trim().min(1).max(100).refine((t) => !/[[\]*?:/\\]/.test(t), 'A tab name cannot contain [ ] * ? : / \\').default(fallback);
  const body = z.object({
    link: z.string().trim().min(1).max(2000),
    tabTitle: tabName(DEFAULT_EXPORT_TAB),
    paidTabTitle: tabName(DEFAULT_PAID_TAB),
  }).parse(req.body);
  if (body.tabTitle.toLowerCase() === body.paidTabTitle.toLowerCase()) fail(400, 'The shift log and the Paid check need different tab names.');
  if (!sheetsConfigured()) fail(503, 'Google Sheets is not set up yet.');
  const parsed = parseSheetLink(body.link);
  if (!parsed) fail(400, 'That is not a Google Sheets link.');
  // The Paid check is rebuilt every hour, so it must not be a tab the admin reads; the log is kept apart from read tabs too.
  for (const tab of [body.tabTitle, body.paidTabTitle]) {
    const linkedTab = await prisma.sheetLink.findFirst({ where: { spreadsheetId: parsed.spreadsheetId, tabTitle: tab }, select: { name: true } });
    if (linkedTab) fail(409, `"${tab}" is linked here as "${linkedTab.name}", to be read. Pick another tab name for the admin to write to.`);
  }
  const actor = actorOf(req);
  const before = await loadSheetExport();
  await saveSheetExport({
    spreadsheetId: parsed.spreadsheetId, tabTitle: body.tabTitle, paidTabTitle: body.paidTabTitle,
    fileTitle: null, gid: null, paidGid: null, lastWrittenAt: null, rows: null, added: null, unpaidPeople: null, lastError: null,
  }, actor);
  await writeAudit(actor, {
    action: 'SHEET_EXPORT_SET', entityType: 'OpsSetting', entityId: 'sheetExport',
    oldValue: before ? { spreadsheetId: before.spreadsheetId, tabTitle: before.tabTitle } : null,
    newValue: { spreadsheetId: parsed.spreadsheetId, tabTitle: body.tabTitle, paidTabTitle: body.paidTabTitle },
  });
  const done = await google(() => writeSheetExport(actor));
  res.json({ ok: true, data: { export: exportView(done) } });
}));

r.post('/sheets/export/run', handle(async (req, res) => {
  if (!(await loadSheetExport())) fail(404, 'No sheet is set to write to.');
  const done = await google(() => writeSheetExport(actorOf(req)));
  res.json({ ok: true, data: { export: exportView(done) } });
}));

/** Stops writing; the tab and what is on it stay in the sheet. */
r.delete('/sheets/export', handle(async (req, res) => {
  const before = await loadSheetExport();
  if (!before) return res.json({ ok: true });
  const actor = actorOf(req);
  await saveSheetExport(null, actor);
  await writeAudit(actor, { action: 'SHEET_EXPORT_STOPPED', entityType: 'OpsSetting', entityId: 'sheetExport', oldValue: { spreadsheetId: before.spreadsheetId, tabTitle: before.tabTitle } });
  res.json({ ok: true });
}));

r.post('/sheets', handle(async (req, res) => {
  const body = z.object({
    link: z.string().trim().min(1).max(500),
    name: z.string().trim().max(120).optional(),
    purpose: z.enum(PURPOSES).default('reference'),
  }).parse(req.body);
  const parsed = parseSheetLink(body.link);
  if (!parsed) fail(400, 'Paste the link of a Google Sheet (docs.google.com/spreadsheets/d/...).');
  const { file, tab, snap } = await google(() => readSheet(parsed.spreadsheetId, parsed.gid));
  const existing = await prisma.sheetLink.findUnique({
    where: { spreadsheetId_sheetGid: { spreadsheetId: parsed.spreadsheetId, sheetGid: tab.gid } }, select: { id: true, name: true },
  });
  if (existing) fail(409, `That tab is already linked as "${existing.name}".`, { id: existing.id });
  const actor = actorOf(req);
  const link = await prisma.sheetLink.create({
    data: {
      name: (body.name || (file.tabs.length > 1 ? `${file.title} – ${tab.title}` : file.title) || 'Sheet').slice(0, 120),
      spreadsheetId: parsed.spreadsheetId, sheetGid: tab.gid, tabTitle: tab.title.slice(0, 200), fileTitle: file.title.slice(0, 300),
      tabs: file.tabs as any, purpose: body.purpose,
      mapping: body.purpose === 'shift_import' ? (guessMapping(snap.headers, snap.rows) as any) : undefined,
      headers: snap.headers, rows: snap.rows as any, rowCount: snap.rows.length,
      lastSyncedAt: new Date(), lastError: snap.headers.length ? null : 'The tab is empty.', createdBy: actor,
    },
    select: listSelect,
  });
  await writeAudit(actor, { action: 'SHEET_LINKED', entityType: 'SheetLink', entityId: link.id, newValue: { name: link.name, file: file.title, tab: tab.title, purpose: link.purpose } });
  res.status(201).json({ ok: true, data: { ...link, url: sheetUrl(link) } });
}));

r.get('/sheets/:id', handle(async (req, res) => {
  const link = await prisma.sheetLink.findUniqueOrThrow({ where: { id: req.params.id } });
  const headers = (link.headers as string[] | null) ?? [];
  res.json({
    ok: true,
    data: {
      ...link, url: sheetUrl(link), headers,
      importFields: SHIFT_IMPORT_HEADERS, requiredFields: REQUIRED_FIELDS,
      mapping: link.mapping ? cleanMapping(link.mapping, headers) : guessMapping(headers, (link.rows as SheetRow[] | null) ?? []),
    },
  });
}));

r.patch('/sheets/:id', handle(async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    purpose: z.enum(PURPOSES).optional(),
    autoSync: z.boolean().optional(),
    headerRow: z.number().int().min(1).max(1000).nullable().optional(),
    sheetGid: z.number().int().min(0).optional(),
    mapping: z.record(z.string(), z.union([z.object({ col: z.string().max(300) }), z.object({ value: z.string().max(200) })])).optional(),
  }).parse(req.body);
  const link = await prisma.sheetLink.findUniqueOrThrow({ where: { id: req.params.id } });
  const headers = (link.headers as string[] | null) ?? [];
  const data: Record<string, unknown> = {};
  for (const k of ['name', 'purpose', 'autoSync', 'headerRow', 'sheetGid'] as const) if (body[k] !== undefined) data[k] = body[k];
  if (body.mapping) data.mapping = cleanMapping(body.mapping, headers);
  if (body.sheetGid !== undefined && body.sheetGid !== link.sheetGid) {
    const tabs = (link.tabs as { gid: number }[] | null) ?? [];
    if (!tabs.some((t) => t.gid === body.sheetGid)) fail(400, 'That tab is not in the spreadsheet. Pull it again and retry.');
    const clash = await prisma.sheetLink.findUnique({ where: { spreadsheetId_sheetGid: { spreadsheetId: link.spreadsheetId, sheetGid: body.sheetGid } }, select: { name: true } });
    if (clash) fail(409, `That tab is already linked as "${clash.name}".`);
    data.mapping = undefined; // Different columns: guess again after the pull.
  }
  await prisma.sheetLink.update({ where: { id: link.id }, data });
  // A new tab or header row changes the columns: pull straight away.
  const repull = (body.sheetGid !== undefined && body.sheetGid !== link.sheetGid) || (body.headerRow !== undefined && body.headerRow !== link.headerRow);
  if (repull) await google(() => syncSheetLink(link.id));
  await writeAudit(actorOf(req), { action: 'SHEET_UPDATED', entityType: 'SheetLink', entityId: link.id, oldValue: { name: link.name, purpose: link.purpose, sheetGid: link.sheetGid, headerRow: link.headerRow, autoSync: link.autoSync }, newValue: body });
  res.json({ ok: true, data: { id: link.id, repulled: repull } });
}));

r.post('/sheets/:id/sync', handle(async (req, res) => {
  const link = await google(() => syncSheetLink(req.params.id));
  res.json({ ok: true, data: { id: link.id, rowCount: link.rowCount, lastSyncedAt: link.lastSyncedAt, lastError: link.lastError } });
}));

r.delete('/sheets/:id', handle(async (req, res) => {
  const link = await prisma.sheetLink.delete({ where: { id: req.params.id }, select: { id: true, name: true, spreadsheetId: true, tabTitle: true } });
  await writeAudit(actorOf(req), { action: 'SHEET_UNLINKED', entityType: 'SheetLink', entityId: link.id, oldValue: link });
  res.json({ ok: true, data: { id: link.id } });
}));

/**
 * Preview (commit false) or import the sheet's hours and pay as past shifts,
 * from the copy last pulled (pull first for the latest). Same rules as Staff
 * pay > Import past shifts; each line also carries its sheet row.
 */
r.post('/sheets/:id/import', handle(async (req, res) => {
  const body = z.object({ commit: z.boolean().default(false), pullFirst: z.boolean().default(false) }).parse(req.body);
  if (body.pullFirst) await google(() => syncSheetLink(req.params.id));
  const link = await prisma.sheetLink.findUniqueOrThrow({ where: { id: req.params.id } });
  if (link.purpose !== 'shift_import') fail(400, 'This sheet is for reference. Set it to "Hours and pay" to import from it.');
  const headers = (link.headers as string[] | null) ?? [];
  const mapping: Mapping = link.mapping ? cleanMapping(link.mapping, headers) : guessMapping(headers, (link.rows as SheetRow[] | null) ?? []);
  const { csv, sheetRows, notLines } = await google(async () => mappedCsv(headers, (link.rows as SheetRow[] | null) ?? [], mapping));
  if (sheetRows.length === 0) fail(400, 'No rows with a name and a date in the copy. Pull the sheet, or check the header row and mapping.');
  let plan;
  try { plan = await planShiftImport(csv, londonDateKey(new Date()), (await loadOpsSettings()).payTrackingStartsOn); } catch (error: any) {
    if (error?.statusCode) fail(error.statusCode, error.message);
    throw error;
  }
  const lines = plan.lines.map((l) => ({ ...l, sheetRow: sheetRows[l.line - 2] ?? null }));
  const extra = { lines, notLines, pulledAt: link.lastSyncedAt };
  if (!body.commit) return res.json({ ok: true, data: { ...plan, ...extra, committed: false } });
  if (plan.summary.errors) fail(400, 'Fix the rows with errors in the sheet, pull it again, then import.', extra);
  if (!plan.summary.toImport && !plan.summary.updates) fail(409, 'Nothing to import or fill in: every row is already in or left out.', extra);
  const actor = actorOf(req);
  const done = await commitShiftImport(plan.lines, actor);
  await writeAudit(actor, { action: 'SHEET_IMPORTED', entityType: 'SheetLink', entityId: link.id, newValue: { name: link.name, created: done.created, updated: done.updated, pulledAt: link.lastSyncedAt } });
  res.status(201).json({ ok: true, data: { ...plan, ...extra, committed: true, ...done } });
}));

export default r;
