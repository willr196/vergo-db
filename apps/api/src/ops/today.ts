/**
 * Admin > Today: the morning view. One line of cover for the next 48 hours,
 * then what needs a person, most urgent first. Each item names the booking
 * or thing, says plainly why it is here and what to do, and links to the one
 * page where that is done. Nothing here changes anything.
 *
 * Every source is read on its own: one that fails shows as "Unable to check"
 * rather than a reassuring zero (checks[].ok false). Items are grouped by
 * what caused them (one booking with three gaps is one item), so a busy day
 * is a short list.
 *
 * Levels: now (in the next 24 hours, or a legal block such as expired right
 * to work), soon (the next 48 hours, money overdue, people waiting on a
 * reply), later (things to get round to).
 */
import { prisma } from '../prisma';
import { londonDateKey, londonInstant, addDays, daysBetween, dateKey } from './time';
import { FILLING_STATUSES, loadWorkers } from './service';
import { loadOpsSettings } from './settings';
import { waitingWhere, waitingFor } from '../services/inboxWaiting';
import { PIPELINE_STATUSES, FLAGGED_UNREVIEWED } from '../services/cvAssessment';
import { logger } from '../services/logger';

export type TodayLevel = 'now' | 'soon' | 'later';

export interface TodayItem {
  key: string;
  level: TodayLevel;
  /** What kind of thing: Staffing, Times, Enquiries, Money, Pay, People, Admin. */
  kind: string;
  title: string;
  reason: string;
  /** When it matters (ISO instant), for ordering and "in 5h" / "3 days over". */
  at: string | null;
  href: string;
  action: string;
}

export interface TodayCheck { name: string; ok: boolean }

export interface TodayView {
  generatedAt: string;
  cover: { bookings: number; positions: number; filled: number; open: number; unconfirmed: number } | null;
  items: TodayItem[];
  checks: TodayCheck[];
}

const LEVEL_ORDER: Record<TodayLevel, number> = { now: 0, soon: 1, later: 2 };
/** Within a level, the bigger risk first: an empty place before a late reply. */
const KIND_ORDER: Record<string, number> = { Staffing: 0, People: 1, Times: 2, Money: 3, Enquiries: 4, Pay: 5, Admin: 6 };
/** "Wed 16 Dec" from 2026-12-16. */
const day = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const opsLink = (id: string) => `/ops#/booking/${id}`;
const where = (venue: string | null | undefined, client: string | null | undefined) =>
  [venue, client].filter(Boolean).join(' · ') || 'No venue yet';

/** Ops bookings starting in the next 48 hours: places to fill and people yet to confirm. */
async function staffing(now: Date) {
  const today = londonDateKey(now);
  const horizon = new Date(now.getTime() + 48 * 3600_000);
  const rows = await prisma.opsBooking.findMany({
    where: {
      eventDate: { gte: new Date(`${addDays(today, -1)}T00:00:00Z`), lte: new Date(`${addDays(today, 2)}T00:00:00Z`) },
      status: { in: ['QUOTED', 'CONFIRMED', 'STAFFING', 'FULLY_STAFFED', 'IN_PROGRESS'] },
    },
    orderBy: [{ eventDate: 'asc' }, { startTime: 'asc' }],
    select: {
      id: true, reference: true, eventDate: true, startTime: true, venue: true, status: true,
      client: { select: { companyName: true } },
      requirements: { select: { id: true, role: true, quantity: true } },
      assignments: { select: { status: true, requirementId: true } },
    },
  });
  const cover = { bookings: 0, positions: 0, filled: 0, open: 0, unconfirmed: 0 };
  const items: TodayItem[] = [];
  for (const b of rows) {
    const starts = londonInstant(dateKey(b.eventDate), b.startTime);
    if (starts < now || starts > horizon) continue;
    cover.bookings++;
    const gaps: string[] = [];
    let positions = 0;
    let filledHere = 0;
    for (const r of b.requirements) {
      const filled = b.assignments.filter((a) => a.requirementId === r.id && FILLING_STATUSES.has(a.status)).length;
      positions += r.quantity;
      filledHere += Math.min(filled, r.quantity);
      if (filled < r.quantity) gaps.push(`${r.role} ${r.quantity - filled}`);
    }
    // People put on without a role still count towards the booking's places.
    const loose = b.assignments.filter((a) => !a.requirementId && FILLING_STATUSES.has(a.status)).length;
    filledHere = Math.min(positions, filledHere + loose);
    const open = positions - filledHere;
    cover.positions += positions;
    cover.filled += filledHere;
    cover.open += open;
    const pending = b.assignments.filter((a) => a.status === 'PENDING').length;
    cover.unconfirmed += pending;
    const hoursAway = (starts.getTime() - now.getTime()) / 3600_000;
    const level: TodayLevel = hoursAway <= 24 ? 'now' : 'soon';
    const title = `${b.reference} · ${where(b.venue, b.client?.companyName)}`;
    if (!b.requirements.length) {
      items.push({ key: `roles:${b.id}`, level, kind: 'Staffing', title, reason: 'No roles set, so nobody can be booked on it.', at: starts.toISOString(), href: opsLink(b.id), action: 'Add roles' });
    } else if (open > 0) {
      items.push({ key: `open:${b.id}`, level, kind: 'Staffing', title, reason: `${plural(open, 'place')} still open (${gaps.join(', ')}).${pending ? ` ${plural(pending, 'person', 'people')} not yet confirmed.` : ''}`, at: starts.toISOString(), href: opsLink(b.id), action: 'Fill' });
    } else if (pending > 0) {
      items.push({ key: `unconfirmed:${b.id}`, level, kind: 'Staffing', title, reason: `Every place has a name, but ${plural(pending, 'person has', 'people have')} not confirmed.`, at: starts.toISOString(), href: opsLink(b.id), action: 'Chase' });
    }
  }
  return { cover, items };
}

/** Shifts that have happened but whose times nobody has confirmed, and disputed ones. */
async function times(now: Date): Promise<TodayItem[]> {
  const today = londonDateKey(now);
  const rows = await prisma.booking.findMany({
    where: { opsBookingId: { not: null }, status: 'CONFIRMED', eventDate: { lte: new Date(`${today}T00:00:00Z`) } },
    select: {
      eventDate: true, shiftEnd: true, timesheetDisputedAt: true,
      opsBooking: { select: { id: true, reference: true, venue: true, client: { select: { companyName: true } } } },
    },
  });
  const by = new Map<string, { b: NonNullable<(typeof rows)[number]['opsBooking']>; n: number; disputed: number; oldest: string }>();
  for (const r of rows) {
    if (!r.opsBooking) continue;
    const day = dateKey(r.eventDate);
    // Today's shifts count once they have finished (an overnight one finishes tomorrow).
    if (day === today && r.shiftEnd && londonInstant(day, r.shiftEnd) > now) continue;
    const g = by.get(r.opsBooking.id) ?? { b: r.opsBooking, n: 0, disputed: 0, oldest: day };
    g.n++;
    if (r.timesheetDisputedAt) g.disputed++;
    if (day < g.oldest) g.oldest = day;
    by.set(r.opsBooking.id, g);
  }
  return [...by.values()].map(({ b, n, disputed, oldest }) => ({
    key: `times:${b.id}`,
    level: disputed || daysBetween(oldest, today) >= 3 ? 'soon' as const : 'later' as const,
    kind: 'Times',
    title: `${b.reference} · ${where(b.venue, b.client?.companyName)}`,
    reason: disputed
      ? `${plural(disputed, 'timesheet')} disputed by the client. Compare what the worker and the lead reported before payroll.`
      : `${plural(n, 'shift')} worked, times not confirmed yet, so ${n === 1 ? 'it' : 'they'} can't be invoiced or paid.`,
    at: new Date(`${oldest}T12:00:00Z`).toISOString(),
    href: `/admin-hours?from=${oldest}&to=${today}`,
    action: disputed ? 'Review' : 'Confirm times',
  }));
}

/** Website enquiries with no reply for a day, and new requests from the client app. */
async function enquiries(now: Date): Promise<TodayItem[]> {
  const today = londonDateKey(now);
  const [waiting, quotes, signUps, openQuotes] = await Promise.all([
    prisma.contact.findMany({ where: waitingWhere(now), orderBy: { createdAt: 'asc' }, select: { name: true, createdAt: true } }),
    prisma.quoteRequest.findMany({ where: { status: 'NEW' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    // Client sign-ups with a verified email, waiting for someone to approve them.
    prisma.client.findMany({ where: { status: 'PENDING', emailVerified: true }, orderBy: { createdAt: 'asc' }, select: { companyName: true, createdAt: true } }),
    // Quotes with no answer that expire within two days, or did in the last fortnight (ops/quotes.ts).
    prisma.opsQuote.findMany({
      where: { status: 'ISSUED', expiresOn: { gte: new Date(`${addDays(today, -14)}T00:00:00Z`), lte: new Date(`${addDays(today, 2)}T00:00:00Z`) } },
      orderBy: { expiresOn: 'asc' },
      select: { version: true, expiresOn: true, issuedTo: true, totalPence: true, opsBookingId: true, opsBooking: { select: { reference: true, status: true, client: { select: { companyName: true } } } } },
    }),
  ]);
  const items: TodayItem[] = [];
  if (waiting.length) {
    const names = waiting.slice(0, 3).map((c) => c.name).join(', ') + (waiting.length > 3 ? ` and ${waiting.length - 3} more` : '');
    items.push({
      key: 'enquiries:waiting', level: 'soon', kind: 'Enquiries',
      title: `${plural(waiting.length, 'website enquiry', 'website enquiries')} with no reply`,
      reason: `${names}. The oldest has waited ${waitingFor(waiting[0].createdAt, now)}.`,
      at: waiting[0].createdAt.toISOString(), href: '/admin-requests?waiting=1', action: 'Reply',
    });
  }
  if (quotes.length) {
    items.push({
      key: 'enquiries:app', level: 'soon', kind: 'Enquiries',
      title: `${plural(quotes.length, 'request')} from the client app not looked at`,
      reason: 'Quote them, or say no.',
      at: quotes[0].createdAt.toISOString(), href: '/admin-quotes', action: 'Open',
    });
  }
  for (const q of openQuotes) {
    if (q.opsBooking.status === 'CANCELLED') continue;
    const expires = dateKey(q.expiresOn);
    const gone = expires < today;
    items.push({
      key: `enquiries:quote:${q.opsBookingId}`, level: 'soon', kind: 'Enquiries',
      title: `Quote ${q.opsBooking.reference}-Q${q.version} for ${q.opsBooking.client.companyName}: no answer`,
      reason: `£${(q.totalPence / 100).toFixed(2)}, sent to ${q.issuedTo}. ${gone ? `Expired ${day(expires)}; issue a new version if they still want it.` : expires === today ? 'Expires today.' : `Expires ${day(expires)}.`} Follow up, or withdraw it.`,
      at: q.expiresOn.toISOString(), href: `/ops#/booking/${q.opsBookingId}`, action: 'Open',
    });
  }
  if (signUps.length) {
    items.push({
      key: 'enquiries:sign-ups', level: 'soon', kind: 'Enquiries',
      title: `${plural(signUps.length, 'client sign-up')} to approve`,
      reason: signUps.slice(0, 3).map((c) => c.companyName).join(', ') + (signUps.length > 3 ? ` and ${signUps.length - 3} more` : '') + '. They can\'t book in the app until approved.',
      at: signUps[0].createdAt.toISOString(), href: '/admin-clients?status=PENDING', action: 'Review',
    });
  }
  return items;
}

/** Invoices past their payment terms, and finished bookings not invoiced yet. */
async function money(now: Date): Promise<TodayItem[]> {
  const today = londonDateKey(now);
  const [settings, invoiced, toInvoice] = await Promise.all([
    loadOpsSettings(),
    prisma.opsBooking.findMany({
      where: { invoicedAt: { not: null }, paidAt: null, status: { notIn: ['CANCELLED', 'PAID'] } },
      select: { id: true, reference: true, venue: true, invoicedAt: true, paymentTermsDays: true, client: { select: { companyName: true } } },
    }),
    prisma.opsBooking.findMany({
      where: { status: 'COMPLETED', invoicedAt: null },
      orderBy: { eventDate: 'asc' },
      select: { id: true, reference: true, eventDate: true },
    }),
  ]);
  const items: TodayItem[] = [];
  const terms = settings.clientCommercialTerms.paymentTermsDays;
  for (const b of invoiced) {
    const due = addDays(londonDateKey(b.invoicedAt!), b.paymentTermsDays ?? terms);
    const over = daysBetween(due, today);
    if (over <= 0) continue;
    items.push({
      key: `overdue:${b.id}`, level: 'soon', kind: 'Money',
      title: `${b.reference} · ${where(b.venue, b.client?.companyName)}`,
      reason: `Invoice ${plural(over, 'day')} overdue (due ${day(due)}). Record the payment when it comes in, or chase it.`,
      at: new Date(`${due}T12:00:00Z`).toISOString(), href: opsLink(b.id), action: 'Open',
    });
  }
  if (toInvoice.length) {
    const refs = toInvoice.slice(0, 4).map((b) => b.reference).join(', ') + (toInvoice.length > 4 ? ` and ${toInvoice.length - 4} more` : '');
    items.push({
      key: 'money:to-invoice', level: 'later', kind: 'Money',
      title: `${plural(toInvoice.length, 'finished booking')} to invoice`,
      reason: refs,
      at: new Date(`${dateKey(toInvoice[0].eventDate)}T12:00:00Z`).toISOString(),
      href: toInvoice.length === 1 ? opsLink(toInvoice[0].id) : '/ops#/bookings?status=COMPLETED', action: 'Invoice',
    });
  }
  return items;
}

/** Ops shifts worked and not yet paid. */
async function pay(): Promise<TodayItem[]> {
  const rows = await prisma.booking.findMany({
    where: { opsBookingId: { not: null }, status: 'COMPLETED', staffPaidAt: null },
    select: { staffId: true, eventDate: true },
    orderBy: { eventDate: 'asc' },
  });
  if (!rows.length) return [];
  const people = new Set(rows.map((r) => r.staffId)).size;
  return [{
    key: 'pay:owed', level: 'later', kind: 'Pay',
    title: `${plural(people, 'person', 'people')} owed for ${plural(rows.length, 'shift')}`,
    reason: `Worked and not marked paid, the oldest from ${day(dateKey(rows[0].eventDate))}.`,
    at: new Date(`${dateKey(rows[0].eventDate)}T12:00:00Z`).toISOString(), href: '/admin-pay-run', action: 'Pay run',
  }];
}

/** Active workers who can't legally work, or whose check needs following up. */
async function rightToWork(): Promise<TodayItem[]> {
  const active = (await loadWorkers()).filter((w) => w.activeStatus === 'ACTIVE');
  const expired = active.filter((w) => w.rtw.status === 'expired');
  const follow = active.filter((w) => w.rtw.status === 'follow_up_required');
  const items: TodayItem[] = [];
  const names = (ws: typeof active) => ws.slice(0, 3).map((w) => w.name).join(', ') + (ws.length > 3 ? ` and ${ws.length - 3} more` : '');
  if (expired.length) items.push({
    key: 'rtw:expired', level: 'now', kind: 'People',
    title: `Right to work expired: ${plural(expired.length, 'active worker')}`,
    reason: `${names(expired)}. They can't be put on a shift until it is checked again.`,
    at: null, href: '/ops#/rtw', action: 'Check',
  });
  if (follow.length) items.push({
    key: 'rtw:follow-up', level: 'soon', kind: 'People',
    title: `Right-to-work follow-up due: ${plural(follow.length, 'worker')}`,
    reason: names(follow),
    at: null, href: '/ops#/rtw', action: 'Check',
  });
  return items;
}

/** CVs Claude flagged for a person to decide, and the team's open to-dos. */
async function admin(): Promise<TodayItem[]> {
  const [flagged, todos] = await Promise.all([
    prisma.application.count({ where: { status: { in: [...PIPELINE_STATUSES] }, ...FLAGGED_UNREVIEWED } }),
    prisma.adminTodo.count({ where: { done: false } }),
  ]);
  const items: TodayItem[] = [];
  if (flagged) items.push({ key: 'admin:screening', level: 'later', kind: 'People', title: `${plural(flagged, 'CV')} flagged for you to decide`, reason: 'Claude suggests these may not fit. A person decides; nothing is sent until you do.', at: null, href: '/admin-screening', action: 'Decide' });
  if (todos) items.push({ key: 'admin:todo', level: 'later', kind: 'Admin', title: `${plural(todos, 'to-do')} open`, reason: 'The team checklist.', at: null, href: '/admin-todo', action: 'Open' });
  return items;
}

export async function loadToday(now = new Date()): Promise<TodayView> {
  const sources = [
    { name: 'Staffing', run: () => staffing(now) },
    { name: 'Times', run: () => times(now) },
    { name: 'Enquiries', run: () => enquiries(now) },
    { name: 'Money', run: () => money(now) },
    { name: 'Pay', run: () => pay() },
    { name: 'Right to work', run: () => rightToWork() },
    { name: 'Screening and to-dos', run: () => admin() },
  ];
  const settled = await Promise.allSettled(sources.map((s) => s.run()));
  const items: TodayItem[] = [];
  let cover: TodayView['cover'] = null;
  const checks = settled.map((r, i) => {
    if (r.status === 'rejected') logger.error({ err: r.reason, source: sources[i].name }, 'Today: a source failed');
    if (r.status === 'fulfilled') {
      const v = r.value as TodayItem[] | { cover: NonNullable<TodayView['cover']>; items: TodayItem[] };
      if (Array.isArray(v)) items.push(...v);
      else { cover = v.cover; items.push(...v.items); }
    }
    return { name: sources[i].name, ok: r.status === 'fulfilled' };
  });
  items.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]
    || (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9)
    || (a.at ?? '9').localeCompare(b.at ?? '9'));
  return { generatedAt: now.toISOString(), cover, items, checks };
}
