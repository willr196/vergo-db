/**
 * A shift's confirmed times and its paid date, set from People > Hours
 * (routes/ops/pay.ts) or from a linked pay sheet (ops/shiftImport.ts). One set
 * of rules for both, so a sheet can do no more than the office can by hand.
 *
 * Confirmed times are the shift's actual start and finish (checkedInAt and
 * checkedOutAt, the fields the app's check-in/out and the Ops timesheet edit
 * already use) plus the unpaid break, approved by the office. Confirming them:
 * - on a shift still waiting on its timesheet approves it, with the hours the
 *   times make (net of the break), so it becomes payable;
 * - on a worked, unpaid shift sets its hours to what the times make;
 * - on a paid or invoiced shift only records the times, and only if they make
 *   the hours already paid or invoiced: those hours are locked.
 *
 * Paid is staffPaidAt (and staffPayReference), as in Pay run.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { PRICING } from '../config/pricing';
import { writeAudit } from './audit';
import { dateKey, londonClock, londonDateKey, londonInstant } from './time';

const Decimal = Prisma.Decimal;
type Dec = Prisma.Decimal;
type Db = Prisma.TransactionClient | typeof prisma;

const failWith = (statusCode: number, message: string): never => {
  throw Object.assign(new Error(message), { statusCode });
};

/**
 * A time of day as a sheet or a person writes it, as "HH:MM": "9:00",
 * "09:00:00", "9.30", "9am", "9:30 pm", "1730". Null when it is not one.
 */
export function parseClock(value: string): string | null {
  const v = value.trim().toLowerCase().replace(/\s+/g, '');
  if (!v) return null;
  const m = /^(\d{1,2})(?:[:.](\d{2}))?(?::(\d{2}))?(am|pm)?$/.exec(v) ?? /^(\d{2})(\d{2})()?(am|pm)?$/.exec(v);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  const ampm = m[4];
  if (!m[2] && !ampm && v.length <= 2) return null; // "9" alone is a number, not a time
  if (min > 59) return null;
  if (ampm) {
    if (h < 1 || h > 12) return null;
    if (ampm === 'am' && h === 12) h = 0;
    if (ampm === 'pm' && h !== 12) h += 12;
  } else if (h > 23) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** Hours between two HH:MM times less a break; a finish at or before the start runs past midnight. */
export function timesHours(start: string, finish: string, breakMins = 0): Dec {
  const toMin = (c: string) => Number(c.slice(0, 2)) * 60 + Number(c.slice(3, 5));
  let mins = toMin(finish) - toMin(start);
  if (mins <= 0) mins += 24 * 60;
  return new Decimal(Math.max(0, mins - breakMins)).dividedBy(60).toDecimalPlaces(2);
}

/** The instants of a shift's start and finish on its London date; a finish at or before the start is the next day. */
export function timesInstants(date: string, start: string, finish: string) {
  const inAt = londonInstant(date, start);
  let outAt = londonInstant(date, finish);
  if (outAt <= inAt) {
    const next = new Date(`${date}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    outAt = londonInstant(next.toISOString().slice(0, 10), finish);
  }
  return { inAt, outAt };
}

/** The confirmed times of a shift, or null: both ends recorded and the office has approved them. */
export function confirmedTimes(row: { checkedInAt: Date | null; checkedOutAt: Date | null; breakMins: number | null; timesheetAdminApprovedAt: Date | null }) {
  if (!row.checkedInAt || !row.checkedOutAt || !row.timesheetAdminApprovedAt) return null;
  return { start: londonClock(row.checkedInAt), finish: londonClock(row.checkedOutAt), breakMins: row.breakMins ?? 0 };
}

export const shiftTimesSelect = {
  id: true, status: true, eventDate: true, opsBookingId: true, staffId: true, staffPaidAt: true, invoicedAt: true,
  hoursEstimated: true, hourlyRateCharged: true, checkedInAt: true, checkedOutAt: true, breakMins: true,
  timesheetAdminApprovedAt: true, timesheetDisputedAt: true,
  requirement: { select: { minimumHours: true } },
} satisfies Prisma.BookingSelect;

export type ShiftTimesRow = Prisma.BookingGetPayload<{ select: typeof shiftTimesSelect }>;

export interface TimesInput { start: string; finish: string; breakMins: number }

/**
 * Why these times cannot be confirmed on this shift, or null when they can.
 * Shared by the Hours page (an error) and the sheet preview (a note on the row).
 */
export function timesBlocker(row: ShiftTimesRow, t: TimesInput, today = londonDateKey(new Date())): string | null {
  if (!row.opsBookingId) return 'Not an Ops shift.';
  if (row.status !== 'CONFIRMED' && row.status !== 'COMPLETED') return `This shift is ${row.status.toLowerCase()}.`;
  if (dateKey(row.eventDate) > today) return 'This shift has not happened yet.';
  if (row.timesheetDisputedAt) return 'Its timesheet is disputed: resolve that in Ops first.';
  const net = timesHours(t.start, t.finish, t.breakMins);
  if (!net.greaterThan(0)) return 'These times make no hours.';
  const locked = row.staffPaidAt ? 'paid' : row.invoicedAt ? 'invoiced' : null;
  if (locked && row.status === 'COMPLETED') {
    const had = new Decimal(row.hoursEstimated ?? 0);
    if (!had.minus(net).abs().lessThan(0.01)) {
      return `It was ${locked} for ${had.toString()}h; ${t.start}–${t.finish}${t.breakMins ? ` less ${t.breakMins} min` : ''} makes ${net.toString()}h. Its hours are locked.`;
    }
  }
  return null;
}

/**
 * Confirms a shift's times (see the top of this file). Writes the shift and
 * an audit entry in the transaction given; returns the hours the times make.
 */
export async function applyShiftTimes(db: Db, row: ShiftTimesRow, t: TimesInput, actor: string, reason: string | null): Promise<Dec> {
  const blocker = timesBlocker(row, t);
  if (blocker) failWith(409, blocker);
  const date = dateKey(row.eventDate);
  const { inAt, outAt } = timesInstants(date, t.start, t.finish);
  const net = timesHours(t.start, t.finish, t.breakMins);
  const gross = timesHours(t.start, t.finish, 0);
  const now = new Date();
  const minimum = row.requirement?.minimumHours ?? new Decimal(PRICING.minimumChargeHours);
  const locked = row.status === 'COMPLETED' && (row.staffPaidAt || row.invoicedAt);
  const hoursChange = locked ? {} : {
    hoursEstimated: net,
    totalEstimated: new Decimal(row.hourlyRateCharged).times(Decimal.max(net, minimum)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
  };
  const approving = row.status === 'CONFIRMED';
  // The guard on status (and paid date) makes a second tab or a changed shift a conflict, not a double write.
  const done = await db.booking.updateMany({
    where: { id: row.id, status: row.status, staffPaidAt: row.staffPaidAt ? { not: null } : null },
    data: {
      checkedInAt: inAt, checkedOutAt: outAt, hoursWorked: gross, breakMins: t.breakMins,
      ...hoursChange,
      timesheetAdminApprovedAt: now, timesheetAdminApprovedBy: actor.slice(0, 100),
      ...(approving ? { status: 'COMPLETED', completedAt: now } : {}),
    },
  });
  if (done.count !== 1) failWith(409, 'This shift changed while you were confirming it. Reload and try again.');
  await writeAudit(actor, {
    action: approving ? 'TIMESHEET_APPROVED' : 'TIMESHEET_MODIFIED', entityType: 'OpsBooking', entityId: row.opsBookingId!,
    oldValue: {
      assignmentId: row.id, hours: row.hoursEstimated == null ? null : Number(row.hoursEstimated),
      times: confirmedTimes(row),
    },
    newValue: { assignmentId: row.id, times: t, hours: Number(net), timesConfirmed: true },
    reason: reason ?? 'Times confirmed',
  }, db);
  return net;
}

/**
 * Marks one worked, unpaid shift paid on a London date (a pay sheet's "Date
 * paid"). Pay run's mark-paid does the same for many shifts at once.
 */
export async function applyShiftPaid(db: Db, row: { id: string; staffId: string }, paidOn: string, reference: string | null, actor: string, reason: string) {
  const paidAt = paidOn === londonDateKey(new Date()) ? new Date() : londonInstant(paidOn, '12:00');
  const done = await db.booking.updateMany({
    where: { id: row.id, status: 'COMPLETED', staffPaidAt: null },
    data: { staffPaidAt: paidAt, staffPayReference: reference },
  });
  if (done.count !== 1) failWith(409, 'This shift changed while it was being marked paid. Reload and try again.');
  await writeAudit(actor, {
    action: 'STAFF_PAID', entityType: 'Worker', entityId: row.staffId,
    newValue: { shiftIds: [row.id], paidAt: paidOn, reference }, reason,
  }, db);
}
