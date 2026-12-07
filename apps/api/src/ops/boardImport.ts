/**
 * Bring the Scheduling board (/scheduling/, the sched_* tables) across into
 * Ops, so bookings, workers and clients live in one place.
 *
 * The board's tables are the desktop tool's tables (see docs/VERGO-SCHEDULING.md;
 * a desktop backup restores onto them ids included), so this reads them into
 * the same shape a desktop backup gives and runs the same importer
 * (ops/legacyImport.ts): preview first, then import; every row recorded in
 * OpsLegacyImport by its id, so a second run only adds what is new, and a
 * board record that came from a desktop backup already imported is skipped.
 * Nothing on the board is changed or removed.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import type { LegacyData, Row } from './legacyDump';

const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** Decimals as strings and @db.Date columns as YYYY-MM-DD, as a backup has them. */
function asBackupRow(row: Record<string, unknown>, dateColumns: string[] = []): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (Prisma.Decimal.isDecimal(v)) out[k] = (v as Prisma.Decimal).toFixed(2);
    else if (dateColumns.includes(k)) out[k] = ymd(v as Date | null);
    else out[k] = v;
  }
  return out;
}

export async function boardData(): Promise<LegacyData> {
  const [clients, staff, jobs, assignments, leads, scheduleItems] = await Promise.all([
    prisma.schedClient.findMany({ orderBy: { createdAt: 'asc' } }),
    prisma.schedStaff.findMany({ orderBy: { createdAt: 'asc' } }),
    prisma.schedJob.findMany({ orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }),
    prisma.schedAssignment.findMany({ orderBy: { createdAt: 'asc' } }),
    prisma.schedLead.findMany({ orderBy: { createdAt: 'asc' } }),
    prisma.schedJobScheduleItem.findMany({ orderBy: { createdAt: 'asc' } }),
  ]);
  return {
    clients: clients.map((r) => asBackupRow(r)),
    staff: staff.map((r) => asBackupRow(r)),
    jobs: jobs.map(({ appJobId: _appJobId, ...r }) => asBackupRow(r, ['date', 'endDate'])),
    assignments: assignments.map((r) => asBackupRow(r)),
    leads: leads.map((r) => asBackupRow(r, ['contactedOn'])),
    scheduleItems: scheduleItems.map((r) => asBackupRow(r)),
  };
}
