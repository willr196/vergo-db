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
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { writeAudit } from './audit';
import { WORKER_WHERE, nextBookingReference } from './service';
import { parseCsv } from './records';
import { dateKey, londonDateKey, londonInstant } from './time';

const Decimal = Prisma.Decimal;

export const IMPORTED_TYPE = 'Imported pay sheet';

export const SHIFT_IMPORT_HEADERS = [
  'client', 'date', 'worker_name', 'worker_email', 'hours', 'pay_rate', 'charge_rate',
  'paid_on', 'pay_reference', 'notes', 'job_label', 'job_notes', 'invoice_ref', 'invoiced_on', 'client_paid_on',
];

export type LineResult = 'import' | 'duplicate' | 'no_worker' | 'no_client' | 'error';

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
    const hours = parseNumber(get('hours'));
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
      hours, payRate, chargeRate, pay,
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
      select: { staffId: true, eventDate: true, clientId: true },
    });
    const seen = new Set(existing.map((e) => `${e.clientId}|${e.staffId}|${dateKey(e.eventDate)}`));
    for (const l of candidates) {
      const key = `${l.clientId}|${l.workerId}|${l.date}`;
      if (seen.has(key)) { l.result = 'duplicate'; l.detail = 'Already has a shift for this client on this date'; }
      seen.add(key);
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
      beforeTracking: going.filter((l) => l.beforeTracking).length,
      jobs: new Set(going.map((l) => `${l.clientId}|${l.date}`)).size,
    },
    headers: SHIFT_IMPORT_HEADERS,
  };
}

/** The first non-empty value for a job, from any of its lines. */
const firstOf = <K extends keyof PlannedLine>(ls: PlannedLine[], key: K) => ls.find((l) => l[key] != null)?.[key] ?? null;

export async function commitShiftImport(lines: PlannedLine[], actor: string) {
  const going = lines.filter((l) => l.result === 'import');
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
            notes: [firstOf(ls, 'jobNotes'), `Imported from a pay sheet (${batch}). Times are not recorded; hours are per person.`].filter(Boolean).join('\n\n'),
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
            eventDate: new Date(`${date}T00:00:00Z`), location: 'Imported', shiftStart: '00:00', shiftEnd: '00:00', breakMins: 0,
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
  return { batch, created: going.length, jobs };
}
