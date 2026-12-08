/**
 * Ops bookings posted to the app as listings (Admin > Jobs), kept as one.
 *
 * Ops owns the work: dates, times, venue, client, headcount, pay and crew.
 * Admin > Jobs owns what workers read: title, description, requirements text,
 * who sees it, and whether it is published. So the shared fields only ever
 * run one way, from Ops to the listing, and there is nothing to merge:
 *
 *  - "Post in the app" on a role (OpsRequirement) of a booking makes one
 *    draft listing for it, and for the same role on every day still to come
 *    of its run (OpsBookingSeries). Each requirement points at its listing
 *    (OpsRequirement.appJobId); the listing is marked Job.opsSynced.
 *  - A day added to the run later, with the same role, joins the listing.
 *  - The listing's days, times, venue, headcount and pay follow those
 *    requirements, and its crew (JobAssignment, what the app shows a worker
 *    as booked) is whoever has accepted (or worked) a shift on them; someone
 *    only offered one is not booked yet. Derived, never edited on its own.
 *  - People put on from Admin > Jobs, or applicants confirmed there, go on
 *    the Ops booking through createAssignment, so every Ops check (right to
 *    work, overlaps, rates) still applies. What Ops refuses is reported, and
 *    is sorted in Ops.
 *
 * This replaces, for Ops, what src/scheduling/appJobs.ts does for the
 * Scheduling board. switchBoardListingsToOps() moves listings that follow the
 * board onto the Ops bookings the board was imported as (boardImport.ts).
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { fromDayKey, toDayKey } from '../lib/jobDays';
import { writeAudit } from './audit';
import { createAssignment, syncStaffingStatus } from '../routes/ops/bookings';
import { notifyShifts } from './workerNotify';

export class OpsAppJobError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = 'OpsAppJobError';
  }
}

/** Shifts that hold a place: offered, accepted or worked. */
const FILLING = ['PENDING', 'CONFIRMED', 'COMPLETED'];
/** Shifts that make someone crew in the app: accepted or worked. */
const CREW = ['CONFIRMED', 'COMPLETED'];
/** Shifts that can still be taken back. */
const OPEN = ['PENDING', 'CONFIRMED'];
const CLOSED_BOOKING = ['CANCELLED'];
const NOT_POSTABLE = ['CANCELLED', 'INVOICED', 'PAID'];

function todayUtc(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

const sameRole = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const clientName = (c: { companyName: string; tradingName: string | null } | null) => c?.tradingName || c?.companyName || null;

/** The app Role for an Ops role's name, or a sensible fallback. */
async function roleIdFor(roleName: string): Promise<string | null> {
  const roles = await prisma.role.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } });
  if (roles.length === 0) return null;
  const wanted = roleName.trim().toLowerCase();
  const exact = roles.find((r) => r.name.toLowerCase() === wanted);
  const near = roles.find((r) => r.name.toLowerCase().includes(wanted) || wanted.includes(r.name.toLowerCase()));
  const general = roles.find((r) => /general|event staff/i.test(r.name));
  return (exact ?? near ?? general ?? roles[0]).id;
}

// ── Posting ────────────────────────────────────────────────────────────────

/**
 * Post one role of an Ops booking to the app, as a draft listing: that day,
 * and the same role on every day to come of its run. Posting a role already
 * posted returns its listing.
 */
export async function postRequirementToApp(requirementId: string, actor: string) {
  const req = await prisma.opsRequirement.findUnique({
    where: { id: requirementId },
    include: { opsBooking: { include: { client: { select: { companyName: true, tradingName: true } } } } },
  });
  if (!req) throw new OpsAppJobError('Requirement not found', 404);
  if (req.appJobId) return { jobId: req.appJobId, created: false, days: 0 };
  const booking = req.opsBooking;
  if (NOT_POSTABLE.includes(booking.status)) throw new OpsAppJobError(`This booking is ${booking.status.toLowerCase()}.`, 409);
  if (booking.eventDate < todayUtc()) throw new OpsAppJobError('This day has passed, so there is nothing to post.', 409);

  const run = booking.seriesId
    ? await prisma.opsRequirement.findMany({
        where: {
          appJobId: null,
          opsBooking: { seriesId: booking.seriesId, eventDate: { gte: todayUtc() }, status: { notIn: NOT_POSTABLE as any } },
        },
        select: { id: true, role: true },
      })
    : [];
  const ids = [req.id, ...run.filter((r) => r.id !== req.id && sameRole(r.role, req.role)).map((r) => r.id)];

  const roleId = await roleIdFor(req.role);
  if (!roleId) throw new OpsAppJobError('Add a role in Admin > Jobs first: the app has none to list this under.', 409);
  const company = clientName(booking.client);
  const where = booking.venue ?? booking.address ?? company ?? 'London';
  const asked = [
    req.requiredExperience,
    req.requiredQualifications.length ? `Qualifications: ${req.requiredQualifications.join(', ')}` : null,
    req.dressCode ? `Dress code: ${req.dressCode}` : null,
  ].filter(Boolean).join('\n');

  const job = await prisma.$transaction(async (tx) => {
    const made = await tx.job.create({
      data: {
        title: [req.role, booking.eventType].filter(Boolean).join(' · '),
        // What workers read once it is published; written properly before then.
        description: req.duties || `${req.role}${booking.venue ? ` at ${booking.venue}` : ''}.`,
        requirements: asked || null,
        location: where,
        venue: booking.venue,
        companyName: company,
        roleId,
        payRate: req.workerPayRate,
        payType: 'HOURLY',
        type: 'INTERNAL',
        status: 'DRAFT',
        opsSynced: true,
        clientId: booking.clientId,
      },
    });
    const { count } = await tx.opsRequirement.updateMany({ where: { id: { in: ids }, appJobId: null }, data: { appJobId: made.id } });
    // Posted from another tab first: this listing is not needed.
    if (count === 0) throw new OpsAppJobError('This role was posted a moment ago. Reload to see it.', 409);
    await writeAudit(actor, {
      action: 'POSTED_TO_APP', entityType: 'OpsBooking', entityId: booking.id,
      newValue: { jobId: made.id, role: req.role, days: count },
    }, tx);
    return made;
  });
  await syncOpsAppJobs();
  return { jobId: job.id, created: true, days: ids.length };
}

// ── Keeping listings in line ───────────────────────────────────────────────

let current: Promise<void> | null = null;
let queued: Promise<void> | null = null;

/** Bring every Ops listing into line with Ops. Overlapping calls share runs. */
export function syncOpsAppJobs(): Promise<void> {
  if (!current) {
    current = runSync().finally(() => { current = null; });
    return current;
  }
  if (!queued) {
    queued = current.catch(() => {}).then(() => { queued = null; return syncOpsAppJobs(); });
  }
  return queued;
}

/** For reads that want fresh data but must still answer if the sync fails. */
export async function syncOpsAppJobsQuietly(): Promise<void> {
  try {
    await syncOpsAppJobs();
  } catch (error) {
    console.error('[OPS APP SYNC]', error);
  }
}

async function runSync() {
  await linkNewRunDays();
  const jobs = await prisma.job.findMany({ where: { opsSynced: true }, include: linkedInclude });
  for (const job of jobs) {
    try {
      await reconcileJob(job);
    } catch (error) {
      console.error('[OPS APP SYNC] Listing', job.id, error);
    }
  }
}

/** A day added to a posted run, with the same role, joins its listing. */
async function linkNewRunDays() {
  const posted = await prisma.opsRequirement.findMany({
    where: { appJobId: { not: null }, opsBooking: { seriesId: { not: null } } },
    select: { appJobId: true, role: true, opsBooking: { select: { seriesId: true } } },
  });
  if (posted.length === 0) return;
  const listingFor = new Map<string, string>();
  for (const p of posted) listingFor.set(`${p.opsBooking.seriesId}|${p.role.trim().toLowerCase()}`, p.appJobId!);
  const seriesIds = [...new Set(posted.map((p) => p.opsBooking.seriesId!))];

  const loose = await prisma.opsRequirement.findMany({
    where: { appJobId: null, opsBooking: { seriesId: { in: seriesIds }, eventDate: { gte: todayUtc() }, status: { notIn: NOT_POSTABLE as any } } },
    select: { id: true, role: true, opsBooking: { select: { seriesId: true } } },
  });
  for (const r of loose) {
    const jobId = listingFor.get(`${r.opsBooking.seriesId}|${r.role.trim().toLowerCase()}`);
    if (jobId) await prisma.opsRequirement.updateMany({ where: { id: r.id, appJobId: null }, data: { appJobId: jobId } });
  }
}

const linkedInclude = {
  opsRequirements: {
    include: {
      opsBooking: {
        select: {
          id: true, reference: true, eventDate: true, startTime: true, expectedFinish: true, venue: true, address: true, status: true,
          client: { select: { companyName: true, tradingName: true } },
        },
      },
      assignments: { where: { status: { in: CREW as any } }, select: { staffId: true } },
    },
  },
  days: { include: { assignments: { select: { id: true, userId: true } } } },
} satisfies Prisma.JobInclude;

type LinkedJob = Prisma.JobGetPayload<{ include: typeof linkedInclude }>;

async function reconcileJob(job: LinkedJob) {
  const today = todayUtc();
  const live = job.opsRequirements
    .filter((r) => !CLOSED_BOOKING.includes(r.opsBooking.status))
    .sort((a, b) => a.opsBooking.eventDate.getTime() - b.opsBooking.eventDate.getTime() || a.opsBooking.startTime.localeCompare(b.opsBooking.startTime));

  const wanted = new Map<string, { staffNeeded: number; userIds: Set<string> }>();
  for (const r of live) {
    const key = toDayKey(r.opsBooking.eventDate);
    const day = wanted.get(key) ?? { staffNeeded: 0, userIds: new Set<string>() };
    for (const a of r.assignments) day.userIds.add(a.staffId);
    day.staffNeeded += r.quantity;
    wanted.set(key, day);
  }
  for (const day of wanted.values()) day.staffNeeded = Math.max(day.staffNeeded, day.userIds.size, 1);

  const shown = live.find((r) => r.opsBooking.eventDate >= today) ?? live[live.length - 1];
  const busiest = Math.max(1, ...[...wanted.values()].map((d) => d.staffNeeded));
  const fields: Prisma.JobUpdateInput = {};
  if (shown) {
    const b = shown.opsBooking;
    if ((job.venue ?? null) !== (b.venue ?? null)) fields.venue = b.venue ?? null;
    const company = clientName(b.client);
    if ((job.companyName ?? null) !== company) fields.companyName = company;
    if (job.shiftStart !== b.startTime) fields.shiftStart = b.startTime;
    if (job.shiftEnd !== b.expectedFinish) fields.shiftEnd = b.expectedFinish;
    if (!job.payRate || !job.payRate.equals(shown.workerPayRate)) fields.payRate = shown.workerPayRate;
    if (job.payType !== 'HOURLY') fields.payType = 'HOURLY';
  }
  const keys = [...wanted.keys()].sort();
  const first = keys[0] ? fromDayKey(keys[0]) : null;
  const last = keys.length > 1 ? fromDayKey(keys[keys.length - 1]) : null;
  if ((job.eventDate?.getTime() ?? null) !== (first?.getTime() ?? null)) fields.eventDate = first;
  if ((job.eventEndDate?.getTime() ?? null) !== (last?.getTime() ?? null)) fields.eventEndDate = last;
  if (job.staffNeeded !== busiest) fields.staffNeeded = busiest;
  // Nothing left to work: it comes off the app. Publishing again is a choice.
  if (live.length === 0 && job.status !== 'CLOSED') fields.status = 'CLOSED';

  const have = new Map(job.days.map((d) => [toDayKey(d.date), d]));
  const dropDays = job.days.filter((d) => !wanted.has(toDayKey(d.date))).map((d) => d.id);
  const work: Prisma.PrismaPromise<unknown>[] = [];
  if (Object.keys(fields).length) work.push(prisma.job.update({ where: { id: job.id }, data: fields }));
  if (dropDays.length) work.push(prisma.jobDay.deleteMany({ where: { id: { in: dropDays } } }));

  const newDays: string[] = [];
  for (const [key, day] of wanted) {
    const existing = have.get(key);
    if (!existing) { newDays.push(key); continue; }
    if (existing.staffNeeded !== day.staffNeeded) {
      work.push(prisma.jobDay.update({ where: { id: existing.id }, data: { staffNeeded: day.staffNeeded } }));
    }
    const onDay = new Set(existing.assignments.map((a) => a.userId));
    const off = existing.assignments.filter((a) => !day.userIds.has(a.userId)).map((a) => a.id);
    if (off.length) work.push(prisma.jobAssignment.deleteMany({ where: { id: { in: off } } }));
    const on = [...day.userIds].filter((u) => !onDay.has(u));
    if (on.length) work.push(prisma.jobAssignment.createMany({ data: on.map((userId) => ({ jobDayId: existing.id, userId })), skipDuplicates: true }));
  }
  if (work.length) await prisma.$transaction(work);

  for (const key of newDays) {
    const day = wanted.get(key)!;
    await prisma.jobDay.upsert({
      where: { jobId_date: { jobId: job.id, date: fromDayKey(key) } },
      update: {},
      create: {
        jobId: job.id,
        date: fromDayKey(key),
        staffNeeded: day.staffNeeded,
        assignments: { create: [...day.userIds].map((userId) => ({ userId })) },
      },
    });
  }
}

// ── People, from Admin > Jobs ──────────────────────────────────────────────

/** The live Ops requirements of a listing a change applies to: given dates, or every day to come. */
async function targets(jobId: string, dates?: string[]) {
  const job = await prisma.job.findUnique({ where: { id: jobId }, select: { id: true, opsSynced: true } });
  if (!job) throw new OpsAppJobError('Job not found', 404);
  if (!job.opsSynced) throw new OpsAppJobError('This job does not follow an Ops booking', 409);
  return prisma.opsRequirement.findMany({
    where: {
      appJobId: jobId,
      opsBooking: {
        status: { notIn: CLOSED_BOOKING as any },
        ...(dates?.length ? { eventDate: { in: dates.map(fromDayKey) } } : { eventDate: { gte: todayUtc() } }),
      },
    },
    include: { opsBooking: { select: { id: true, eventDate: true, reference: true } }, assignments: { where: { status: { in: FILLING as any } }, select: { staffId: true } } },
    orderBy: { opsBooking: { eventDate: 'asc' } },
  });
}

/** Ops' refusal in words: the warnings, else its message. */
function refusalOf(error: any): string {
  const warnings: { message: string }[] = error?.extra?.warnings ?? [];
  if (warnings.length) {
    const why = warnings.map((w) => w.message).join('; ');
    return error.extra.needsReason ? `${why} (needs an override reason: put them on from the Ops booking)` : why;
  }
  return error?.message ?? 'Ops refused this shift';
}

/**
 * Put a worker on a listing's Ops booking: the given dates, or every day to
 * come. Each day goes through Ops' createAssignment, accepted (CONFIRMED).
 * Days Ops refuses are returned with the reason; if it refuses every day,
 * it throws with the first reason.
 */
export async function addWorkerToOpsJob(jobId: string, userId: string, actor: string, opts: { dates?: string[]; quiet?: boolean } = {}) {
  const reqs = await targets(jobId, opts.dates);
  if (reqs.length === 0) throw new OpsAppJobError('There are no days to come on this job to put anyone on.', 409);
  const added: string[] = [];
  const refused: { date: string; reference: string; reason: string }[] = [];
  for (const r of reqs) {
    const date = toDayKey(r.opsBooking.eventDate);
    if (r.assignments.some((a) => a.staffId === userId)) continue;
    try {
      await createAssignment(r.opsBooking.id, {
        requirementId: r.id, workerId: userId, status: 'CONFIRMED', holidayPayMethod: 'ROLLED_UP',
      } as any, actor, { quiet: opts.quiet });
      added.push(date);
    } catch (error: any) {
      if (!error?.statusCode) throw error;
      refused.push({ date, reference: r.opsBooking.reference, reason: refusalOf(error) });
    }
  }
  await syncOpsAppJobs();
  if (added.length === 0 && refused.length) {
    const first = refused[0];
    throw new OpsAppJobError(`Ops would not put them on ${first.reference} (${first.date}): ${first.reason}`, 409);
  }
  return { added: added.length, refused };
}

/** Take a worker off a listing's Ops booking: the given dates, or every day to come. */
export async function removeWorkerFromOpsJob(jobId: string, userId: string, actor: string, opts: { dates?: string[]; quiet?: boolean } = {}) {
  const reqs = await targets(jobId, opts.dates);
  const shifts = await prisma.booking.findMany({
    where: { requirementId: { in: reqs.map((r) => r.id) }, staffId: userId, status: { in: OPEN as any } },
    select: { id: true, status: true, opsBookingId: true },
  });
  for (const s of shifts) {
    await prisma.$transaction(async (tx) => {
      await tx.booking.update({ where: { id: s.id }, data: { status: 'CANCELLED' } });
      await writeAudit(actor, {
        action: 'ASSIGNMENT_CHANGED', entityType: 'OpsBooking', entityId: s.opsBookingId!,
        oldValue: { assignmentId: s.id, status: s.status }, newValue: { assignmentId: s.id, status: 'CANCELLED' },
        reason: 'Taken off in Admin > Jobs',
      }, tx);
    });
    await syncStaffingStatus(s.opsBookingId!, actor);
  }
  if (shifts.length && !opts.quiet) await notifyShifts('cancelled', shifts.map((s) => s.id));
  await syncOpsAppJobs();
  return { removed: shifts.length };
}

/** Headcount per day from the staffing screen, written to the Ops requirements. */
export async function setOpsJobHeadcounts(jobId: string, plan: { date: string; staffNeeded: number }[], actor: string) {
  const reqs = await targets(jobId, plan.map((p) => p.date));
  const all = await prisma.opsRequirement.findMany({
    where: { appJobId: jobId, opsBooking: { status: { notIn: CLOSED_BOOKING as any } } },
    select: { opsBooking: { select: { eventDate: true } } },
  });
  const known = new Set(all.map((r) => toDayKey(r.opsBooking.eventDate)));
  if (plan.some((p) => !known.has(p.date)) || plan.length !== known.size) {
    throw new OpsAppJobError('Days on this job are added and removed in Ops. Here you can change how many people each day needs.', 409);
  }
  for (const p of plan) {
    const onDay = reqs.filter((r) => toDayKey(r.opsBooking.eventDate) === p.date);
    if (onDay.length !== 1) {
      if (onDay.length > 1 && onDay.reduce((s, r) => s + r.quantity, 0) !== p.staffNeeded) {
        throw new OpsAppJobError(`${p.date} has this role more than once in Ops; change its headcount there.`, 409);
      }
      continue;
    }
    const r = onDay[0];
    if (r.quantity === p.staffNeeded) continue;
    await prisma.$transaction(async (tx) => {
      await tx.opsRequirement.update({ where: { id: r.id }, data: { quantity: p.staffNeeded } });
      await writeAudit(actor, {
        action: 'REQUIREMENT_CHANGED', entityType: 'OpsBooking', entityId: r.opsBooking.id,
        oldValue: { requirementId: r.id, quantity: r.quantity }, newValue: { requirementId: r.id, quantity: p.staffNeeded },
        reason: 'Headcount changed in Admin > Jobs',
      }, tx);
    });
    await syncStaffingStatus(r.opsBooking.id, actor);
  }
  await syncOpsAppJobs();
}

/**
 * The staffing screen for an Ops listing: each app day with its Ops booking
 * and everyone holding a shift on it.
 */
export async function getOpsCrewDays(jobId: string) {
  const [days, reqs] = await Promise.all([
    prisma.jobDay.findMany({ where: { jobId }, orderBy: { date: 'asc' }, select: { id: true, date: true, staffNeeded: true } }),
    prisma.opsRequirement.findMany({
      where: { appJobId: jobId, opsBooking: { status: { notIn: CLOSED_BOOKING as any } } },
      select: {
        opsBooking: { select: { id: true, reference: true, eventDate: true } },
        assignments: {
          where: { status: { in: FILLING as any } },
          orderBy: { createdAt: 'asc' },
          select: { status: true, staff: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, staffTier: true } } },
        },
      },
    }),
  ]);
  const byDate = new Map<string, typeof reqs>();
  for (const r of reqs) {
    const key = toDayKey(r.opsBooking.eventDate);
    byDate.set(key, [...(byDate.get(key) ?? []), r]);
  }
  return days.map((day) => {
    const key = toDayKey(day.date);
    const onDay = byDate.get(key) ?? [];
    const all = onDay.flatMap((r) => r.assignments);
    const accepted = all.filter((a) => CREW.includes(a.status)).length;
    // Offered but not yet accepted: shown, and taken off like anyone, but not
    // counted as staffed until they say yes.
    const assignments = all.map(({ staff, status }) => ({
      id: staff.id,
      userId: staff.id,
      staffId: staff.id,
      name: `${staff.firstName} ${staff.lastName}`.trim() + (status === 'PENDING' ? ' (offered, not yet accepted)' : ''),
      email: staff.email,
      phone: staff.phone,
      staffTier: staff.staffTier,
      opsStatus: status,
    }));
    return {
      id: day.id,
      date: key,
      reference: onDay[0]?.opsBooking.reference ?? null,
      schedJobId: null,
      opsBookingId: onDay[0]?.opsBooking.id ?? null,
      staffNeeded: day.staffNeeded,
      staffAssigned: accepted,
      spotsLeft: Math.max(0, day.staffNeeded - accepted),
      assignments,
    };
  });
}

// ── From the Scheduling board ──────────────────────────────────────────────

/**
 * Listings that follow the Scheduling board, moved onto the Ops bookings the
 * board's days were imported as (Ops > Import > Bring across the board). A
 * listing moves only when every board day it has still to come is in Ops;
 * the rest are reported as waiting. With commit false, nothing is written.
 */
export async function switchBoardListingsToOps(opts: { commit: boolean; actor: string }) {
  const listings = await prisma.job.findMany({
    where: { schedSynced: true },
    select: { id: true, title: true, schedJobs: { select: { id: true, date: true, status: true, roleNeeded: true } } },
  });
  const today = todayUtc();
  const ready: { jobId: string; title: string; requirementIds: string[] }[] = [];
  const waiting: { jobId: string; title: string; missing: number }[] = [];

  for (const job of listings) {
    const days = job.schedJobs.filter((d) => d.status !== 'CANCELLED' && d.date >= today);
    const all = job.schedJobs;
    const imported = await prisma.opsLegacyImport.findMany({
      where: { entity: 'Job', legacyId: { in: all.map((d) => d.id) } },
      select: { legacyId: true, newId: true },
    });
    const bookingFor = new Map(imported.map((i) => [i.legacyId, i.newId]));
    const missing = days.filter((d) => !bookingFor.has(d.id)).length;
    if (missing) { waiting.push({ jobId: job.id, title: job.title, missing }); continue; }

    const reqs = await prisma.opsRequirement.findMany({
      where: { opsBookingId: { in: [...bookingFor.values()] } },
      select: { id: true, role: true, appJobId: true, opsBookingId: true },
    });
    const requirementIds: string[] = [];
    for (const d of all) {
      const bookingId = bookingFor.get(d.id);
      if (!bookingId) continue;
      const onBooking = reqs.filter((r) => r.opsBookingId === bookingId && !r.appJobId);
      const pick = onBooking.find((r) => d.roleNeeded && sameRole(r.role, d.roleNeeded)) ?? (onBooking.length === 1 ? onBooking[0] : undefined);
      if (pick) requirementIds.push(pick.id);
    }
    if (requirementIds.length === 0) { waiting.push({ jobId: job.id, title: job.title, missing: days.length || 1 }); continue; }
    ready.push({ jobId: job.id, title: job.title, requirementIds });
  }

  if (opts.commit) {
    for (const l of ready) {
      await prisma.$transaction(async (tx) => {
        await tx.opsRequirement.updateMany({ where: { id: { in: l.requirementIds }, appJobId: null }, data: { appJobId: l.jobId } });
        await tx.job.update({ where: { id: l.jobId }, data: { schedSynced: false, opsSynced: true } });
        await writeAudit(opts.actor, {
          action: 'LISTING_MOVED_TO_OPS', entityType: 'Job', entityId: l.jobId,
          newValue: { title: l.title, requirements: l.requirementIds.length },
        }, tx);
      });
    }
    if (ready.length) await syncOpsAppJobs();
  }
  return {
    committed: opts.commit,
    ready: ready.map((l) => ({ jobId: l.jobId, title: l.title, days: l.requirementIds.length })),
    waiting,
  };
}
