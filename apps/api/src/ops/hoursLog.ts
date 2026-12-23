/**
 * Hours (People > Hours): who worked, when, for how long, and what it pays,
 * across both places work is recorded today.
 *
 * - The Scheduling board (sched_* tables): the crew on each day's job, with the
 *   hours on each assignment and the person's rate (or the assignment's own).
 * - Ops: a shift is a Booking row on an Ops booking (see ops/staffPay.ts).
 *
 * Nothing is stored here. Hours are logged where they already live: crew on a
 * board job (added or corrected from the Hours page through the board's own
 * crew calls) or a shift in Ops. A board assignment already brought into Ops
 * (OpsLegacyImport) is counted once, as its Ops shift.
 *
 * Alongside the worked shifts it lists the board jobs that ran with fewer
 * people logged than they needed, so nothing worked goes unrecorded.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { payStateOf, payHours, shiftPay, payBreakdown, nightPayOf, money2, hoursOut } from './staffPay';
import { dateKey, londonDateKey, londonClock } from './time';
import { confirmedTimes } from './shiftTimes';

const Decimal = Prisma.Decimal;
type Dec = Prisma.Decimal;

export interface HoursShift {
  id: string;
  source: 'board' | 'ops';
  personKey: string;
  /** The board person's id or the Ops worker's user id, by source. */
  staffId: string;
  name: string;
  date: string;
  start: string | null;
  finish: string | null;
  title: string;
  client: string | null;
  venue: string | null;
  reference: string | null;
  jobId: string;
  hours: number;
  rate: string | null;
  pay: string;
  /** Of pay, the night uplift on hours after midnight (Ops shifts only). */
  nightPay?: string;
  /** Ops: WORKED, PAID or AWAITING (timesheet not approved). Board: LOGGED (the board keeps no paid date). */
  state: 'WORKED' | 'PAID' | 'AWAITING' | 'LOGGED';
  /** A board job still marked draft: worth a look that it ran. */
  draft: boolean;
  /** Ops: the start, finish and break the office confirmed (People > Hours, or a pay sheet), else null. */
  times: { start: string; finish: string; breakMins: number } | null;
  /** Ops: the London date it was paid, and the payment reference. */
  paidOn: string | null;
  payReference: string | null;
  /** Ops: invoiced to the client, so its hours are locked. */
  invoiced: boolean;
  /** Ops: its timesheet is disputed, and what about (Dispute / Resolve on Hours). */
  disputed: boolean;
  disputeReason?: string | null;
  /** Ops: the client's name when they approved the times, else null. */
  clientApprovedBy?: string | null;
  /** Ops: the worker's own check-in and check-out in the app (London clock), to compare. */
  app?: { in: string | null; out: string | null } | null;
}

export interface HoursPerson {
  key: string;
  name: string;
  boardStaffId: string | null;
  opsUserId: string | null;
  shifts: number;
  hours: number;
  pay: string;
  /** Shifts with no rate recorded: hours count, pay does not. */
  noRate: number;
}

export interface HoursGap {
  jobId: string;
  reference: string;
  date: string;
  start: string;
  finish: string;
  title: string;
  client: string | null;
  venue: string | null;
  needed: number;
  logged: number;
  /** The job's hours (times less break), the default for someone added to it. */
  jobHours: number;
}

/** One person on the board or in Ops, before the two are joined. */
interface Who { kind: 'board' | 'ops'; id: string; firstName: string; lastName: string; email: string | null }

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const fullName = (p: { firstName: string; lastName: string }) => `${p.firstName.trim()} ${p.lastName.trim()}`.trim();

/**
 * One key per real person: the same email on both sides, or failing that the
 * same full name, is one person. Everyone else keeps their own key.
 */
export function personKeys(people: Who[]): Map<string, string> {
  const keyOf = new Map<string, string>();
  const byEmail = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const p of people) {
    const self = `${p.kind}:${p.id}`;
    if (keyOf.has(self)) continue;
    const email = p.email ? norm(p.email) : null;
    const name = norm(fullName(p));
    const key = (email && byEmail.get(email)) || (name && byName.get(name)) || self;
    keyOf.set(self, key);
    if (email && !byEmail.has(email)) byEmail.set(email, key);
    if (name && !byName.has(name)) byName.set(name, key);
  }
  return keyOf;
}

/** Hours between two HH:MM times less a break; a finish at or before the start runs past midnight. */
export function jobHours(start: string, finish: string, breakMinutes = 0): Dec {
  const [sh, sm] = start.split(':').map(Number);
  const [fh, fm] = finish.split(':').map(Number);
  let mins = fh * 60 + fm - (sh * 60 + sm);
  if (mins <= 0) mins += 24 * 60;
  return new Decimal(Math.max(0, mins - breakMinutes)).dividedBy(60).toDecimalPlaces(2);
}

export async function loadHoursLog(from: string, to: string) {
  const today = londonDateKey(new Date());
  const until = to < today ? to : today;
  const range = { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${until}T00:00:00Z`) };
  const empty = from > until;

  const [boardJobs, opsRows, imported] = empty ? [[], [], []] : await Promise.all([
    prisma.schedJob.findMany({
      where: { date: range, status: { not: 'CANCELLED' } },
      orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
      include: {
        client: { select: { name: true } },
        assignments: {
          orderBy: { createdAt: 'asc' },
          include: { staff: { select: { id: true, firstName: true, lastName: true, email: true, hourlyRate: true } } },
        },
      },
    }),
    prisma.booking.findMany({
      where: { opsBookingId: { not: null }, eventDate: range, status: { in: ['CONFIRMED', 'COMPLETED'] } },
      orderBy: [{ eventDate: 'asc' }, { shiftStart: 'asc' }],
      select: {
        id: true, status: true, eventDate: true, shiftStart: true, shiftEnd: true, role: true,
        hoursEstimated: true, staffPayRate: true, staffPaidAt: true, staffPayReference: true, invoicedAt: true,
        checkedInAt: true, checkedOutAt: true, breakMins: true, timesheetAdminApprovedAt: true, timesheetDisputedAt: true,
        timesheetDisputeReason: true, timesheetClientApprovedBy: true,
        requirement: { select: { role: true, minimumHours: true } },
        opsBooking: { select: { id: true, reference: true, venue: true, eventType: true, client: { select: { companyName: true } } } },
        staff: { select: { id: true, firstName: true, lastName: true, email: true } },
      },
    }),
    prisma.opsLegacyImport.findMany({ where: { entity: { in: ['Job', 'Assignment'] } }, select: { entity: true, legacyId: true } }),
  ]);

  const importedJobs = new Set(imported.filter((i) => i.entity === 'Job').map((i) => i.legacyId));
  const importedCrew = new Set(imported.filter((i) => i.entity === 'Assignment').map((i) => i.legacyId));

  const who: Who[] = [];
  for (const row of opsRows) who.push({ kind: 'ops', id: row.staff.id, firstName: row.staff.firstName, lastName: row.staff.lastName, email: row.staff.email });
  for (const job of boardJobs) for (const a of job.assignments) who.push({ kind: 'board', id: a.staff.id, firstName: a.staff.firstName, lastName: a.staff.lastName, email: a.staff.email });
  const keys = personKeys(who);

  const shifts: HoursShift[] = [];
  const totals = new Map<string, { name: string; board: string | null; ops: string | null; shifts: number; hours: Dec; pay: Dec; noRate: number }>();
  const tally = (key: string, name: string, side: 'board' | 'ops', id: string, hours: Dec, pay: Dec, hasRate: boolean) => {
    const t = totals.get(key) ?? { name, board: null, ops: null, shifts: 0, hours: new Decimal(0), pay: new Decimal(0), noRate: 0 };
    if (side === 'ops') { t.ops = id; t.name = name; } else t.board ??= id;
    t.shifts += 1;
    t.hours = t.hours.plus(hours);
    t.pay = t.pay.plus(pay);
    if (!hasRate) t.noRate += 1;
    totals.set(key, t);
  };

  for (const row of opsRows) {
    const key = keys.get(`ops:${row.staff.id}`)!;
    const name = fullName(row.staff);
    const pay = { status: row.status, staffPaidAt: row.staffPaidAt, hoursEstimated: row.hoursEstimated, staffPayRate: row.staffPayRate, minimumHours: row.requirement?.minimumHours ?? null, ...nightPayOf(row) };
    const state = payStateOf(pay);
    const hours = state === 'BOOKED' ? new Decimal(row.hoursEstimated ?? 0) : payHours(pay);
    // A shift still waiting on its timesheet pays what it will once approved.
    const amount = state === 'BOOKED' ? shiftPay({ ...pay, status: 'COMPLETED', staffPaidAt: null }) : shiftPay(pay);
    tally(key, name, 'ops', row.staff.id, hours, amount, row.staffPayRate != null);
    const b = row.opsBooking!;
    shifts.push({
      // An imported shift has no planned times (00:00–00:00): show none rather than midnight.
      id: row.id, source: 'ops', personKey: key, staffId: row.staff.id, name, date: dateKey(row.eventDate),
      start: row.shiftStart === row.shiftEnd ? null : row.shiftStart, finish: row.shiftStart === row.shiftEnd ? null : row.shiftEnd,
      title: b.eventType || row.role || row.requirement?.role || 'Shift', client: b.client?.companyName ?? null, venue: b.venue,
      reference: b.reference, jobId: b.id, hours: hoursOut(hours), rate: row.staffPayRate == null ? null : money2(new Decimal(row.staffPayRate)),
      pay: money2(amount), nightPay: money2(payBreakdown(state === 'BOOKED' ? { ...pay, status: 'COMPLETED', staffPaidAt: null } : pay).night), state: state === 'PAID' ? 'PAID' : state === 'WORKED' ? 'WORKED' : 'AWAITING', draft: false,
      times: confirmedTimes(row), paidOn: row.staffPaidAt ? londonDateKey(row.staffPaidAt) : null, payReference: row.staffPayReference,
      invoiced: row.invoicedAt != null, disputed: row.timesheetDisputedAt != null,
      disputeReason: row.timesheetDisputedAt ? row.timesheetDisputeReason : null,
      clientApprovedBy: row.timesheetClientApprovedBy,
      app: row.checkedInAt || row.checkedOutAt ? { in: row.checkedInAt ? londonClock(row.checkedInAt) : null, out: row.checkedOutAt ? londonClock(row.checkedOutAt) : null } : null,
    });
  }

  const gaps: HoursGap[] = [];
  for (const job of boardJobs) {
    if (importedJobs.has(job.id)) continue; // In Ops now: its crew and gaps are counted there.
    const date = dateKey(job.date);
    let logged = 0;
    for (const a of job.assignments) {
      logged += 1;
      if (importedCrew.has(a.id)) continue;
      const key = keys.get(`board:${a.staff.id}`)!;
      const name = fullName(a.staff);
      const rate = a.rateOverride ?? a.staff.hourlyRate;
      const hours = new Decimal(a.hours);
      const amount = rate == null ? new Decimal(0) : hours.times(rate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      tally(key, name, 'board', a.staff.id, hours, amount, rate != null);
      shifts.push({
        id: a.id, source: 'board', personKey: key, staffId: a.staff.id, name, date, start: job.startTime, finish: job.endTime,
        title: job.title.trim(), client: job.client?.name ?? null, venue: job.venueName, reference: job.reference, jobId: job.id,
        hours: hoursOut(hours), rate: rate == null ? null : money2(new Decimal(rate)), pay: money2(amount), state: 'LOGGED',
        draft: job.status === 'DRAFT', times: null, paidOn: null, payReference: null, invoiced: false, disputed: false,
      });
    }
    // A draft with nobody on it is usually an enquiry that never ran: not a gap.
    const needed = job.staffNeeded ?? 1;
    if (job.status !== 'DRAFT' && needed > 0 && logged < needed) {
      gaps.push({
        jobId: job.id, reference: job.reference, date, start: job.startTime, finish: job.endTime, title: job.title.trim(),
        client: job.client?.name ?? null, venue: job.venueName, needed, logged,
        jobHours: hoursOut(jobHours(job.startTime, job.endTime, job.breakMinutes)),
      });
    }
  }

  shifts.sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? '').localeCompare(b.start ?? '') || a.name.localeCompare(b.name));
  const people: HoursPerson[] = [...totals.entries()]
    .map(([key, t]) => ({ key, name: t.name, boardStaffId: t.board, opsUserId: t.ops, shifts: t.shifts, hours: hoursOut(t.hours), pay: money2(t.pay), noRate: t.noRate }))
    .sort((a, b) => Number(b.hours) - Number(a.hours) || a.name.localeCompare(b.name));
  const sum = (f: (t: { hours: Dec; pay: Dec }) => Dec) => [...totals.values()].reduce((s, t) => s.plus(f(t)), new Decimal(0));

  return {
    from, to, until, today,
    totals: { people: people.length, shifts: shifts.length, hours: hoursOut(sum((t) => t.hours)), pay: money2(sum((t) => t.pay)) },
    people,
    shifts,
    gaps,
  };
}
