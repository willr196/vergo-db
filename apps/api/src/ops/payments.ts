/**
 * Payments in and out (Run O, owner 22 December 2026). Two independent
 * records, each with its own permission, identifiers and balance:
 *
 * - ClientPayment: money VERGO actually received for an Ops booking, a
 *   deposit, a part payment or the balance. An invoice sent or a quote
 *   accepted is not a receipt. Measured against the invoice total once
 *   invoiced, before that against the booking's charges. "Paid in full"
 *   (OpsBooking.paidAt, status PAID) only once the invoice is settled.
 * - StaffPayment: money VERGO actually paid a worker, recorded after it went
 *   out (nothing here sends money), allocated oldest first to that worker's
 *   worked, unpaid shifts. A shift is paid (staffPaidAt) once its pay is
 *   covered; a part payment leaves the rest owed.
 *
 * Neither touches the other: a client paying, or being refunded, never changes
 * a worker's pay status, and paying a worker never changes an invoice.
 *
 * Every entry keeps amount, date, method, optional reference, who recorded it
 * and when. A mistake is put right by a REVERSAL entry with a reason, never by
 * editing. requestKey makes a double click or a resend one entry; the amount
 * the person saw is checked against what is owed now, so a stale screen can't
 * record against a changed balance.
 *
 * Bookings and shifts marked paid before these records existed keep that mark
 * and show no amount: nothing is inferred from them.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { depositFor, PRICING } from '../config/pricing';
import { writeAudit } from './audit';
import { dateKey, londonDateKey, londonInstant } from './time';
import { shiftPay, nightPayOf, PAY_TIMES_SELECT, type PayRow } from './staffPay';

type Db = Prisma.TransactionClient | typeof prisma;

const failWith = (statusCode: number, message: string, extra?: Record<string, unknown>): never => {
  throw Object.assign(new Error(message), { statusCode, extra });
};

export const PAYMENT_METHODS = ['Bank transfer', 'Card', 'Cash', 'Cheque', 'Payroll provider', 'Other'] as const;
export const CLIENT_PURPOSES = ['DEPOSIT', 'PART', 'BALANCE'] as const;
export type ClientPurpose = (typeof CLIENT_PURPOSES)[number];

const pence = (v: Prisma.Decimal | number) => Math.round(Number(v) * 100);

// ── Who may record ──────────────────────────────────────────────────────────

export type MoneyPermission = 'canRecordClientPayments' | 'canRecordStaffPay';

/**
 * The signed-in admin must have the permission on their account. No account
 * found (a session from before accounts, a deleted admin) is a refusal.
 */
export async function assertMoneyPermission(session: { userId?: string; username?: string } | undefined, permission: MoneyPermission) {
  const where = session?.userId ? { id: session.userId } : session?.username ? { username: session.username } : null;
  const admin = where ? await prisma.adminUser.findUnique({ where, select: { canRecordClientPayments: true, canRecordStaffPay: true } }) : null;
  if (!admin || !admin[permission]) {
    failWith(403, permission === 'canRecordStaffPay'
      ? 'Your admin account is not allowed to record staff pay. Ask whoever manages admin accounts (Settings).'
      : 'Your admin account is not allowed to record client payments. Ask whoever manages admin accounts (Settings).');
  }
}

// ── Shared ledger arithmetic ────────────────────────────────────────────────

interface Entry { id: string; kind: 'PAYMENT' | 'REVERSAL'; amountPence: number; reversesId: string | null }

/** Received (or paid) so far: payments less reversals, and which payments are reversed. */
export function ledgerTotals(entries: Entry[]) {
  let net = 0;
  const reversed = new Set<string>();
  for (const e of entries) {
    if (e.kind === 'PAYMENT') net += e.amountPence;
    else { net -= e.amountPence; if (e.reversesId) reversed.add(e.reversesId); }
  }
  return { netPence: net, reversed };
}

/**
 * Splits a payment across shifts oldest first, never more than each shift
 * still owes. The caller has checked the amount is no more than the total.
 */
export function allocateOldestFirst(amountPence: number, shifts: Array<{ id: string; owedPence: number }>) {
  let left = amountPence;
  const out: Array<{ shiftId: string; amountPence: number; covers: boolean }> = [];
  for (const s of shifts) {
    if (left <= 0) break;
    if (s.owedPence <= 0) continue;
    const take = Math.min(left, s.owedPence);
    out.push({ shiftId: s.id, amountPence: take, covers: take === s.owedPence });
    left -= take;
  }
  return out;
}

const PURPOSE_WORDS: Record<string, string> = { DEPOSIT: 'Deposit', PART: 'Part payment', BALANCE: 'Balance' };

function checkDate(ymdValue: string, label: string) {
  if (ymdValue > londonDateKey(new Date())) failWith(400, `${label}: a payment date cannot be in the future`);
  return new Date(`${ymdValue}T00:00:00.000Z`);
}

// ── Client payments ─────────────────────────────────────────────────────────

export interface ClientMoneyInput {
  status: string;
  invoicedAt: Date | null;
  invoiceTotalPence: number | null;
  paidAt: Date | null;
  /** The booking's charges now (profit.revenuePence). */
  chargesPence: number;
  payments: Array<Entry & { purpose: string | null; receivedOn: Date; method: string; reference: string | null; recordedBy: string; createdAt: Date; reason: string | null }>;
}

/**
 * Total, received, outstanding and the history, as the booking screen shows
 * them. A deposit is a suggestion until money arrives: it never reduces what
 * is owed by itself.
 */
export function clientMoney(b: ClientMoneyInput) {
  const invoiced = b.invoicedAt != null;
  const totalPence = invoiced ? b.invoiceTotalPence ?? b.chargesPence : b.chargesPence;
  const { netPence: receivedPence, reversed } = ledgerTotals(b.payments);
  const legacyPaid = b.paidAt != null && b.payments.length === 0;
  const outstandingPence = legacyPaid ? 0 : Math.max(0, totalPence - receivedPence);
  const overpaidPence = legacyPaid ? 0 : Math.max(0, receivedPence - totalPence);
  const paidInFull = legacyPaid || (invoiced && totalPence > 0 && receivedPence >= totalPence);
  const deposit = totalPence > 0 ? Math.round(depositFor(totalPence / 100).deposit * 100) : null;
  return {
    basis: invoiced ? 'invoice' as const : 'charges' as const,
    totalPence,
    receivedPence,
    outstandingPence,
    overpaidPence,
    paidInFull,
    /** Marked paid before amounts were recorded: no amount is known. */
    legacyPaid,
    depositPct: PRICING.depositPct,
    suggestedDepositPence: receivedPence === 0 && !legacyPaid ? deposit : null,
    canRecord: b.status !== 'DRAFT' && !legacyPaid,
    history: b.payments.map((p) => ({
      id: p.id,
      kind: p.kind,
      purpose: p.purpose,
      label: p.kind === 'REVERSAL' ? 'Reversal' : PURPOSE_WORDS[p.purpose ?? ''] ?? 'Payment',
      amountPence: p.amountPence,
      receivedOn: dateKey(p.receivedOn),
      method: p.method,
      reference: p.reference,
      recordedBy: p.recordedBy,
      recordedAt: p.createdAt,
      reason: p.reason,
      reversesId: p.reversesId,
      reversed: reversed.has(p.id),
    })),
  };
}

export const clientPaymentOrder = [{ createdAt: 'asc' as const }, { id: 'asc' as const }];

async function lockBooking(tx: Prisma.TransactionClient, id: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "OpsBooking" WHERE "id" = ${id} FOR UPDATE`;
  if (!rows.length) failWith(404, 'Booking not found');
}

type ChargesOf = (tx: Prisma.TransactionClient, bookingId: string) => Promise<number>;

async function clientState(tx: Prisma.TransactionClient, bookingId: string, chargesOf: ChargesOf) {
  const b = await tx.opsBooking.findUniqueOrThrow({
    where: { id: bookingId },
    select: { id: true, status: true, invoicedAt: true, invoiceTotalPence: true, paidAt: true, clientPayments: { orderBy: clientPaymentOrder } },
  });
  return { b, money: clientMoney({ ...b, chargesPence: await chargesOf(tx, bookingId), payments: b.clientPayments }) };
}

/**
 * Brings "Paid in full" into line with the recorded payments: on once an
 * invoiced booking is covered, off again if a reversal leaves it short. Only
 * the booking and its shifts' clientPaidAt change; no worker's pay status.
 */
export async function settleClient(tx: Prisma.TransactionClient, bookingId: string, chargesOf: ChargesOf, actor: string) {
  const { b, money } = await clientState(tx, bookingId, chargesOf);
  if (money.legacyPaid) return money;
  if (money.paidInFull && !b.paidAt) {
    const now = new Date();
    await tx.opsBooking.update({ where: { id: b.id }, data: { paidAt: now, status: 'PAID' } });
    await tx.booking.updateMany({ where: { opsBookingId: b.id, invoicedAt: { not: null }, clientPaidAt: null }, data: { clientPaidAt: now } });
    await writeAudit(actor, { action: 'BOOKING_STATUS_CHANGED', entityType: 'OpsBooking', entityId: b.id, oldValue: { status: b.status }, newValue: { status: 'PAID', receivedPence: money.receivedPence } }, tx);
  } else if (!money.paidInFull && b.paidAt) {
    const status = b.status === 'PAID' ? 'INVOICED' : b.status;
    await tx.opsBooking.update({ where: { id: b.id }, data: { paidAt: null, status } });
    await tx.booking.updateMany({ where: { opsBookingId: b.id, clientPaidAt: { not: null } }, data: { clientPaidAt: null } });
    await writeAudit(actor, { action: 'BOOKING_STATUS_CHANGED', entityType: 'OpsBooking', entityId: b.id, oldValue: { status: b.status }, newValue: { status, receivedPence: money.receivedPence, outstandingPence: money.outstandingPence } }, tx);
  }
  return money;
}

export interface RecordClientPayment {
  amountPence: number;
  receivedOn: string;
  method: string;
  reference?: string | null;
  purpose: ClientPurpose;
  requestKey: string;
  /** What the screen said was outstanding: refused if it has changed since. */
  expectedOutstandingPence: number;
}

function isUniqueClash(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export async function recordClientPayment(actor: string, bookingId: string, input: RecordClientPayment, chargesOf: ChargesOf) {
  const again = await prisma.clientPayment.findUnique({ where: { requestKey: input.requestKey } });
  if (again) {
    if (again.opsBookingId !== bookingId) failWith(409, 'This request was already used for another booking.');
    return { payment: again, repeated: true };
  }
  const receivedOn = checkDate(input.receivedOn, 'receivedOn');
  try {
    return await prisma.$transaction(async (tx) => {
      await lockBooking(tx, bookingId);
      const { b, money } = await clientState(tx, bookingId, chargesOf);
      if (b.status === 'DRAFT') failWith(409, 'This booking is still a draft. A quote or draft is not paid against.');
      if (money.legacyPaid) failWith(409, 'This booking was marked paid before payments were recorded, so there is no balance to record against.');
      if (input.expectedOutstandingPence !== money.outstandingPence) {
        failWith(409, `What is outstanding has changed since you opened this (now ${(money.outstandingPence / 100).toFixed(2)}). Reload and check before recording.`, { outstandingPence: money.outstandingPence });
      }
      const payment = await tx.clientPayment.create({
        data: {
          opsBookingId: bookingId, kind: 'PAYMENT', purpose: input.purpose, amountPence: input.amountPence, receivedOn,
          method: input.method, reference: input.reference ?? null, recordedBy: actor, requestKey: input.requestKey,
        },
      });
      await writeAudit(actor, {
        action: 'CLIENT_PAYMENT_RECORDED', entityType: 'OpsBooking', entityId: bookingId,
        newValue: { paymentId: payment.id, purpose: input.purpose, amountPence: input.amountPence, receivedOn: input.receivedOn, method: input.method, reference: input.reference ?? null },
      }, tx);
      await settleClient(tx, bookingId, chargesOf, actor);
      return { payment, repeated: false };
    }, { timeout: 20000 });
  } catch (error) {
    if (!isUniqueClash(error)) throw error;
    const payment = await prisma.clientPayment.findUnique({ where: { requestKey: input.requestKey } });
    if (!payment) throw error;
    return { payment, repeated: true };
  }
}

/** A linked reversal (a mistake or a refund), with the reason. Wages are untouched. */
export async function reverseClientPayment(actor: string, paymentId: string, reason: string, requestKey: string, chargesOf: ChargesOf) {
  const again = await prisma.clientPayment.findUnique({ where: { requestKey } });
  if (again) return { reversal: again, repeated: true };
  const original = await prisma.clientPayment.findUnique({ where: { id: paymentId }, include: { reversedBy: true } });
  if (!original) failWith(404, 'Payment not found');
  try {
    return await prisma.$transaction(async (tx) => {
      await lockBooking(tx, original!.opsBookingId);
      if (original!.kind !== 'PAYMENT') failWith(409, 'A reversal cannot itself be reversed. Record the payment again instead.');
      const already = await tx.clientPayment.findUnique({ where: { reversesId: original!.id } });
      if (already) failWith(409, 'This payment is already reversed.');
      const reversal = await tx.clientPayment.create({
        data: {
          opsBookingId: original!.opsBookingId, kind: 'REVERSAL', purpose: original!.purpose, amountPence: original!.amountPence,
          receivedOn: new Date(`${londonDateKey(new Date())}T00:00:00.000Z`), method: original!.method, reference: original!.reference,
          recordedBy: actor, reversesId: original!.id, reason, requestKey,
        },
      });
      await writeAudit(actor, {
        action: 'CLIENT_PAYMENT_REVERSED', entityType: 'OpsBooking', entityId: original!.opsBookingId,
        oldValue: { paymentId: original!.id, amountPence: original!.amountPence }, newValue: { reversalId: reversal.id }, reason,
      }, tx);
      await settleClient(tx, original!.opsBookingId, chargesOf, actor);
      return { reversal, repeated: false };
    }, { timeout: 20000 });
  } catch (error) {
    if (!isUniqueClash(error)) throw error;
    const reversal = await prisma.clientPayment.findFirst({ where: { OR: [{ requestKey }, { reversesId: paymentId }] } });
    if (!reversal) throw error;
    return { reversal, repeated: true };
  }
}

// ── Staff payments ──────────────────────────────────────────────────────────

export const staffShiftSelect = {
  ...PAY_TIMES_SELECT, id: true, staffId: true, opsBookingId: true, status: true,
  staffPaidAt: true, hoursEstimated: true, staffPayRate: true, requirement: { select: { minimumHours: true } },
} satisfies Prisma.BookingSelect;
type StaffShift = Prisma.BookingGetPayload<{ select: typeof staffShiftSelect }>;

const payRowOf = (row: StaffShift): PayRow => ({
  status: row.status, staffPaidAt: row.staffPaidAt, hoursEstimated: row.hoursEstimated, staffPayRate: row.staffPayRate,
  minimumHours: row.requirement?.minimumHours ?? null, ...nightPayOf(row),
});

/** Pence already allocated to each shift by payments that stand (not reversed). */
export async function allocatedByShift(db: Db, shiftIds: string[], excludePaymentId?: string) {
  const out = new Map<string, number>();
  if (!shiftIds.length) return out;
  const rows = await db.staffPaymentAllocation.findMany({
    where: { shiftId: { in: shiftIds }, payment: { kind: 'PAYMENT', reversedBy: { is: null }, ...(excludePaymentId ? { id: { not: excludePaymentId } } : {}) } },
    select: { shiftId: true, amountPence: true },
  });
  for (const r of rows) out.set(r.shiftId, (out.get(r.shiftId) ?? 0) + r.amountPence);
  return out;
}

/** A shift's pay, what has been paid towards it, and what it still owes. */
export function shiftOwed(row: StaffShift, allocatedPence: number) {
  const payPence = pence(shiftPay(payRowOf(row)));
  // Marked paid (by a payment, a pay sheet or before payments were recorded): nothing owed.
  const owedPence = row.staffPaidAt ? 0 : Math.max(0, payPence - allocatedPence);
  return { payPence, paidPence: row.staffPaidAt && allocatedPence === 0 ? null : allocatedPence, owedPence };
}

export interface RecordStaffPayment {
  staffId: string;
  /** The worked, unpaid shifts this payment is for. */
  shiftIds: string[];
  amountPence: number;
  paidOn: string;
  method: string;
  reference?: string | null;
  requestKey: string;
  /** What the screen said these shifts owed: refused if it has changed since. */
  expectedOwedPence: number;
  periodStart?: string | null;
  periodEnd?: string | null;
}

async function lockShifts(tx: Prisma.TransactionClient, ids: string[]) {
  await tx.$queryRaw`SELECT "id" FROM "Booking" WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`;
}

export async function recordStaffPayment(actor: string, input: RecordStaffPayment, opts: { trackingStart: string | null }) {
  const again = await prisma.staffPayment.findUnique({ where: { requestKey: input.requestKey }, include: { allocations: true } });
  if (again) {
    if (again.staffId !== input.staffId) failWith(409, 'This request was already used for someone else.');
    return { payment: again, repeated: true, paidShiftIds: [] as string[] };
  }
  const ids = [...new Set(input.shiftIds)];
  if (!ids.length) failWith(400, 'shiftIds: choose the shifts this payment is for');
  const paidOnDate = checkDate(input.paidOn, 'paidOn');
  const paidAt = input.paidOn === londonDateKey(new Date()) ? new Date() : londonInstant(input.paidOn, '12:00');
  try {
    return await prisma.$transaction(async (tx) => {
      await lockShifts(tx, ids);
      const rows = await tx.booking.findMany({ where: { id: { in: ids } }, select: staffShiftSelect, orderBy: [{ eventDate: 'asc' }, { shiftStart: 'asc' }, { id: 'asc' }] });
      if (rows.length !== ids.length) failWith(404, 'Some of these shifts no longer exist. Reload and try again.');
      const problems: Array<{ id: string; reason: string }> = [];
      for (const row of rows) {
        if (row.staffId !== input.staffId) problems.push({ id: row.id, reason: 'Someone else\'s shift' });
        else if (!row.opsBookingId) problems.push({ id: row.id, reason: 'Not an Ops shift' });
        else if (opts.trackingStart && dateKey(row.eventDate) < opts.trackingStart) problems.push({ id: row.id, reason: 'Before pay tracking start' });
        else if (row.status !== 'COMPLETED') problems.push({ id: row.id, reason: 'Not worked yet (timesheet not approved)' });
        else if (row.staffPaidAt) problems.push({ id: row.id, reason: 'Already paid' });
      }
      if (problems.length) failWith(409, 'Some of these shifts can\'t take a payment. Reload and try again.', { skipped: problems });
      const allocated = await allocatedByShift(tx, ids);
      const owed = rows.map((row) => ({ row, ...shiftOwed(row, allocated.get(row.id) ?? 0) }));
      const owedPence = owed.reduce((s, o) => s + o.owedPence, 0);
      if (input.expectedOwedPence !== owedPence) {
        failWith(409, `What these shifts owe has changed since you opened this (now ${(owedPence / 100).toFixed(2)}). Reload and check before recording.`, { owedPence });
      }
      if (input.amountPence > owedPence) failWith(400, `amountPence: more than these shifts owe (${(owedPence / 100).toFixed(2)}). Record only what was paid for them.`);
      const split = allocateOldestFirst(input.amountPence, owed.map((o) => ({ id: o.row.id, owedPence: o.owedPence })));
      const payment = await tx.staffPayment.create({
        data: {
          staffId: input.staffId, kind: 'PAYMENT', amountPence: input.amountPence, paidOn: paidOnDate, method: input.method,
          reference: input.reference ?? null, recordedBy: actor, requestKey: input.requestKey,
          periodStart: input.periodStart ? new Date(`${input.periodStart}T00:00:00.000Z`) : null,
          periodEnd: input.periodEnd ? new Date(`${input.periodEnd}T00:00:00.000Z`) : null,
          allocations: { create: split.map((s) => ({ shiftId: s.shiftId, amountPence: s.amountPence })) },
        },
        include: { allocations: true },
      });
      const paidShiftIds = split.filter((s) => s.covers).map((s) => s.shiftId);
      if (paidShiftIds.length) {
        const done = await tx.booking.updateMany({
          where: { id: { in: paidShiftIds }, status: 'COMPLETED', staffPaidAt: null },
          data: { staffPaidAt: paidAt, staffPayReference: input.reference ?? null },
        });
        if (done.count !== paidShiftIds.length) failWith(409, 'Some of these shifts changed while you were recording. Reload and try again.');
      }
      await writeAudit(actor, {
        action: 'STAFF_PAID', entityType: 'Worker', entityId: input.staffId,
        newValue: {
          paymentId: payment.id, amountPence: input.amountPence, paidAt: input.paidOn, method: input.method, reference: input.reference ?? null,
          shiftIds: paidShiftIds, partShiftIds: split.filter((s) => !s.covers).map((s) => s.shiftId), owedBeforePence: owedPence,
        },
      }, tx);
      return { payment, repeated: false, paidShiftIds };
    }, { timeout: 20000 });
  } catch (error) {
    if (!isUniqueClash(error)) throw error;
    const payment = await prisma.staffPayment.findUnique({ where: { requestKey: input.requestKey }, include: { allocations: true } });
    if (!payment) throw error;
    return { payment, repeated: true, paidShiftIds: [] as string[] };
  }
}

/**
 * A linked reversal with the reason: the shifts it paid owe again (any other
 * payment towards them stands). Invoices and client payments are untouched.
 */
export async function reverseStaffPayment(actor: string, paymentId: string, reason: string, requestKey: string) {
  const again = await prisma.staffPayment.findUnique({ where: { requestKey } });
  if (again) return { reversal: again, repeated: true };
  const original = await prisma.staffPayment.findUnique({ where: { id: paymentId }, include: { allocations: true } });
  if (!original) failWith(404, 'Payment not found');
  const shiftIds = [...new Set(original!.allocations.map((a) => a.shiftId))];
  try {
    return await prisma.$transaction(async (tx) => {
      if (shiftIds.length) await lockShifts(tx, shiftIds);
      if (original!.kind !== 'PAYMENT') failWith(409, 'A reversal cannot itself be reversed. Record the payment again instead.');
      const already = await tx.staffPayment.findUnique({ where: { reversesId: original!.id } });
      if (already) failWith(409, 'This payment is already reversed.');
      const reversal = await tx.staffPayment.create({
        data: {
          staffId: original!.staffId, kind: 'REVERSAL', amountPence: original!.amountPence,
          paidOn: new Date(`${londonDateKey(new Date())}T00:00:00.000Z`), method: original!.method, reference: original!.reference,
          recordedBy: actor, reversesId: original!.id, reason, requestKey, periodStart: original!.periodStart, periodEnd: original!.periodEnd,
        },
      });
      const rows = await tx.booking.findMany({ where: { id: { in: shiftIds } }, select: staffShiftSelect });
      const standing = await allocatedByShift(tx, shiftIds, original!.id);
      const unpaid = rows.filter((row) => row.staffPaidAt && (standing.get(row.id) ?? 0) < pence(shiftPay(payRowOf({ ...row, staffPaidAt: null }))));
      if (unpaid.length) {
        await tx.booking.updateMany({ where: { id: { in: unpaid.map((r) => r.id) } }, data: { staffPaidAt: null, staffPayReference: null } });
      }
      await writeAudit(actor, {
        action: 'STAFF_PAYMENT_REVERSED', entityType: 'Worker', entityId: original!.staffId,
        oldValue: { paymentId: original!.id, amountPence: original!.amountPence, paidOn: dateKey(original!.paidOn) },
        newValue: { reversalId: reversal.id, shiftsOwedAgain: unpaid.map((r) => r.id) }, reason,
      }, tx);
      return { reversal, repeated: false };
    }, { timeout: 20000 });
  } catch (error) {
    if (!isUniqueClash(error)) throw error;
    const reversal = await prisma.staffPayment.findFirst({ where: { OR: [{ requestKey }, { reversesId: paymentId }] } });
    if (!reversal) throw error;
    return { reversal, repeated: true };
  }
}

/** A worker's payment history, newest first, with what each paid. */
/**
 * Recorded payments to staff, newest first: one person's (their profile), or
 * everyone's between two dates (People > Payments).
 */
export async function staffPaymentHistory(filter: string | { staffId?: string; from?: string; to?: string }) {
  const f = typeof filter === 'string' ? { staffId: filter } : filter;
  const rows = await prisma.staffPayment.findMany({
    where: {
      ...(f.staffId ? { staffId: f.staffId } : {}),
      ...(f.from || f.to ? { paidOn: { ...(f.from ? { gte: new Date(`${f.from}T00:00:00Z`) } : {}), ...(f.to ? { lte: new Date(`${f.to}T00:00:00Z`) } : {}) } } : {}),
    },
    orderBy: [{ paidOn: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    include: {
      staff: { select: { firstName: true, lastName: true } },
      allocations: { include: { shift: { select: { id: true, eventDate: true, role: true, opsBooking: { select: { reference: true } } } } } },
    },
    take: f.staffId && !f.from && !f.to ? 200 : 5000,
  });
  const reversed = new Set(rows.filter((r) => r.reversesId).map((r) => r.reversesId!));
  return rows.map((r) => ({
    id: r.id,
    staffId: r.staffId,
    staffName: `${r.staff.firstName} ${r.staff.lastName}`.trim(),
    kind: r.kind,
    amountPence: r.amountPence,
    paidOn: dateKey(r.paidOn),
    method: r.method,
    reference: r.reference,
    recordedBy: r.recordedBy,
    recordedAt: r.createdAt,
    periodStart: r.periodStart ? dateKey(r.periodStart) : null,
    periodEnd: r.periodEnd ? dateKey(r.periodEnd) : null,
    reason: r.reason,
    reversesId: r.reversesId,
    reversed: reversed.has(r.id),
    allocations: r.allocations.map((a) => ({
      shiftId: a.shiftId, amountPence: a.amountPence, date: dateKey(a.shift.eventDate), role: a.shift.role, job: a.shift.opsBooking?.reference ?? null,
    })),
  }));
}
