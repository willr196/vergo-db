/**
 * The Monday email: the week in one place, so nobody has to check six tabs.
 *
 * Goes to the alert inbox (TO_EMAIL, as the lead and application alerts do)
 * on Monday from 08:00 London time. It covers:
 *   - enquiries: new in the last week, any with no reply for a day
 *     (services/inboxWaiting.ts), and where the last 30 days' came from
 *     (services/enquirySource.ts);
 *   - applications: new in the last week, CVs waiting in Screening;
 *   - this week's Ops bookings: staff needed against staff on, shifts not
 *     yet confirmed, and each booking still short;
 *   - invoices sent and not paid, and which are past their payment terms;
 *   - open to-dos (Inbox > To do).
 *
 * The hourly check claims the week (SiteSetting "weeklyDigest:<Monday>")
 * before sending, so two machines never both send it; a failed send gives the
 * claim back and the next hour tries again. WEEKLY_DIGEST=off stops it.
 * Admin > Settings > Comms has Preview and Send me one now.
 */

import { prisma } from '../prisma';
import { env } from '../env';
import { TO_EMAIL, sendEmailSilent } from './email/sender';
import {
  composeEmail, emailBody, sectionHeading, paragraph, htmlParagraph, primaryButton, detailTable, safe, smallPrint, COLORS,
} from './email/templates/components';
import { londonDateKey, londonClock, weekStartKey, addDays, daysBetween, dateKey } from '../ops/time';
import { FILLING_STATUSES } from '../ops/service';
import { loadOpsSettings } from '../ops/settings';
import { waitingWhere, waitingFor } from './inboxWaiting';
import { sourceBucket } from './enquirySource';
import { PIPELINE_STATUSES, FLAGGED_UNREVIEWED } from './cvAssessment';

/** London hour on Monday from which it goes. */
export const DIGEST_FROM_HOUR = 8;
const CLAIM_PREFIX = 'weeklyDigest:';
const LIST_MAX = 8;

export interface DigestData {
  /** Monday of the week it covers, YYYY-MM-DD. */
  monday: string;
  enquiries: {
    newLastWeek: number;
    waitingCount: number;
    waiting: Array<{ name: string; what: string; waitingFor: string }>;
    /** Client-app quote requests still New. */
    appQuotesNew: number;
    /** Last 30 days, most first. */
    sources: Array<{ label: string; count: number }>;
  };
  applications: { newLastWeek: number; inScreening: number };
  week: {
    bookings: number;
    needed: number;
    filled: number;
    unconfirmed: number;
    short: Array<{ reference: string; day: string; where: string; unfilled: number }>;
  };
  money: {
    unpaidCount: number;
    overdue: Array<{ reference: string; client: string; daysOver: number }>;
  };
  todos: { open: number; top: string[] };
}

/** "Mon 14 Dec" from YYYY-MM-DD. */
function dayLabel(ymd: string): string {
  return new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

export async function buildDigest(now = new Date()): Promise<DigestData> {
  const today = londonDateKey(now);
  const monday = weekStartKey(today);
  const sunday = addDays(monday, 6);
  const weekAgo = new Date(now.getTime() - 7 * 86400_000);
  const monthAgo = new Date(now.getTime() - 30 * 86400_000);

  const [
    newEnquiries, waitingCount, waitingRows, appQuotesNew, sourceRows,
    newApplications, inScreening, bookings, invoiced, settings, openTodos, topTodos,
  ] = await Promise.all([
    prisma.contact.count({ where: { createdAt: { gte: weekAgo } } }),
    prisma.contact.count({ where: waitingWhere(now) }),
    prisma.contact.findMany({
      where: waitingWhere(now), orderBy: { createdAt: 'desc' }, take: LIST_MAX,
      select: { name: true, subject: true, eventType: true, createdAt: true },
    }),
    prisma.quoteRequest.count({ where: { status: 'NEW' } }),
    prisma.contact.findMany({ where: { createdAt: { gte: monthAgo } }, select: { details: true } }),
    prisma.application.count({ where: { createdAt: { gte: weekAgo } } }),
    prisma.application.count({ where: { status: { in: [...PIPELINE_STATUSES] }, ...FLAGGED_UNREVIEWED } }),
    prisma.opsBooking.findMany({
      where: { eventDate: { gte: new Date(`${monday}T00:00:00Z`), lte: new Date(`${sunday}T00:00:00Z`) }, status: { not: 'CANCELLED' } },
      orderBy: [{ eventDate: 'asc' }, { startTime: 'asc' }],
      select: {
        reference: true, eventDate: true, startTime: true, venue: true,
        client: { select: { companyName: true } },
        requirements: { select: { quantity: true } },
        assignments: { select: { status: true } },
      },
    }),
    prisma.opsBooking.findMany({
      where: { invoicedAt: { not: null }, paidAt: null, status: { notIn: ['CANCELLED', 'PAID'] } },
      orderBy: { invoicedAt: 'asc' },
      select: { reference: true, invoicedAt: true, paymentTermsDays: true, client: { select: { companyName: true } } },
    }),
    loadOpsSettings(),
    prisma.adminTodo.count({ where: { done: false } }),
    prisma.adminTodo.findMany({ where: { done: false }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }], take: 5, select: { title: true } }),
  ]);

  const sourceCounts = new Map<string, number>();
  for (const row of sourceRows) {
    const label = sourceBucket(row.details);
    if (label === 'Not recorded') continue;
    sourceCounts.set(label, (sourceCounts.get(label) || 0) + 1);
  }

  const week: DigestData['week'] = { bookings: bookings.length, needed: 0, filled: 0, unconfirmed: 0, short: [] };
  for (const b of bookings) {
    const needed = b.requirements.reduce((s, r) => s + r.quantity, 0);
    const filled = b.assignments.filter((a) => FILLING_STATUSES.has(a.status)).length;
    week.needed += needed;
    // A booking with no roles set yet would read "5 of 0"; it has nothing to count against.
    week.filled += Math.min(filled, needed);
    week.unconfirmed += b.assignments.filter((a) => a.status === 'PENDING').length;
    if (needed > filled) {
      week.short.push({
        reference: b.reference,
        day: `${dayLabel(dateKey(b.eventDate))} ${b.startTime}`,
        where: [b.venue, b.client?.companyName].filter(Boolean).join(', ') || 'No venue yet',
        unfilled: needed - filled,
      });
    }
  }

  const defaultTerms = settings.clientCommercialTerms.paymentTermsDays;
  const overdue: DigestData['money']['overdue'] = [];
  for (const b of invoiced) {
    if (!b.invoicedAt) continue;
    const due = addDays(londonDateKey(b.invoicedAt), b.paymentTermsDays ?? defaultTerms);
    const daysOver = daysBetween(due, today);
    if (daysOver > 0) overdue.push({ reference: b.reference, client: b.client?.companyName || 'Client', daysOver });
  }
  overdue.sort((a, b) => b.daysOver - a.daysOver);

  return {
    monday,
    enquiries: {
      newLastWeek: newEnquiries,
      waitingCount,
      waiting: waitingRows.map((c) => ({
        name: c.name,
        what: c.subject || c.eventType || 'Enquiry',
        waitingFor: waitingFor(c.createdAt, now),
      })),
      appQuotesNew,
      sources: [...sourceCounts.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count).slice(0, 6),
    },
    applications: { newLastWeek: newApplications, inScreening },
    week,
    money: { unpaidCount: invoiced.length, overdue },
    todos: { open: openTodos, top: topTodos.map((t) => t.title) },
  };
}

/** The subject: the things that want doing, or a quiet week. */
export function digestSubject(d: DigestData): string {
  const parts: string[] = [];
  if (d.enquiries.waitingCount) parts.push(`${d.enquiries.waitingCount} enquir${d.enquiries.waitingCount === 1 ? 'y' : 'ies'} waiting`);
  const short = d.week.short.reduce((s, x) => s + x.unfilled, 0);
  if (short) parts.push(`${short} shift${short === 1 ? '' : 's'} to fill`);
  if (d.money.overdue.length) parts.push(`${d.money.overdue.length} invoice${d.money.overdue.length === 1 ? '' : 's'} overdue`);
  if (d.applications.inScreening) parts.push(`${d.applications.inScreening} CV${d.applications.inScreening === 1 ? '' : 's'} to screen`);
  return `Your week from ${dayLabel(d.monday)}: ${parts.length ? parts.join(', ') : 'nothing waiting on you'}`;
}

function block(title: string, inner: string): string {
  return `<h2 style="margin: 28px 0 10px; font-size: 13px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: ${COLORS.muted};">${safe(title)}</h2>${inner}`;
}

function link(href: string, text: string): string {
  return `<a href="${safe(href)}" style="color: ${COLORS.green}; font-weight: 600;">${safe(text)}</a>`;
}

function lines(items: string[]): string {
  if (!items.length) return '';
  return `<ul style="margin: 8px 0 6px; padding-left: 20px;">${items.map((i) => `<li style="margin-bottom: 5px;">${i}</li>`).join('')}</ul>`;
}

function more(shown: number, total: number): string {
  return total > shown ? `<p style="margin: 4px 0 0; font-size: 13px; color: ${COLORS.muted};">and ${total - shown} more</p>` : '';
}

export function digestEmail(d: DigestData, siteUrl: string): string {
  const e = d.enquiries;
  const w = d.week;
  const shortTotal = w.short.reduce((s, x) => s + x.unfilled, 0);

  const enquiries = block('Enquiries', [
    detailTable([
      ['New in the last 7 days', String(e.newLastWeek)],
      ['No reply for a day', String(e.waitingCount), e.waitingCount ? `<strong style="color: #A3261B;">${e.waitingCount}</strong>` : '0'],
      ['Client app quotes still New', e.appQuotesNew ? String(e.appQuotesNew) : undefined],
    ]),
    lines(e.waiting.map((x) => `<strong>${safe(x.name)}</strong>, ${safe(x.what)} <span style="color: ${COLORS.muted};">(${safe(x.waitingFor)})</span>`)),
    more(e.waiting.length, e.waitingCount),
    e.waitingCount ? htmlParagraph(link(`${siteUrl}/admin-requests?waiting=1`, 'Answer them in Inbox')) : '',
    e.sources.length
      ? htmlParagraph(`<span style="color: ${COLORS.muted};">Where the last 30 days' enquiries came from:</span> ${e.sources.map((s) => `${safe(s.label)} ${s.count}`).join(' · ')}`)
      : '',
  ].join(''));

  const applications = block('Applications', [
    detailTable([
      ['New in the last 7 days', String(d.applications.newLastWeek)],
      ['CVs waiting in Screening', String(d.applications.inScreening)],
    ]),
    d.applications.inScreening ? htmlParagraph(link(`${siteUrl}/admin-screening`, 'Open Screening')) : '',
  ].join(''));

  const shifts = block('This week', w.bookings ? [
    detailTable([
      ['Bookings', String(w.bookings)],
      ['Staff on', `${w.filled} of ${w.needed}`],
      ['Shifts not yet confirmed', w.unconfirmed ? String(w.unconfirmed) : undefined],
      ['Still to fill', shortTotal ? String(shortTotal) : undefined, shortTotal ? `<strong style="color: #A3261B;">${shortTotal}</strong>` : undefined],
    ]),
    lines(w.short.slice(0, LIST_MAX).map((s) => `<strong>${safe(s.day)}</strong>, ${safe(s.where)} <span style="color: ${COLORS.muted};">(${safe(s.reference)})</span>: ${s.unfilled} to fill`)),
    more(Math.min(w.short.length, LIST_MAX), w.short.length),
    htmlParagraph(link(`${siteUrl}/ops`, 'Open Ops')),
  ].join('') : paragraph('No Ops bookings this week.'));

  const money = d.money.unpaidCount ? block('Invoices', [
    detailTable([
      ['Sent, not yet paid', String(d.money.unpaidCount)],
      ['Past their payment terms', String(d.money.overdue.length)],
    ]),
    lines(d.money.overdue.slice(0, LIST_MAX).map((o) => `<strong>${safe(o.reference)}</strong>, ${safe(o.client)}: ${o.daysOver} day${o.daysOver === 1 ? '' : 's'} over`)),
    more(Math.min(d.money.overdue.length, LIST_MAX), d.money.overdue.length),
  ].join('')) : '';

  const todos = d.todos.open ? block('To do', [
    lines(d.todos.top.map((t) => safe(t))),
    more(d.todos.top.length, d.todos.open),
    htmlParagraph(link(`${siteUrl}/admin-todo`, `All ${d.todos.open} open`)),
  ].join('')) : '';

  return composeEmail({
    body: emailBody(`
      ${sectionHeading(`Your week from ${dayLabel(d.monday)}`)}
      ${paragraph('Everything waiting on you, in one place.')}
      ${enquiries}
      ${applications}
      ${shifts}
      ${money}
      ${todos}
      ${primaryButton('Open the admin panel', `${siteUrl}/admin-requests`)}
      ${smallPrint('Sent every Monday morning. Preview or send one now from Settings &gt; Comms.')}
    `),
  });
}

/** Builds and sends it now, to the alert inbox. */
export async function sendDigestNow(now = new Date()): Promise<{ ok: boolean; subject: string; error?: string }> {
  const data = await buildDigest(now);
  const subject = digestSubject(data);
  const result = await sendEmailSilent({
    to: TO_EMAIL,
    subject,
    html: digestEmail(data, env.webOrigin.replace(/\/+$/, '')),
    emailType: 'weekly-digest',
    tags: [{ name: 'category', value: 'weekly-digest' }],
  });
  return { ok: Boolean(result?.success), subject, error: result?.success ? undefined : String(result?.error || 'not sent') };
}

/** Is it Monday from DIGEST_FROM_HOUR in London? */
export function digestDue(now: Date): boolean {
  const today = londonDateKey(now);
  const isMonday = new Date(`${today}T12:00:00Z`).getUTCDay() === 1;
  return isMonday && Number(londonClock(now).slice(0, 2)) >= DIGEST_FROM_HOUR;
}

/** Sends this week's, once, if it's due. Returns whether it sent. */
export async function sendDueDigest(now = new Date()): Promise<boolean> {
  if (process.env.WEEKLY_DIGEST === 'off' || !digestDue(now)) return false;
  const key = CLAIM_PREFIX + londonDateKey(now);
  try {
    await prisma.siteSetting.create({ data: { key, value: { claimedAt: now.toISOString() } } });
  } catch {
    return false; // Already sent, or being sent by another machine.
  }
  let subject: string;
  try {
    const sent = await sendDigestNow(now);
    if (!sent.ok) throw new Error(sent.error);
    subject = sent.subject;
  } catch (err) {
    // Give the week back, so the next hourly check tries again.
    await prisma.siteSetting.delete({ where: { key } }).catch(() => {});
    throw err;
  }
  // It has gone. Failing to note that must not give the week back: it would go twice.
  await prisma.siteSetting
    .update({ where: { key }, data: { value: { claimedAt: now.toISOString(), sentAt: new Date().toISOString(), subject } } })
    .catch((e: unknown) => console.error('[DIGEST] Sent, but could not record it', e));
  return true;
}

let timer: NodeJS.Timeout | null = null;

/** Check hourly, and once shortly after start. */
export function startWeeklyDigest() {
  if (timer) return;
  const run = () => void sendDueDigest()
    .then((sent) => { if (sent) console.log('[DIGEST] Sent the Monday email'); })
    .catch((e) => console.error('[DIGEST] Monday email failed', e));
  setTimeout(run, 90_000).unref();
  timer = setInterval(run, 60 * 60 * 1000);
  timer.unref();
}

export function stopWeeklyDigest() {
  if (timer) clearInterval(timer);
  timer = null;
}
