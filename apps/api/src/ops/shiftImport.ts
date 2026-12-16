/**
 * Past shifts from a spreadsheet, into Shifts & pay (People > Shifts & pay >
 * Import past shifts). For pay that was tracked outside the admin, such as a
 * client's weekly hours sheet: each line is one person's hours on one day (or
 * one week, dated its Monday), at a pay rate, and when it was paid if it was.
 *
 * Lines for the same client and date become one Ops booking, marked as
 * imported (bookingType IMPORTED_TYPE), with one "Staff" requirement. Each line
 * becomes a worked shift on it: the timesheet is approved for the hours given,
 * the pay rate is copied onto the shift as for any other, and, with a paid
 * date, it is marked paid on that day. Minimum hours are 0 on these bookings,
 * so a two-hour line pays two hours.
 *
 * Nothing goes through the assignment checks (right to work, overlaps): these
 * shifts already happened. Nobody is notified.
 *
 * Safe to run again with the same file: a line is skipped when that person
 * already has a shift for that client on that date, and a line whose worker
 * is not on the roster is left out (add them in Ops and import again).
 * Only a malformed line (a bad date or number) stops the import.
 *
 * Start, finish and break (optional) are the times worked: a shift imported
 * with them has its times confirmed, and the hours must agree with them (a
 * blank hours cell takes the hours they make). A line already in, for a shift
 * whose times or paid date are still blank in the admin, fills them in from
 * the sheet ("update"), by the rules of People > Hours (ops/shiftTimes.ts). A
 * sheet only ever fills in: it never un-pays a shift or changes times the
 * office already confirmed.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { writeAudit } from './audit';
import { WORKER_WHERE, nextBookingReference } from './service';
import { parseCsv } from './records';
import { dateKey, londonDateKey, londonInstant } from './time';
import { parseClock, timesHours, timesInstants, confirmedTimes, timesBlocker, applyShiftTimes, applyShiftPaid, shiftTimesSelect, type TimesInput } from './shiftTimes';

const Decimal = Prisma.Decimal;

export const IMPORTED_TYPE = 'Imported pay sheet';

export const SHIFT_IMPORT_HEADERS = [
  'client', 'date', 'worker_name', 'worker_email', 'hours', 'start', 'finish', 'break_mins', 'pay_rate', 'charge_rate',
  'paid_on', 'pay_reference', 'notes', 'job_label', 'job_notes', 'invoice_ref', 'invoiced_on', 'client_paid_on',
];

export type LineResult = 'import' | 'update' | 'duplicate' | 'no_worker' | 'no_client' | 'error';

export interface PlannedLine {
  line: number;
  errors: string[];
  result: LineResult;
  /** Why it is left out, or how the worker was matched. */
  detail: string | null;
  client: string;
  clientId: string | null;
  date: string;
  workerName: string;
  workerId: string | null;
  matchedAs: string | null;
  hours: number | null;
  /** The times worked, HH:MM, and the unpaid break in minutes, when the line has them. */
  start: string | null;
  finish: string | null;
  breakMins: number | null;
  /** For "update": the shift already in, and what the sheet fills in on it. */
  update: { shiftId: string; times: boolean; paid: boolean } | null;
  payRate: number | null;
  chargeRate: number | null;
  pay: string | null;
  paidOn: string | null;
  payReference: string | null;
  notes: string | null;
  jobLabel: string | null;
  jobNotes: string | null;
  invoiceRef: string | null;
  invoicedOn: string | null;
  clientPaidOn: string | null;
  /** Dated before the pay tracking start, so it is stored but not shown in pay. */
  beforeTracking: boolean;
}

function parseDate(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  let out: string | null = null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) out = v;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  if (m) out = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (!out) return null;
  const d = new Date(`${out}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== out ? null : out;
}

const parseNumber = (v: string) => (v.trim() === '' ? null : Number(v.replace(/[£,\s]/g, '')));
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const text = (v: string, max: number) => (v.trim() ? v.trim().slice(0, max) : null);

export async function planShiftImport(csv: string, today = londonDateKey(new Date()), trackingStart: string | null = null) {
  const table = parseCsv(csv).filter((cells) => cells.some((c) => c.trim() !== ''));
  if (table.length < 2) throw Object.assign(new Error('The CSV needs a header row and at least one line.'), { statusCode: 400 });
  const header = table[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const col = (name: string) => header.indexOf(name);
  for (const required of ['client', 'date', 'worker_name', 'hours', 'pay_rate']) {
    if (col(required) < 0) {
      throw Object.assign(new Error(`Missing column "${required}". Expected: ${SHIFT_IMPORT_HEADERS.join(', ')}`), { statusCode: 400 });
    }
  }

  const [clients, workers] = await Promise.all([
    prisma.client.findMany({ select: { id: true, companyName: true, tradingName: true, defaultChargeRate: true } }),
    prisma.user.findMany({ where: WORKER_WHERE, select: { id: true, email: true, firstName: true, lastName: true } }),
  ]);

  // A name shared by two clients or two workers never matches on its own.
  const clientByName = new Map<string, (typeof clients)[number] | null>();
  for (const c of clients) {
    for (const name of new Set([c.companyName, c.tradingName].filter(Boolean).map((n) => norm(n!)))) {
      clientByName.set(name, clientByName.has(name) ? null : c);
    }
  }
  const byEmail = new Map(workers.map((w) => [w.email.toLowerCase(), w]));
  const byFull = new Map<string, (typeof workers)[number] | null>();
  const byFirst = new Map<string, (typeof workers)[number] | null>();
  for (const w of workers) {
    const full = norm(`${w.firstName} ${w.lastName}`);
    byFull.set(full, byFull.has(full) ? null : w);
    const first = norm(w.firstName);
    byFirst.set(first, byFirst.has(first) ? null : w);
  }

  /** One worker or none: a match that two workers share is no match. */
  const only = <T,>(xs: T[]) => (xs.length === 1 ? xs[0] : null);
  const words = (n: string) => norm(n).replace(/[.,]/g, '').split(' ').filter(Boolean);

  function findWorker(name: string, email: string) {
    if (email) {
      const w = byEmail.get(email.toLowerCase());
      if (w) return { w, how: 'email' };
    }
    const full = byFull.get(norm(name));
    if (full) return { w: full, how: 'name' };
    const [first, ...rest] = words(name);
    const last = rest[rest.length - 1];
    // "Luca J Balivo" for Luca Balivo: first name and surname, middle names ignored.
    if (last && last.length > 1) {
      const w = only(workers.filter((x) => words(x.firstName)[0] === first && words(x.lastName).slice(-1)[0] === last));
      if (w) return { w, how: 'first name and surname' };
      // "Christon Lufuankenda" for Chris Lufuankenda: the surname, and one first name the start of the other.
      const v = only(workers.filter((x) => {
        const f = words(x.firstName)[0] ?? '';
        return words(x.lastName).slice(-1)[0] === last && (f.startsWith(first) || first.startsWith(f));
      }));
      if (v) return { w: v, how: 'surname' };
    }
    // "Khalid" or "Khalid H": the only worker with that first name (and that surname initial, if one is given).
    const w = byFirst.get(first);
    if (w && (!last || (last.length === 1 && norm(w.lastName).startsWith(last)))) return { w, how: 'first name only' };
    return null;
  }

  /** The client by its exact name, else the one client whose name contains it ("Popcorn" for "Popcorn Events Ltd"). */
  function findClient(name: string) {
    const n = norm(name);
    if (clientByName.has(n)) return clientByName.get(n) ?? null;
    return only(clients.filter((c) => [c.companyName, c.tradingName].some((x) => x && norm(x).includes(n))));
  }

  const lines: PlannedLine[] = table.slice(1).map((cells, i) => {
    const get = (name: string) => (col(name) >= 0 ? (cells[col(name)] ?? '').trim() : '');
    const errors: string[] = [];
    const clientName = get('client');
    const date = parseDate(get('date'));
    if (!date) errors.push('date must be YYYY-MM-DD or DD/MM/YYYY');
    else if (date > today) errors.push('date is in the future');
    let hours = parseNumber(get('hours'));
    const start = get('start') ? parseClock(get('start')) : null;
    const finish = get('finish') ? parseClock(get('finish')) : null;
    if (get('start') && !start) errors.push('start must be a time, like 09:00');
    if (get('finish') && !finish) errors.push('finish must be a time, like 17:30');
    if (!!get('start') !== !!get('finish')) errors.push('start and finish go together');
    const breakRaw = get('break_mins');
    const breakMins = breakRaw ? parseNumber(breakRaw) : null;
    if (breakRaw && (breakMins == null || !Number.isInteger(breakMins) || breakMins < 0 || breakMins > 240)) errors.push('break_mins must be whole minutes, 0 to 240');
    const timed = start && finish && !errors.length;
    if (timed) {
      const made = Number(timesHours(start, finish, breakMins ?? 0));
      if (hours == null) hours = made;
      else if (Number.isFinite(hours) && Math.abs(hours - made) >= 0.01) {
        errors.push(`hours say ${hours} but ${start}–${finish}${breakMins ? ` less ${breakMins} min` : ''} makes ${made}`);
      }
    }
    if (hours == null || !Number.isFinite(hours) || hours <= 0 || hours > 999) errors.push('hours must be a number above 0');
    const payRate = parseNumber(get('pay_rate'));
    if (payRate == null || !Number.isFinite(payRate) || payRate <= 0 || payRate > 1000) errors.push('pay_rate must be a number above 0');
    let chargeRate = parseNumber(get('charge_rate'));
    if (chargeRate != null && (!Number.isFinite(chargeRate) || chargeRate < 0 || chargeRate > 1000)) errors.push('charge_rate must be a number');
    const dates: Record<string, string | null> = {};
    for (const key of ['paid_on', 'invoiced_on', 'client_paid_on']) {
      const raw = get(key);
      dates[key] = raw ? parseDate(raw) : null;
      if (raw && !dates[key]) errors.push(`${key} must be YYYY-MM-DD or DD/MM/YYYY`);
      else if (dates[key] && dates[key]! > today) errors.push(`${key} is in the future`);
    }
    if (dates.client_paid_on && !dates.invoiced_on) errors.push('client_paid_on needs invoiced_on');
    const workerName = get('worker_name');
    if (!workerName) errors.push('worker_name is required');
    if (!clientName) errors.push('client is required');

    const client = clientName ? findClient(clientName) : null;
    const found = workerName ? findWorker(workerName, get('worker_email')) : null;
    if (client && chargeRate == null && client.defaultChargeRate != null) chargeRate = Number(client.defaultChargeRate);
    const pay = hours != null && payRate != null && !errors.length
      ? new Decimal(hours).times(payRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2) : null;

    let result: LineResult = 'import';
    let detail: string | null = found ? (found.how === 'name' ? null : `Matched by ${found.how}`) : null;
    if (errors.length) { result = 'error'; detail = errors.join('; '); }
    else if (!client) { result = 'no_client'; detail = `No single client called "${clientName}" in Ops`; }
    else if (!found) { result = 'no_worker'; detail = `No one called "${workerName}" on the roster. Add them in Ops, then import again.`; }

    return {
      line: i + 2, errors, result, detail,
      client: clientName, clientId: client?.id ?? null, date: date ?? get('date'),
      workerName, workerId: found?.w.id ?? null, matchedAs: found ? `${found.w.firstName} ${found.w.lastName}`.trim() : null,
      hours, start: timed ? start : null, finish: timed ? finish : null, breakMins: timed ? breakMins ?? 0 : null, update: null,
      payRate, chargeRate, pay,
      paidOn: dates.paid_on, payReference: text(get('pay_reference'), 120), notes: text(get('notes'), 2000),
      jobLabel: text(get('job_label'), 120), jobNotes: text(get('job_notes'), 4000), invoiceRef: text(get('invoice_ref'), 80),
      invoicedOn: dates.invoiced_on, clientPaidOn: dates.client_paid_on,
      beforeTracking: Boolean(trackingStart && date && date < trackingStart),
    };
  });

  // Already in: that person has a shift for that client that day (any import or a normal booking).
  const candidates = lines.filter((l) => l.result === 'import');
  if (candidates.length) {
    const existing = await prisma.booking.findMany({
      where: {
        opsBookingId: { not: null },
        status: { notIn: ['CANCELLED', 'REJECTED'] },
        staffId: { in: [...new Set(candidates.map((l) => l.workerId!))] },
        eventDate: { in: [...new Set(candidates.map((l) => new Date(`${l.date}T00:00:00Z`).getTime()))].map((t) => new Date(t)) },
      },
      select: { ...shiftTimesSelect, clientId: true },
    });
    const byKey = new Map<string, typeof existing>();
    for (const e of existing) {
      const key = `${e.clientId}|${e.staffId}|${dateKey(e.eventDate)}`;
      byKey.set(key, [...(byKey.get(key) ?? []), e]);
    }
    const inFile = new Set<string>();
    for (const l of candidates) {
      const key = `${l.clientId}|${l.workerId}|${l.date}`;
      if (inFile.has(key)) { l.result = 'duplicate'; l.detail = 'Twice in this sheet: the first line is used'; continue; }
      inFile.add(key);
      const shifts = byKey.get(key);
      if (!shifts) continue;
      l.result = 'duplicate';
      if (shifts.length > 1) { l.detail = 'Already in, more than once that day: change it on the Hours page'; continue; }
      const found = fillIn(shifts[0], l, today);
      l.detail = found.detail;
      if (found.times || found.paid) {
        l.result = 'update';
        l.update = { shiftId: shifts[0].id, times: found.times, paid: found.paid };
      }
    }
  }

  const going = lines.filter((l) => l.result === 'import');
  const sum = (xs: PlannedLine[]) => xs.reduce((t, l) => t.plus(l.pay ?? 0), new Decimal(0));
  return {
    lines,
    summary: {
      toImport: going.length,
      paid: going.filter((l) => l.paidOn).length,
      unpaid: going.filter((l) => !l.paidOn).length,
      pay: sum(going).toFixed(2),
      owed: sum(going.filter((l) => !l.paidOn)).toFixed(2),
      errors: lines.filter((l) => l.result === 'error').length,
      leftOut: lines.filter((l) => l.result === 'no_worker' || l.result === 'no_client').length,
      duplicates: lines.filter((l) => l.result === 'duplicate').length,
      updates: lines.filter((l) => l.result === 'update').length,
      beforeTracking: going.filter((l) => l.beforeTracking).length,
      jobs: new Set(going.map((l) => `${l.clientId}|${l.date}`)).size,
    },
    headers: SHIFT_IMPORT_HEADERS,
  };
}

/**
 * What a sheet line fills in on the shift already in: its times, if the admin
 * has none confirmed, and its paid date, if the admin has none. The detail
 * says what will change, or why the sheet and the admin differ.
 */
function fillIn(shift: ShiftTimesRowWithClient, l: PlannedLine, today: string): { times: boolean; paid: boolean; detail: string } {
  const notes: string[] = [];
  const had = confirmedTimes(shift);
  let times = false;
  if (l.start && l.finish) {
    const t: TimesInput = { start: l.start, finish: l.finish, breakMins: l.breakMins ?? 0 };
    if (had) {
      if (had.start !== t.start || had.finish !== t.finish || had.breakMins !== t.breakMins) {
        notes.push(`Times already confirmed in the admin as ${had.start}–${had.finish}; the sheet's ${t.start}–${t.finish} is not used`);
      }
    } else {
      const blocker = timesBlocker(shift, t, today);
      if (blocker) notes.push(`Times not filled in: ${blocker}`);
      else {
        times = true;
        const before = Number(shift.hoursEstimated ?? 0);
        const locked = shift.status === 'COMPLETED' && (shift.staffPaidAt || shift.invoicedAt);
        notes.push(`Times ${t.start}–${t.finish}${t.breakMins ? ` less ${t.breakMins} min` : ''} confirmed`
          + (!locked && l.hours != null && Math.abs(before - l.hours) >= 0.01 ? `, hours ${before} → ${l.hours}` : ''));
      }
    }
  }
  let paid = false;
  if (l.paidOn) {
    if (shift.staffPaidAt) {
      const on = londonDateKey(shift.staffPaidAt);
      if (on !== l.paidOn) notes.push(`Paid in the admin on ${on}; the sheet says ${l.paidOn}`);
    } else if (shift.status === 'COMPLETED' || (shift.status === 'CONFIRMED' && times)) {
      paid = true;
      notes.push(`Marked paid on ${l.paidOn}`);
    } else notes.push('Not marked paid: its timesheet is not approved yet (add start and finish, or approve it in Ops)');
  }
  if (!notes.length) notes.push('Already in, nothing new');
  return { times, paid, detail: notes.join('. ') };
}

type ShiftTimesRowWithClient = Awaited<ReturnType<typeof loadShiftForUpdate>>;
const loadShiftForUpdate = (db: Prisma.TransactionClient | typeof prisma, id: string) =>
  db.booking.findUniqueOrThrow({ where: { id }, select: { ...shiftTimesSelect, clientId: true } });

/** The first non-empty value for a job, from any of its lines. */
const firstOf = <K extends keyof PlannedLine>(ls: PlannedLine[], key: K) => ls.find((l) => l[key] != null)?.[key] ?? null;

export async function commitShiftImport(lines: PlannedLine[], actor: string) {
  const going = lines.filter((l) => l.result === 'import');
  const updated = await applyUpdates(lines.filter((l) => l.result === 'update' && l.update), actor);
  const groups = new Map<string, PlannedLine[]>();
  for (const l of going) {
    const key = `${l.clientId}|${l.date}`;
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  const batch = `shifts-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}`;
  const now = new Date();
  const [clients, workers] = await Promise.all([
    prisma.client.findMany({ where: { id: { in: [...new Set(going.map((l) => l.clientId!))] } }, select: { id: true, subscriptionTier: true } }),
    prisma.user.findMany({ where: { id: { in: [...new Set(going.map((l) => l.workerId!))] } }, select: { id: true, staffTier: true } }),
  ]);
  const tierOf = new Map(clients.map((c) => [c.id, c.subscriptionTier]));
  const staffTierOf = new Map(workers.map((w) => [w.id, w.staffTier]));

  const jobs: Array<{ id: string; reference: string; date: string; shifts: number }> = [];
  for (const ls of groups.values()) {
    const { clientId, date } = ls[0];
    const invoiceRef = firstOf(ls, 'invoiceRef');
    const invoicedOn = firstOf(ls, 'invoicedOn');
    const clientPaidOn = firstOf(ls, 'clientPaidOn');
    const invoicedAt = invoicedOn ? londonInstant(invoicedOn, '12:00') : null;
    const clientPaidAt = clientPaidOn ? londonInstant(clientPaidOn, '12:00') : null;
    const chargeRate = firstOf(ls, 'chargeRate') ?? 0;

    const job = await prisma.$transaction(async (tx) => {
      // A second import for the same client and day adds to the booking the first one made.
      let booking = await tx.opsBooking.findFirst({
        where: { clientId: clientId!, eventDate: new Date(`${date}T00:00:00Z`), bookingType: IMPORTED_TYPE },
        select: { id: true, reference: true, invoicedAt: true, requirements: { select: { id: true, quantity: true }, take: 1 } },
      });
      let requirementId: string;
      if (booking && booking.requirements[0]) {
        requirementId = booking.requirements[0].id;
        await tx.opsRequirement.update({ where: { id: requirementId }, data: { quantity: { increment: ls.length } } });
      } else {
        let reference = await nextBookingReference(Number(date.slice(0, 4)));
        // Inside a transaction a clash cannot be retried, so step past any reference taken meanwhile.
        while (await tx.opsBooking.findUnique({ where: { reference }, select: { id: true } })) {
          const n = Number(reference.slice(-4)) + 1;
          reference = `${reference.slice(0, -4)}${String(n).padStart(4, '0')}`;
        }
        const created = await tx.opsBooking.create({
          data: {
            reference, clientId: clientId!, eventDate: new Date(`${date}T00:00:00Z`),
            bookingType: IMPORTED_TYPE, eventType: firstOf(ls, 'jobLabel') ?? 'Hours from a pay sheet',
            startTime: '00:00', expectedFinish: '00:00',
            status: clientPaidAt ? 'PAID' : invoicedAt ? 'INVOICED' : 'COMPLETED',
            invoiceRef, invoicedAt, paidAt: clientPaidAt,
            notes: [firstOf(ls, 'jobNotes'), `Imported from a pay sheet (${batch}). Hours are per person; times only where the sheet had them.`].filter(Boolean).join('\n\n'),
          },
          select: { id: true, reference: true, invoicedAt: true },
        });
        const requirement = await tx.opsRequirement.create({
          data: {
            opsBookingId: created.id, role: 'Staff', quantity: ls.length,
            clientChargeRate: new Decimal(chargeRate), workerPayRate: new Decimal(ls[0].payRate!),
            minimumHours: new Decimal(0), breakMins: 0,
          },
          select: { id: true },
        });
        booking = { ...created, requirements: [{ id: requirement.id, quantity: ls.length }] };
        requirementId = requirement.id;
      }

      for (const l of ls) {
        const hours = new Decimal(l.hours!);
        const charge = new Decimal(l.chargeRate ?? chargeRate);
        await tx.booking.create({
          data: {
            clientId: clientId!, staffId: l.workerId!, opsBookingId: booking.id, requirementId,
            role: 'Staff', eventName: [booking.reference, firstOf(ls, 'jobLabel')].filter(Boolean).join(' '),
            eventDate: new Date(`${date}T00:00:00Z`), location: 'Imported',
            // With times from the sheet they are the shift's times, confirmed; without, 00:00–00:00 means none recorded.
            shiftStart: l.start ?? '00:00', shiftEnd: l.finish ?? '00:00', breakMins: l.breakMins ?? 0,
            ...(l.start && l.finish ? {
              checkedInAt: timesInstants(date, l.start, l.finish).inAt, checkedOutAt: timesInstants(date, l.start, l.finish).outAt,
              hoursWorked: timesHours(l.start, l.finish, 0),
            } : {}),
            hoursEstimated: hours,
            clientTierAtBooking: tierOf.get(clientId!) ?? 'STANDARD',
            staffTierAtBooking: staffTierOf.get(l.workerId!) ?? 'STANDARD',
            hourlyRateCharged: charge,
            staffPayRate: new Decimal(l.payRate!),
            totalEstimated: charge.times(hours).toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
            holidayPayMethod: 'ROLLED_UP',
            status: 'COMPLETED', confirmedAt: now, confirmedBy: actor, completedAt: now,
            timesheetAdminApprovedAt: now, timesheetAdminApprovedBy: actor,
            staffPaidAt: l.paidOn ? londonInstant(l.paidOn, '12:00') : null,
            staffPayReference: l.paidOn ? l.payReference : null,
            invoicedAt: booking.invoicedAt ?? invoicedAt, invoiceRef, clientPaidAt,
            adminNotes: l.notes,
          },
        });
      }
      await writeAudit(actor, {
        action: 'SHIFTS_IMPORTED', entityType: 'OpsBooking', entityId: booking.id,
        newValue: {
          batch, reference: booking.reference, date,
          shifts: ls.map((l) => ({ worker: l.matchedAs, hours: l.hours, payRate: l.payRate, paidOn: l.paidOn })),
        },
      }, tx);
      return { id: booking.id, reference: booking.reference, date, shifts: ls.length };
    }, { timeout: 30000 });
    jobs.push(job);
  }
  return { batch, created: going.length, jobs, updated: updated.done, updateSkipped: updated.skipped };
}

/**
 * Fills in what the preview said, one shift at a time. Each is checked again
 * first, as it stands now: a shift changed since the preview (confirmed or
 * paid by hand meanwhile) is skipped with the reason, not overwritten.
 */
async function applyUpdates(lines: PlannedLine[], actor: string) {
  let done = 0;
  const skipped: Array<{ line: number; reason: string }> = [];
  const today = londonDateKey(new Date());
  for (const l of lines) {
    try {
      await prisma.$transaction(async (tx) => {
        let shift = await loadShiftForUpdate(tx, l.update!.shiftId);
        const now = fillIn(shift, l, today);
        if (now.times !== l.update!.times || now.paid !== l.update!.paid) {
          throw Object.assign(new Error('Changed in the admin since the preview: preview again'), { statusCode: 409 });
        }
        if (now.times) {
          await applyShiftTimes(tx, shift, { start: l.start!, finish: l.finish!, breakMins: l.breakMins ?? 0 }, actor, 'From a pay sheet');
          shift = await loadShiftForUpdate(tx, shift.id);
        }
        if (now.paid) await applyShiftPaid(tx, shift, l.paidOn!, l.payReference, actor, 'From a pay sheet');
      });
      done += 1;
    } catch (error: any) {
      if (!error?.statusCode) throw error;
      skipped.push({ line: l.line, reason: error.message });
    }
  }
  return { done, skipped };
}
