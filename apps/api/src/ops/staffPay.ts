/**
 * Staff pay: what each Ops shift pays, and what a worker is owed and has been
 * paid. A shift is a Booking row on an Ops booking (see routes/ops/bookings.ts);
 * nothing here is stored, it is worked out from the row every time.
 *
 * The pay rate is the one copied onto the shift when it was booked
 * (Booking.staffPayRate), never the worker's current usual rate, so changing
 * someone's rate never changes what an old shift pays. The rate is all in
 * (rolled-up holiday pay included). The minimum hours apply to the worker's
 * pay as they do to the client's charge (see lib/money.ts and ops/profit.ts),
 * so a three-hour shift on a four-hour minimum pays four hours.
 *
 * Night pay (config/pricing.ts STAFF_NIGHT_PAY): hours after midnight pay
 * 25% more on the shift's own rate, on shifts from 22 December 2026. A 20:00
 * to 01:00 shift at 16.00 pays four hours at 16.00 and one at 20.00: 84.00.
 * On New Year's Eve the hours from 22:00 pay 50% more instead.
 *
 * Money is Prisma.Decimal throughout and is rounded to the penny per shift,
 * half up, before any total is added up.
 */

import { Prisma } from '@prisma/client';
import { PRICING, STAFF_NIGHT_PAY } from '../config/pricing';
import { londonDateKey, londonClock, afterMidnightHours, clockMinutes, dateKey } from './time';

const Decimal = Prisma.Decimal;
type Dec = Prisma.Decimal;
type Num = Prisma.Decimal | number | string | null | undefined;

/** How a shift stands for pay. BOOKED is still to happen (or awaiting its timesheet). */
export type PayState = 'BOOKED' | 'WORKED' | 'PAID' | 'CANCELLED';

export interface PayRow {
  status: string;
  staffPaidAt: Date | null;
  /** The scheduled hours, replaced by the approved net hours once the timesheet is approved. */
  hoursEstimated: Num;
  staffPayRate: Num;
  /** The requirement's minimum hours; empty uses the site-wide minimum. */
  minimumHours?: Num;
  /** Paid towards a worked, unpaid shift by part payments (ops/payments.ts), in pounds. */
  partPaid?: Num;
  /** Hours that earn night pay, and the percentage (nightPayOf). Empty is none. */
  nightHours?: number;
  nightPct?: number;
}

/** The fields a shift's night hours come from; select these wherever pay is worked out. */
export const PAY_TIMES_SELECT = { eventDate: true, shiftStart: true, shiftEnd: true, checkedInAt: true, checkedOutAt: true } as const;

export interface ShiftTimes {
  eventDate: Date | string;
  shiftStart: string | null;
  shiftEnd: string | null;
  checkedInAt?: Date | null;
  checkedOutAt?: Date | null;
}

/**
 * The hours of a shift that earn night pay, and at what percentage, by the
 * confirmed times (check in and out) once there are both, the booked times
 * before that. Normally the hours after midnight on a shift that runs past it,
 * at 25%. On 31 December the hours from 22:00 to the end, at the New Year's
 * Eve percentage instead. None on a shift dated before night pay began.
 */
export function nightPayOf(row: ShiftTimes): { nightHours: number; nightPct: number } {
  const none = { nightHours: 0, nightPct: STAFF_NIGHT_PAY.upliftPct };
  const date = typeof row.eventDate === 'string' ? row.eventDate.slice(0, 10) : dateKey(row.eventDate);
  if (date < STAFF_NIGHT_PAY.from) return none;
  const both = row.checkedInAt && row.checkedOutAt;
  const start = both ? londonClock(row.checkedInAt!) : row.shiftStart;
  const end = both ? londonClock(row.checkedOutAt!) : row.shiftEnd;
  if (!start || !end) return none;
  try {
    if (date.endsWith('-12-31') && start !== end) {
      const s = clockMinutes(start);
      let e = clockMinutes(end);
      if (e <= s) e += 24 * 60;
      const hours = Math.max(0, e - Math.max(s, PRICING.newYearsEveFromHour * 60)) / 60;
      if (hours > 0) return { nightHours: hours, nightPct: STAFF_NIGHT_PAY.newYearsEveUpliftPct };
    }
    return { nightHours: afterMidnightHours(start, end), nightPct: STAFF_NIGHT_PAY.upliftPct };
  } catch { return none; }
}

/** The hours that earn night pay (nightPayOf). */
export function nightHoursOf(row: ShiftTimes): number {
  return nightPayOf(row).nightHours;
}

/** The pay of a shift in parts: the hours at the rate, and the night uplift on the hours after midnight. */
export function payBreakdown(row: PayRow) {
  const zero = new Decimal(0);
  const rate = dec(row.staffPayRate);
  if (payStateOf(row) === 'CANCELLED' || rate == null) return { hours: payHours(row), nightHours: 0, base: zero, night: zero, total: zero };
  const hours = payHours(row);
  const nightHours = Math.min(row.nightHours ?? 0, Number(hours));
  const base = hours.times(rate);
  const night = new Decimal(nightHours).times(rate).times(row.nightPct ?? STAFF_NIGHT_PAY.upliftPct).dividedBy(100);
  const total = base.plus(night).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const nightRounded = night.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  return { hours, nightHours, base: total.minus(nightRounded), night: nightRounded, total };
}

export function payStateOf(row: { status: string; staffPaidAt: Date | null }): PayState {
  if (row.status === 'COMPLETED') return row.staffPaidAt ? 'PAID' : 'WORKED';
  if (row.status === 'PENDING' || row.status === 'CONFIRMED') return 'BOOKED';
  // CANCELLED, REJECTED and NO_SHOW are paid nothing.
  return 'CANCELLED';
}

const dec = (v: Num) => (v == null || v === '' ? null : new Decimal(v));

/** The hours the worker is paid for: the shift's hours, floored at the minimum. */
export function payHours(row: Pick<PayRow, 'hoursEstimated' | 'minimumHours'>): Dec {
  const hours = dec(row.hoursEstimated) ?? new Decimal(0);
  const minimum = dec(row.minimumHours) ?? new Decimal(PRICING.minimumChargeHours);
  return Decimal.max(hours, minimum);
}

/** Pay for one shift: paid hours x the shift's own pay rate, plus night pay, to the penny. */
export function shiftPay(row: PayRow): Dec {
  return payBreakdown(row).total;
}

export interface PayTotals {
  /** Worked and not yet paid. */
  owedNow: Dec;
  /** Paid in the current London calendar month, by the date it was paid. */
  paidThisMonth: Dec;
  /** Everything ever paid. */
  paidToDate: Dec;
}

export function payTotals(rows: PayRow[], now = new Date()): PayTotals {
  const month = londonDateKey(now).slice(0, 7);
  const totals = { owedNow: new Decimal(0), paidThisMonth: new Decimal(0), paidToDate: new Decimal(0) };
  for (const row of rows) {
    const state = payStateOf(row);
    if (state === 'WORKED') {
      const part = Decimal.min(dec(row.partPaid ?? null) ?? new Decimal(0), shiftPay(row));
      totals.owedNow = totals.owedNow.plus(shiftPay(row).minus(part));
      totals.paidToDate = totals.paidToDate.plus(part);
    }
    if (state === 'PAID') {
      const pay = shiftPay(row);
      totals.paidToDate = totals.paidToDate.plus(pay);
      if (londonDateKey(row.staffPaidAt!).slice(0, 7) === month) totals.paidThisMonth = totals.paidThisMonth.plus(pay);
    }
  }
  return totals;
}

/** "152.50": money as it goes out in JSON, never a float. */
export const money2 = (v: Dec) => v.toFixed(2);

/** Hours as a plain number for display ("7.5"); they are never multiplied client-side. */
export const hoursOut = (v: Dec) => Number(v.toFixed(2));

export function totalsOut(t: PayTotals) {
  return { owedNow: money2(t.owedNow), paidThisMonth: money2(t.paidThisMonth), paidToDate: money2(t.paidToDate) };
}
