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
 * Money is Prisma.Decimal throughout and is rounded to the penny per shift,
 * half up, before any total is added up.
 */

import { Prisma } from '@prisma/client';
import { PRICING } from '../config/pricing';
import { londonDateKey } from './time';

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

/** Pay for one shift: paid hours x the shift's own pay rate, to the penny. */
export function shiftPay(row: PayRow): Dec {
  if (payStateOf(row) === 'CANCELLED') return new Decimal(0);
  const rate = dec(row.staffPayRate);
  if (rate == null) return new Decimal(0);
  return payHours(row).times(rate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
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
