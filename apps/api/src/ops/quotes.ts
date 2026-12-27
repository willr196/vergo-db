/**
 * Quote versions for an Ops booking (Run O piece 4; docs/run-o-quotes.md).
 *
 * A quote is worked out from the booking as it stands: each role, for the
 * booking's times, at the role's charge rate, with the minimum per person and
 * the after-midnight uplift, by the same calculation the invoice uses
 * (ops/profit.ts bookingProfit), plus the booking's agreed charges. Issuing it
 * freezes two things in an OpsQuote row:
 *
 * - clientView: what the client is shown. Nothing about pay, cost or notes.
 * - costing: VERGO's private view of the same version (wages, night pay,
 *   contribution). Never sent to a client, printed or put in the client view.
 *
 * Later edits to the booking never change an issued version; they make the
 * next one, with the differences in plain words. Approval is recorded against
 * one exact version: a version that has been replaced, withdrawn or has
 * expired can't be accepted. An accepted version stays in force until a newer
 * version is accepted. Recording approval does not confirm the booking:
 * availability is checked separately.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { BOOKING_TERMS, PRICING, depositFor, paymentSchedule } from '../config/pricing';
import { shiftHours } from '../lib/money';
import { bookingProfit } from './profit';
import { toNum, toPence } from './service';
import { afterMidnightHours, dateKey, londonDateKey } from './time';
import { nightPayOf } from './staffPay';
import { writeAudit } from './audit';
import { longDate } from './documents';

export const ACCEPTANCE_METHODS = ['Email', 'Signed copy', 'Phone call', 'In person', 'WhatsApp', 'Other'] as const;

export interface QuoteLine {
  role: string;
  quantity: number;
  start: string;
  finish: string;
  breakMins: number;
  hours: number;
  minimumHours: number;
  billableHours: number;
  ratePence: number;
  afterMidnightHours: number;
  afterMidnightPct: number;
  /** One person's charge, and the line's (quantity times that). */
  eachPence: number;
  linePence: number;
  duties: string | null;
  dressCode: string | null;
}

export interface QuoteClientView {
  reference: string;
  quoteRef: string;
  version: number;
  client: { name: string; tradingName: string | null };
  issuedTo: string;
  issuedOn: string;
  expiresOn: string;
  event: { type: string | null; date: string; start: string; finish: string; venue: string | null; address: string | null; guests: number | null };
  lines: QuoteLine[];
  charges: Array<{ description: string; amountPence: number }>;
  totalPence: number;
  depositPct: number;
  depositPence: number;
  balancePence: number;
  payment: string;
  /**
   * DEPOSIT: a one-off event, balance due on balanceDueOn. AGREED: regular staffing or
   * terms agreed with the client, so no deposit is shown. Absent on quotes issued before 27 Dec 2026.
   */
  paymentPlan?: 'DEPOSIT' | 'AGREED';
  balanceDueOn?: string | null;
  termsVersion: string | null;
  changeReason: string | null;
}

export interface QuoteCosting {
  revenuePence: number;
  wagesPence: number;
  holidayPayPence: number;
  nightPayPence: number;
  travelExpensesPence: number;
  otherCostsPence: number;
  directCostPence: number;
  contributionPence: number;
  /** Contribution / revenue; null without revenue. */
  margin: number | null;
  basis: string;
  /** Inputs not known yet, shown as missing rather than as nought. */
  missing: string[];
}

/** The parts of a quote that are the booking's, before it is issued. */
export type QuoteDraft = Omit<QuoteClientView, 'quoteRef' | 'version' | 'issuedTo' | 'issuedOn' | 'expiresOn' | 'changeReason'>;

type BookingForQuote = Prisma.OpsBookingGetPayload<{ include: { client: true; requirements: true; costs: true } }>;

const bookingInclude = { client: true, requirements: { orderBy: { createdAt: 'asc' as const } }, costs: { orderBy: { createdAt: 'asc' as const } } };

/** Too close for a deposit, on the printed quote and the Booking Confirmation. */
export const FULL_PAYMENT_WORDS = 'The event is close, so the full amount is due to confirm the booking.';

type PaymentFields = { seriesId?: string | null; paymentTermsDays: number | null; advancePaymentRequired: boolean; eventDate: Date };

/** A one-off event takes the deposit; a repeating booking, or one with its own payment days or advance payment set, keeps what was agreed. */
export function paymentPlanOf(b: PaymentFields): 'DEPOSIT' | 'AGREED' {
  return b.seriesId || b.paymentTermsDays != null || b.advancePaymentRequired ? 'AGREED' : 'DEPOSIT';
}

/** How a booking is paid for, as the quote and the Booking Confirmation say it. Never depends on today, so an open quote doesn't look changed tomorrow.
 * bookedOn: the day it was issued or booked, once there is one, when the balance date has already gone. */
export function paymentWords(b: PaymentFields, bookedOn?: string): string {
  if (b.advancePaymentRequired) return 'Payment is required in advance of the event. Staff are supplied once payment has cleared.';
  if (paymentPlanOf(b) === 'DEPOSIT') {
    const event = dateKey(b.eventDate);
    const schedule = paymentSchedule(event, bookedOn ?? event);
    if (bookedOn && schedule.full) return FULL_PAYMENT_WORDS;
    const due = longDate(schedule.due);
    return `A ${BOOKING_TERMS.depositPct}% deposit confirms the booking and counts towards the total. The balance is due by ${due}. If we confirm the booking on or after that date, the full amount is due to confirm it.`;
  }
  const days = b.paymentTermsDays;
  return days == null
    ? 'Invoice payable within the number of days set out in the Terms of Business.'
    : `Invoice payable within ${days} days of the invoice date.`;
}

/** What a quote for the booking would say now, and VERGO's costing of it. */
export function draftQuote(b: BookingForQuote): { draft: QuoteDraft; costing: QuoteCosting; blockers: string[] } {
  const date = dateKey(b.eventDate);
  const blockers: string[] = [];
  const lines: QuoteLine[] = [];
  let wages = 0, holiday = 0, nightPay = 0, travel = 0;
  const missing = new Set<string>();

  for (const r of b.requirements) {
    if (r.quantity <= 0) continue;
    const ratePence = toPence(r.clientChargeRate);
    const payRatePence = toPence(r.workerPayRate);
    if (ratePence <= 0) blockers.push(`${r.role} has no charge rate.`);
    if (payRatePence <= 0) missing.add(`Pay rate for ${r.role}`);
    let hours = 0;
    try { hours = shiftHours(b.startTime, b.expectedFinish, r.breakMins); } catch { blockers.push(`${r.role}: the times don't make a shift.`); }
    const minimumHours = toNum(r.minimumHours) ?? PRICING.minimumChargeHours;
    const midnight = (() => { try { return afterMidnightHours(b.startTime, b.expectedFinish); } catch { return 0; } })();
    const multiplier = toNum(r.afterMidnightMultiplier) ?? PRICING.afterMidnightMultiplier;
    const night = nightPayOf({ eventDate: date, shiftStart: b.startTime, shiftEnd: b.expectedFinish });
    const one = bookingProfit([{
      status: 'CONFIRMED', hours, hoursAreActual: false, minimumHours, clientRatePence: ratePence, payRatePence,
      afterMidnightHours: midnight, afterMidnightMultiplier: multiplier, staffNightHours: night.nightHours, staffNightPct: night.nightPct,
      niLiable: false, pensionEnrolled: false, travelPence: toPence(r.travelContribution), expensesPence: toPence(r.expenses),
    }], []);
    const billable = Math.max(hours, minimumHours);
    lines.push({
      role: r.role, quantity: r.quantity, start: b.startTime, finish: b.expectedFinish, breakMins: r.breakMins,
      hours, minimumHours, billableHours: billable, ratePence,
      afterMidnightHours: Math.min(midnight, billable), afterMidnightPct: Math.round((multiplier - 1) * 100),
      eachPence: one.revenuePence, linePence: one.revenuePence * r.quantity,
      duties: r.duties ?? null, dressCode: r.dressCode ?? null,
    });
    wages += one.workerWagesPence * r.quantity;
    holiday += one.holidayPayPence * r.quantity;
    nightPay += Math.round(payRatePence * Math.min(night.nightHours, billable) * night.nightPct / 100) * r.quantity;
    travel += one.workerTravelExpensesPence * r.quantity;
  }
  if (!lines.length) blockers.push('Add at least one role with a number of staff.');
  if (b.status === 'CANCELLED') blockers.push('The booking is cancelled.');

  const charges = b.costs.filter((c) => c.kind === 'CHARGE').map((c) => ({ description: c.description || c.category, amountPence: c.amountPence }));
  const otherCosts = b.costs.filter((c) => c.kind === 'COST').reduce((s, c) => s + c.amountPence, 0);
  const totalPence = lines.reduce((s, l) => s + l.linePence, 0) + charges.reduce((s, c) => s + c.amountPence, 0);
  const { deposit } = depositFor(totalPence / 100);
  const depositPence = Math.round(deposit * 100);
  missing.add('Employer NI and pension (depend on who works)');
  const direct = wages + holiday + travel + otherCosts;

  return {
    draft: {
      reference: b.reference,
      client: { name: b.client.companyName, tradingName: b.client.tradingName ?? null },
      event: { type: b.eventType ?? null, date, start: b.startTime, finish: b.expectedFinish, venue: b.venue ?? null, address: b.address ?? null, guests: b.guestNumbers ?? null },
      lines,
      charges,
      totalPence,
      depositPct: PRICING.depositPct,
      depositPence,
      balancePence: totalPence - depositPence,
      payment: paymentWords(b),
      paymentPlan: paymentPlanOf(b),
      balanceDueOn: paymentPlanOf(b) === 'DEPOSIT' ? paymentSchedule(date, date).due : null,
      termsVersion: b.termsVersionAtBooking ?? null,
    },
    costing: {
      revenuePence: totalPence,
      wagesPence: wages,
      holidayPayPence: holiday,
      nightPayPence: nightPay,
      travelExpensesPence: travel,
      otherCostsPence: otherCosts,
      directCostPence: direct,
      contributionPence: totalPence - direct,
      margin: totalPence > 0 ? (totalPence - direct) / totalPence : null,
      basis: "Planned hours for every position at the role's pay rate (night pay and holiday pay included). An estimate, not payroll.",
      missing: [...missing],
    },
    blockers,
  };
}

const gbp = (p: number) => `£${(p / 100).toFixed(2)}`;
const signed = (p: number) => `${p >= 0 ? '+' : '−'}${gbp(Math.abs(p))}`;
const dayWords = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** What changed between two versions of a quote, in plain words. Empty when nothing a client would see changed. */
export function quoteChanges(before: QuoteDraft, after: QuoteDraft): string[] {
  const out: string[] = [];
  const e0 = before.event, e1 = after.event;
  if (e0.date !== e1.date) out.push(`Date moved from ${dayWords(e0.date)} to ${dayWords(e1.date)}.`);
  if (e0.start !== e1.start) out.push(`Start moved from ${e0.start} to ${e1.start}.`);
  if (e0.finish !== e1.finish) out.push(`Finish moved from ${e0.finish} to ${e1.finish}.`);
  if ((e0.venue ?? '') !== (e1.venue ?? '') || (e0.address ?? '') !== (e1.address ?? '')) out.push(`Venue changed to ${[e1.venue, e1.address].filter(Boolean).join(', ') || 'to be confirmed'}.`);
  if ((e0.guests ?? null) !== (e1.guests ?? null)) out.push(`Guests: ${e0.guests ?? 'not given'} → ${e1.guests ?? 'not given'}.`);
  const roles = new Set([...before.lines.map((l) => l.role), ...after.lines.map((l) => l.role)]);
  for (const role of roles) {
    const a = before.lines.find((l) => l.role === role);
    const b = after.lines.find((l) => l.role === role);
    if (!a && b) { out.push(`Added ${b.quantity} × ${role} (${gbp(b.linePence)}).`); continue; }
    if (a && !b) { out.push(`Removed ${a.quantity} × ${role} (−${gbp(a.linePence)}).`); continue; }
    if (!a || !b) continue;
    if (a.quantity !== b.quantity) out.push(`${role}: ${a.quantity} → ${b.quantity} ${b.quantity === 1 ? 'person' : 'people'}.`);
    if (a.ratePence !== b.ratePence) out.push(`${role} rate: ${gbp(a.ratePence)} → ${gbp(b.ratePence)} an hour.`);
    if (a.minimumHours !== b.minimumHours) out.push(`${role} minimum: ${a.minimumHours} → ${b.minimumHours} hours per position.`);
    if (a.breakMins !== b.breakMins) out.push(`${role} unpaid break: ${a.breakMins} → ${b.breakMins} minutes.`);
    if (a.afterMidnightHours !== b.afterMidnightHours && e0.finish === e1.finish && e0.start === e1.start) out.push(`${role}: after-midnight hours ${a.afterMidnightHours} → ${b.afterMidnightHours}.`);
  }
  const key = (c: { description: string; amountPence: number }) => `${c.description}|${c.amountPence}`;
  const had = new Set(before.charges.map(key)), has = new Set(after.charges.map(key));
  for (const c of after.charges) if (!had.has(key(c))) out.push(`Added charge: ${c.description} (${gbp(c.amountPence)}).`);
  for (const c of before.charges) if (!has.has(key(c))) out.push(`Removed charge: ${c.description} (−${gbp(c.amountPence)}).`);
  if (before.payment !== after.payment) out.push(`Payment terms: ${after.payment}`);
  if (before.totalPence !== after.totalPence) {
    out.push(`Total: ${gbp(before.totalPence)} → ${gbp(after.totalPence)} (${signed(after.totalPence - before.totalPence)}).`);
  } else if (out.length) {
    out.push(`Total unchanged at ${gbp(after.totalPence)}.`);
  }
  return out;
}

function draftOf(view: QuoteClientView): QuoteDraft {
  const { quoteRef: _q, version: _v, issuedTo: _t, issuedOn: _o, expiresOn: _e, changeReason: _c, ...rest } = view;
  return rest;
}

export class QuoteError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}

async function loadBooking(id: string, db: Prisma.TransactionClient | typeof prisma = prisma) {
  const b = await db.opsBooking.findUnique({ where: { id }, include: bookingInclude });
  if (!b) throw new QuoteError(404, 'Booking not found');
  return b;
}

/** The version in force or waiting for an answer: the newest ISSUED, else the newest ACCEPTED. */
function current<T extends { status: string; version: number }>(versions: T[]): T | null {
  const live = versions.filter((v) => v.status === 'ISSUED' || v.status === 'ACCEPTED').sort((a, b) => b.version - a.version);
  return live[0] ?? null;
}

/** The booking's quotes: every version, what a new one would say now, and how it differs from the current one. */
export async function quotesFor(bookingId: string, now = new Date()) {
  const b = await loadBooking(bookingId);
  const versions = await prisma.opsQuote.findMany({ where: { opsBookingId: bookingId }, orderBy: { version: 'desc' } });
  const { draft, costing, blockers } = draftQuote(b);
  const live = current(versions);
  const today = londonDateKey(now);
  return {
    draft, costing, blockers,
    changes: live ? quoteChanges(draftOf(live.clientView as unknown as QuoteClientView), draft) : [],
    versions: versions.map((v) => ({
      id: v.id, version: v.version, status: v.status, issuedAt: v.issuedAt, issuedBy: v.issuedBy, issuedTo: v.issuedTo,
      expiresOn: dateKey(v.expiresOn), expired: v.status === 'ISSUED' && dateKey(v.expiresOn) < today,
      changeReason: v.changeReason, totalPence: v.totalPence, depositPence: v.depositPence,
      acceptedAt: v.acceptedAt, acceptedByName: v.acceptedByName, acceptedMethod: v.acceptedMethod, acceptedEvidence: v.acceptedEvidence, acceptedRecordedBy: v.acceptedRecordedBy,
      closedAt: v.closedAt, closedReason: v.closedReason,
      clientView: v.clientView, costing: v.costing,
    })),
  };
}

/** Issue the next version from the booking as it stands. */
export async function issueQuote(actor: string, bookingId: string, input: { issuedTo: string; expiresOn: string; changeReason?: string | null }, now = new Date()) {
  const today = londonDateKey(now);
  if (input.expiresOn < today) throw new QuoteError(400, 'The expiry date has passed.');
  try {
    return await prisma.$transaction(async (tx) => {
      const b = await loadBooking(bookingId, tx);
      const { draft, costing, blockers } = draftQuote(b);
      if (blockers.length) throw new QuoteError(409, blockers.join(' '));
      const versions = await tx.opsQuote.findMany({ where: { opsBookingId: bookingId }, orderBy: { version: 'desc' } });
      const live = current(versions);
      if (live && !quoteChanges(draftOf(live.clientView as unknown as QuoteClientView), draft).length && live.status === 'ISSUED') {
        throw new QuoteError(409, `Nothing a client would see has changed since v${live.version}, which is still open.`);
      }
      if (versions.length && !input.changeReason?.trim()) throw new QuoteError(400, 'Say why this version replaces the last one.');
      const version = (versions[0]?.version ?? 0) + 1;
      const clientView: QuoteClientView = {
        ...draft, quoteRef: `${b.reference}-Q${version}`, version, issuedTo: input.issuedTo.trim(), issuedOn: today, expiresOn: input.expiresOn,
        changeReason: versions.length ? input.changeReason!.trim() : null,
      };
      const replaced = versions.filter((v) => v.status === 'ISSUED');
      if (replaced.length) {
        await tx.opsQuote.updateMany({ where: { id: { in: replaced.map((v) => v.id) }, status: 'ISSUED' }, data: { status: 'SUPERSEDED', closedAt: now, closedReason: `Replaced by v${version}` } });
      }
      const quote = await tx.opsQuote.create({
        data: {
          opsBookingId: bookingId, version, issuedBy: actor, issuedTo: clientView.issuedTo, expiresOn: new Date(`${input.expiresOn}T00:00:00.000Z`),
          changeReason: clientView.changeReason, totalPence: draft.totalPence, depositPence: draft.depositPence,
          clientView: clientView as unknown as Prisma.InputJsonValue, costing: costing as unknown as Prisma.InputJsonValue, issuedAt: now,
        },
      });
      if (b.status === 'DRAFT') await tx.opsBooking.update({ where: { id: bookingId }, data: { status: 'QUOTED' } });
      await writeAudit(actor, {
        action: 'QUOTE_ISSUED', entityType: 'OpsBooking', entityId: bookingId,
        newValue: { quote: clientView.quoteRef, totalPence: draft.totalPence, expiresOn: input.expiresOn, issuedTo: clientView.issuedTo, replaced: replaced.map((v) => v.version) },
        reason: clientView.changeReason,
      }, tx);
      return quote;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new QuoteError(409, 'Another version was issued at the same moment. Reload and check.');
    throw error;
  }
}

/** Record the client's approval of one exact version. A repeat of the same approval changes nothing. */
export async function acceptQuote(actor: string, quoteId: string, input: { acceptedByName: string; method: string; evidence: string }, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const q = await tx.opsQuote.findUnique({ where: { id: quoteId } });
    if (!q) throw new QuoteError(404, 'Quote not found');
    if (q.status === 'ACCEPTED') return { quote: q, repeated: true };
    if (q.status === 'SUPERSEDED') throw new QuoteError(409, `v${q.version} was replaced (${q.closedReason ?? 'a newer version exists'}). Only the newest version can be accepted.`);
    if (q.status === 'WITHDRAWN') throw new QuoteError(409, `v${q.version} was withdrawn.`);
    const expiresOn = dateKey(q.expiresOn);
    if (expiresOn < londonDateKey(now)) throw new QuoteError(409, `v${q.version} expired on ${expiresOn}. Issue a new version for the client to accept.`);
    const done = await tx.opsQuote.updateMany({
      where: { id: q.id, status: 'ISSUED' },
      data: { status: 'ACCEPTED', acceptedAt: now, acceptedByName: input.acceptedByName.trim(), acceptedMethod: input.method, acceptedEvidence: input.evidence.trim(), acceptedRecordedBy: actor },
    });
    if (done.count !== 1) {
      // A second click that lost the race: the same approval is already recorded.
      const now2 = await tx.opsQuote.findUniqueOrThrow({ where: { id: q.id } });
      if (now2.status === 'ACCEPTED') return { quote: now2, repeated: true };
      throw new QuoteError(409, 'This quote changed while you were recording. Reload and check.');
    }
    await tx.opsQuote.updateMany({
      where: { opsBookingId: q.opsBookingId, status: 'ACCEPTED', id: { not: q.id } },
      data: { status: 'SUPERSEDED', closedAt: now, closedReason: `Replaced by v${q.version}, accepted` },
    });
    await writeAudit(actor, {
      action: 'QUOTE_ACCEPTED', entityType: 'OpsBooking', entityId: q.opsBookingId,
      newValue: { version: q.version, totalPence: q.totalPence, acceptedByName: input.acceptedByName.trim(), method: input.method, evidence: input.evidence.trim() },
    }, tx);
    return { quote: await tx.opsQuote.findUniqueOrThrow({ where: { id: q.id } }), repeated: false };
  });
}

/** Withdraw a version still waiting for an answer. */
export async function withdrawQuote(actor: string, quoteId: string, reason: string, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const q = await tx.opsQuote.findUnique({ where: { id: quoteId } });
    if (!q) throw new QuoteError(404, 'Quote not found');
    if (q.status !== 'ISSUED') throw new QuoteError(409, `Only a quote waiting for an answer can be withdrawn; v${q.version} is ${q.status.toLowerCase()}.`);
    await tx.opsQuote.update({ where: { id: q.id }, data: { status: 'WITHDRAWN', closedAt: now, closedReason: reason.trim() } });
    await writeAudit(actor, { action: 'QUOTE_WITHDRAWN', entityType: 'OpsBooking', entityId: q.opsBookingId, newValue: { version: q.version }, reason: reason.trim() }, tx);
    return q;
  });
}

/** What the client sees of one version: the frozen client view only. */
export async function clientViewOf(quoteId: string): Promise<{ view: QuoteClientView; status: string; expired: boolean } | null> {
  const q = await prisma.opsQuote.findUnique({ where: { id: quoteId }, select: { clientView: true, status: true, expiresOn: true } });
  if (!q) return null;
  return { view: q.clientView as unknown as QuoteClientView, status: q.status, expired: q.status === 'ISSUED' && dateKey(q.expiresOn) < londonDateKey(new Date()) };
}
