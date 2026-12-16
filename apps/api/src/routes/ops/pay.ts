/**
 * Staff shifts and pay, staff first: who is owed what, each person's upcoming
 * shifts and history, adding shifts, marking them paid, and the weekly pay run.
 *
 * A shift is the existing Booking row on an Ops booking (one worker, one job,
 * one day), so the worker app, timesheets and profit view see the same row.
 * How a row stands for pay (BOOKED / WORKED / PAID / CANCELLED) and what it
 * pays are worked out in ops/staffPay.ts; nothing about pay is stored except
 * when and under what reference it was paid (staffPaidAt, staffPayReference).
 *
 * Only Ops shifts count here. App marketplace bookings (opsBookingId empty)
 * keep their own rule, that staff are paid once the client has paid, on
 * Admin > App bookings.
 *
 * Mounted inside the Ops router: admin session, CSRF on writes, rate limited.
 */

import { Router } from 'express';
import { Prisma, type BookingStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../prisma';
import { writeAudit, actorOf } from '../../ops/audit';
import { WORKER_WHERE, toNum, loadWorkers, workerRef, parseWorkerRef } from '../../ops/service';
import { dateKey, londonDateKey, londonInstant, weekStartKey, addDays } from '../../ops/time';
import { payStateOf, payHours, shiftPay, payTotals, money2, hoursOut, totalsOut, type PayRow } from '../../ops/staffPay';
import { PRICING } from '../../config/pricing';
import { notifyShifts } from '../../ops/workerNotify';
import { loadOpsSettings } from '../../ops/settings';
import { createAssignment, approveTimesheet, syncStaffingStatus } from './bookings';
import { handle, fail, ymd, clock, optionalText, money, dateOnly } from './common';
import { planShiftImport, commitShiftImport } from '../../ops/shiftImport';
import { applyShiftTimes, shiftTimesSelect } from '../../ops/shiftTimes';

const r = Router();
const Decimal = Prisma.Decimal;

const OPS_SHIFT = { opsBookingId: { not: null } } satisfies Prisma.BookingWhereInput;
const LIVE: BookingStatus[] = ['PENDING', 'CONFIRMED'];

/**
 * Pay counts shifts dated from the pay tracking start (Ops setting
 * payTrackingStartsOn), so the office can start afresh after wrong rates.
 * Earlier shifts are never changed or deleted: they stay on record for payroll
 * and are simply left out of the list, profiles, totals and pay run.
 */
async function trackingStart(): Promise<string | null> {
  return (await loadOpsSettings()).payTrackingStartsOn;
}
const tracked = (start: string | null): Prisma.BookingWhereInput[] => (start ? [{ eventDate: { gte: dateOnly(start) } }] : []);

const shiftSelect = {
  id: true, staffId: true, status: true, eventDate: true, shiftStart: true, shiftEnd: true, breakMins: true, role: true,
  hoursEstimated: true, hoursWorked: true, staffPayRate: true, hourlyRateCharged: true,
  staffPaidAt: true, staffPayReference: true, adminNotes: true, invoicedAt: true, replacedByBookingId: true,
  timesheetDisputedAt: true, timesheetAdminApprovedAt: true, checkedInAt: true, checkedOutAt: true,
  requirement: { select: { role: true, minimumHours: true } },
  opsBooking: { select: { id: true, reference: true, venue: true, eventType: true, client: { select: { companyName: true } } } },
  staff: { select: { id: true, firstName: true, lastName: true, workerProfile: { select: { payrollExternalReference: true } } } },
} satisfies Prisma.BookingSelect;

type ShiftRow = Prisma.BookingGetPayload<{ select: typeof shiftSelect }>;

const asPayRow = (row: { status: string; staffPaidAt: Date | null; hoursEstimated: Prisma.Decimal | null; staffPayRate: Prisma.Decimal | null; requirement: { minimumHours: Prisma.Decimal | null } | null }): PayRow => ({
  status: row.status, staffPaidAt: row.staffPaidAt, hoursEstimated: row.hoursEstimated, staffPayRate: row.staffPayRate,
  minimumHours: row.requirement?.minimumHours ?? null,
});

const fullName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();

function shapeShift(row: ShiftRow, today: string) {
  const state = payStateOf(row);
  const date = dateKey(row.eventDate);
  const pay = asPayRow(row);
  return {
    id: row.id,
    date,
    start: row.shiftStart,
    finish: row.shiftEnd,
    role: row.role ?? row.requirement?.role ?? null,
    state,
    status: row.status,
    /** Accepted, the day has come, and the timesheet is not approved yet. */
    awaitingTimesheet: state === 'BOOKED' && row.status === 'CONFIRMED' && date <= today,
    /** Offered in the app and not accepted yet. */
    offered: row.status === 'PENDING',
    replaced: row.status === 'CANCELLED' && row.replacedByBookingId != null,
    disputed: row.timesheetDisputedAt != null,
    hours: row.hoursEstimated == null ? null : hoursOut(new Decimal(row.hoursEstimated)),
    paidHours: hoursOut(payHours(pay)),
    payRate: row.staffPayRate == null ? null : money2(new Decimal(row.staffPayRate)),
    chargeRate: row.hourlyRateCharged == null ? null : money2(new Decimal(row.hourlyRateCharged)),
    /** What it pays (or will pay, while booked). Nothing for a cancelled shift. */
    pay: money2(shiftPay(pay)),
    paidAt: row.staffPaidAt,
    payReference: row.staffPayReference,
    notes: row.adminNotes,
    invoiced: row.invoicedAt != null,
    job: row.opsBooking && {
      id: row.opsBooking.id, reference: row.opsBooking.reference, venue: row.opsBooking.venue,
      eventType: row.opsBooking.eventType, client: row.opsBooking.client?.companyName ?? null,
    },
  };
}

/** Every term must match the name, email, phone or worker number (VW-0042). */
function searchWhere(search: string | undefined): Prisma.UserWhereInput[] {
  if (!search) return [];
  return search.split(/\s+/).filter(Boolean).slice(0, 5).map((term) => {
    const workerNo = parseWorkerRef(term);
    return {
      OR: [
        { firstName: { contains: term, mode: 'insensitive' } },
        { lastName: { contains: term, mode: 'insensitive' } },
        { email: { contains: term, mode: 'insensitive' } },
        { phone: { contains: term } },
        ...(workerNo != null ? [{ workerProfile: { is: { workerNo } } }] : []),
      ],
    };
  });
}

// ── Staff list ────────────────────────────────────────────────────────────

r.get('/staff-pay', handle(async (req, res) => {
  const q = z.object({
    search: z.string().trim().max(100).optional(),
    /** active: active workers plus anyone still owed. all: everyone on the roster. */
    show: z.enum(['active', 'all']).default('active'),
  }).parse(req.query);
  const today = londonDateKey(new Date());
  const start = await trackingStart();

  // The Ops view of each person: roles, right to work and whether they can be booked.
  const users = await loadWorkers({ AND: searchWhere(q.search) });
  const ids = users.map((u) => u.id);
  const [owedRows, next, asks, hired] = await Promise.all([
    prisma.booking.findMany({
      where: { ...OPS_SHIFT, AND: tracked(start), staffId: { in: ids }, status: 'COMPLETED', staffPaidAt: null },
      select: { staffId: true, status: true, staffPaidAt: true, hoursEstimated: true, staffPayRate: true, requirement: { select: { minimumHours: true } } },
    }),
    prisma.booking.groupBy({
      by: ['staffId'],
      where: { ...OPS_SHIFT, AND: tracked(start), staffId: { in: ids }, status: { in: LIVE }, eventDate: { gte: dateOnly(today) } },
      _min: { eventDate: true },
    }),
    // Documents asked for: waiting on them, or sent back for the office to check.
    prisma.documentRequest.groupBy({
      by: ['userId', 'status'],
      where: { userId: { in: ids }, status: { in: ['REQUESTED', 'SUBMITTED'] } },
      _count: { _all: true },
    }),
    // Hired in the pipeline but never sent a login, so not on the roster yet.
    prisma.application.findMany({
      where: { status: 'HIRED', applicant: { user: null } },
      orderBy: { updatedAt: 'desc' },
      take: 100,
      select: { id: true, updatedAt: true, applicant: { select: { firstName: true, lastName: true, email: true, phone: true } } },
    }),
  ]);
  const askCount = (userId: string, status: string) => asks.find((a) => a.userId === userId && a.status === status)?._count._all ?? 0;

  const owed = new Map<string, { total: Prisma.Decimal; count: number }>();
  for (const row of owedRows) {
    const o = owed.get(row.staffId) ?? { total: new Decimal(0), count: 0 };
    o.total = o.total.plus(shiftPay(asPayRow(row)));
    o.count += 1;
    owed.set(row.staffId, o);
  }
  const nextShift = new Map(next.map((n) => [n.staffId, n._min.eventDate ? dateKey(n._min.eventDate) : null]));

  let grand = new Decimal(0);
  const staff = users.flatMap((u) => {
    const o = owed.get(u.id);
    const activeStatus = u.activeStatus;
    if (q.show === 'active' && activeStatus !== 'ACTIVE' && !o) return [];
    if (o) grand = grand.plus(o.total);
    return [{
      id: u.id,
      workerRef: u.workerRef,
      name: u.name,
      email: u.email,
      phone: u.phone,
      activeStatus,
      roles: u.roles,
      ready: u.readiness.ready,
      missing: u.readiness.missing,
      rtwStatus: u.rtw.status,
      docsWaiting: askCount(u.id, 'REQUESTED'),
      docsToCheck: askCount(u.id, 'SUBMITTED'),
      payRate: u.defaultPayRate == null ? null : money2(new Decimal(u.defaultPayRate)),
      owedNow: money2(o?.total ?? new Decimal(0)),
      owedShifts: o?.count ?? 0,
      nextShift: nextShift.get(u.id) ?? null,
    }];
  });
  const seen = new Set<string>();
  const notOnRoster = hired.filter((h) => !seen.has(h.applicant.email) && seen.add(h.applicant.email)).map((h) => ({
    applicationId: h.id, name: `${h.applicant.firstName} ${h.applicant.lastName}`.trim(), email: h.applicant.email, phone: h.applicant.phone, hiredAt: h.updatedAt,
  }));
  res.json({ ok: true, data: { staff, owedNow: money2(grand), trackingStartsOn: start, notOnRoster } });
}));

// ── One person ────────────────────────────────────────────────────────────

/** Ops bookings a shift can be added to: from two weeks back (never before the pay tracking start), not closed. */
async function openJobs(staffId: string, start: string | null) {
  const today = londonDateKey(new Date());
  const twoWeeksBack = addDays(today, -14);
  const from = start && start > twoWeeksBack ? start : twoWeeksBack;
  const bookings = await prisma.opsBooking.findMany({
    where: { eventDate: { gte: dateOnly(from) }, status: { notIn: ['CANCELLED', 'INVOICED', 'PAID'] } },
    orderBy: [{ eventDate: 'asc' }, { startTime: 'asc' }],
    take: 200,
    select: {
      id: true, reference: true, eventDate: true, startTime: true, expectedFinish: true, venue: true, eventType: true, status: true,
      client: { select: { companyName: true } },
      requirements: {
        orderBy: { createdAt: 'asc' },
        select: { id: true, role: true, quantity: true, workerPayRate: true, clientChargeRate: true, minimumHours: true, breakMins: true },
      },
      assignments: { select: { requirementId: true, staffId: true, status: true } },
    },
  });
  const filling = new Set(['PENDING', 'CONFIRMED', 'COMPLETED']);
  return bookings.filter((b) => b.requirements.length).map((b) => ({
    id: b.id, reference: b.reference, date: dateKey(b.eventDate), startTime: b.startTime, expectedFinish: b.expectedFinish,
    venue: b.venue, eventType: b.eventType, client: b.client.companyName, status: b.status,
    requirements: b.requirements.map((req) => {
      const on = b.assignments.filter((a) => a.requirementId === req.id && filling.has(a.status));
      return {
        id: req.id, role: req.role, quantity: req.quantity, filled: on.length,
        alreadyOn: on.some((a) => a.staffId === staffId),
        workerPayRate: money2(new Decimal(req.workerPayRate)), clientChargeRate: money2(new Decimal(req.clientChargeRate)),
        minimumHours: toNum(req.minimumHours) ?? PRICING.minimumChargeHours, breakMins: req.breakMins,
      };
    }),
  }));
}

r.get('/staff-pay/:id', handle(async (req, res) => {
  const user = await prisma.user.findFirst({
    where: { AND: [WORKER_WHERE, { id: req.params.id }] },
    select: {
      id: true, firstName: true, lastName: true, email: true, phone: true,
      workerProfile: { select: { workerNo: true, defaultPayRate: true, activeStatus: true, payrollStatus: true, payrollExternalReference: true } },
      applicant: {
        select: {
          rightToWorkChecks: {
            orderBy: { checkedAt: 'desc' },
            select: { id: true, checkedAt: true, outcome: true, method: true, documentType: true, expiresAt: true, documentKey: true },
          },
        },
      },
      workerDocuments: {
        where: { status: { in: ['ISSUED', 'ACCEPTED'] } },
        orderBy: { issuedAt: 'desc' },
        select: { id: true, type: true, version: true, status: true, issuedAt: true, acceptedAt: true },
      },
    },
  });
  if (!user) fail(404, 'Worker not found');
  const today = londonDateKey(new Date());
  const start = await trackingStart();

  const [rows, completed, jobs, asked] = await Promise.all([
    prisma.booking.findMany({
      where: { ...OPS_SHIFT, AND: tracked(start), staffId: user.id },
      select: shiftSelect,
      orderBy: [{ eventDate: 'desc' }, { shiftStart: 'desc' }],
      take: 500,
    }),
    // Totals from every worked shift, not only the ones listed.
    prisma.booking.findMany({
      where: { ...OPS_SHIFT, AND: tracked(start), staffId: user.id, status: 'COMPLETED' },
      select: { status: true, staffPaidAt: true, hoursEstimated: true, staffPayRate: true, requirement: { select: { minimumHours: true } } },
    }),
    openJobs(user.id, start),
    // What we have asked them for (Request documents): everything open, and the latest closed.
    prisma.documentRequest.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: { files: { orderBy: { createdAt: 'asc' }, select: { id: true, fileName: true, contentType: true, size: true, createdAt: true } } },
    }),
  ]);
  const shifts = rows.map((row) => shapeShift(row, today));
  const upcoming = shifts.filter((s) => s.state === 'BOOKED' && s.date >= today).reverse();
  const history = shifts.filter((s) => !(s.state === 'BOOKED' && s.date >= today));

  res.json({
    ok: true,
    data: {
      id: user.id,
      name: fullName(user),
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      phone: user.phone,
      workerRef: workerRef(user.workerProfile?.workerNo),
      activeStatus: user.workerProfile?.activeStatus ?? 'ACTIVE',
      payRate: user.workerProfile?.defaultPayRate == null ? null : money2(new Decimal(user.workerProfile.defaultPayRate)),
      payrollStatus: user.workerProfile?.payrollStatus ?? 'NOT_ADDED',
      payrollReference: user.workerProfile?.payrollExternalReference ?? null,
      documents: {
        rightToWork: (user.applicant?.rightToWorkChecks ?? []).map((c) => ({
          id: c.id, checkedAt: c.checkedAt, outcome: c.outcome, method: c.method, documentType: c.documentType,
          expiresAt: c.expiresAt ? dateKey(c.expiresAt) : null,
          /** Returns a short-lived signed link to the stored scan. */
          documentUrl: c.documentKey ? `/api/v1/admin/right-to-work/check/${c.id}/document` : null,
        })),
        issued: user.workerDocuments.map((d) => ({ ...d, printUrl: `/ops/print/document/${d.id}` })),
        requests: asked.map((q) => ({
          id: q.id, kind: q.kind, label: q.label, status: q.status, requestedBy: q.requestedBy, askedAt: q.createdAt,
          lastSentAt: q.lastSentAt, sendCount: q.sendCount, submittedAt: q.submittedAt, responseNote: q.responseNote,
          closedAt: q.closedAt, closedBy: q.closedBy,
          files: q.files.map((f) => ({ ...f, url: `/api/v1/ops/document-requests/files/${f.id}` })),
        })),
      },
      trackingStartsOn: start,
      totals: totalsOut(payTotals(completed.map(asPayRow))),
      upcoming,
      history,
      jobs,
    },
  });
}));

// ── Adding shifts ─────────────────────────────────────────────────────────

const createShifts = z.object({
  bookingId: z.string().min(1),
  requirementId: z.string().min(1),
  staffIds: z.array(z.string().min(1)).min(1).max(50),
  /** CONFIRMED: booked (they have agreed). PENDING: offered, they accept in the app. */
  status: z.enum(['PENDING', 'CONFIRMED']).default('CONFIRMED'),
  plannedStart: clock.optional(),
  plannedFinish: clock.optional(),
  /** Replaces the hours worked out from the times. */
  hours: z.number().min(0.25).max(24).optional(),
  /** Overrides each person's usual rate. Left out, each gets their own. */
  payRate: money.optional(),
  clientChargeRate: money.optional(),
  overrideReason: optionalText(500),
});

/**
 * One job and day, one or more people. Each person goes through the same
 * checks as Ops "Book onto a shift" (right to work, overlaps, readiness), and
 * gets their own result: one blocked person does not stop the others.
 * The pay rate copied onto each shift is the rate given, else the person's
 * usual rate, else the role's rate on the booking.
 */
r.post('/shifts', handle(async (req, res) => {
  const body = createShifts.parse(req.body);
  const actor = actorOf(req);
  const staffIds = [...new Set(body.staffIds)];
  const profiles = await prisma.workerProfile.findMany({ where: { userId: { in: staffIds } }, select: { userId: true, defaultPayRate: true } });
  const usual = new Map(profiles.map((p) => [p.userId, toNum(p.defaultPayRate)]));

  const results: Array<{ staffId: string; ok: boolean; shiftId?: string; error?: string; status?: number; warnings?: unknown; notified?: unknown }> = [];
  for (const staffId of staffIds) {
    try {
      const { created, warnings, notified } = await createAssignment(body.bookingId, {
        requirementId: body.requirementId,
        workerId: staffId,
        status: body.status,
        plannedStart: body.plannedStart,
        plannedFinish: body.plannedFinish,
        payRate: body.payRate ?? usual.get(staffId) ?? undefined,
        clientChargeRate: body.clientChargeRate,
        holidayPayMethod: 'ROLLED_UP',
        overrideReason: body.overrideReason,
      }, actor, { hours: body.hours });
      results.push({ staffId, ok: true, shiftId: created.id, warnings, notified });
    } catch (error: any) {
      if (!error?.statusCode) throw error;
      results.push({ staffId, ok: false, status: error.statusCode, error: error.message, warnings: error.extra?.warnings });
    }
  }
  const created = results.filter((x) => x.ok).length;
  if (!created) {
    const first = results[0];
    return res.status(first.status ?? 409).json({ ok: false, error: first.error, results });
  }
  res.status(201).json({ ok: true, data: { created, failed: results.length - created, results } });
}));

// ── Editing one shift ─────────────────────────────────────────────────────

const editShift = z.object({
  hours: z.number().min(0.25).max(24).optional(),
  /** WORKED approves the timesheet; CANCELLED takes them off the shift. Paid is mark-paid's job. */
  status: z.enum(['WORKED', 'CANCELLED']).optional(),
  notes: optionalText(2000),
  reason: optionalText(500),
}).refine((b) => b.hours !== undefined || b.status !== undefined || b.notes !== undefined, { message: 'Nothing to change' })
  .refine((b) => !(b.status === 'CANCELLED' && b.hours !== undefined), { message: 'Cancel a shift or change its hours, not both' });

r.patch('/shifts/:id', handle(async (req, res) => {
  const body = editShift.parse(req.body);
  const actor = actorOf(req);
  const row = await prisma.booking.findUnique({ where: { id: req.params.id }, select: shiftSelect });
  if (!row || !row.opsBooking) fail(404, 'Shift not found');
  const opsBookingId = row.opsBooking.id;
  const state = payStateOf(row);
  const today = londonDateKey(new Date());

  if (body.status === 'WORKED') {
    if (state !== 'BOOKED') fail(409, `This shift is already ${state.toLowerCase()}.`);
    if (dateKey(row.eventDate) > today) fail(409, 'This shift has not happened yet.');
    await approveTimesheet(row.id, { hours: body.hours, note: body.reason ?? null }, actor);
  } else if (body.status === 'CANCELLED') {
    if (state === 'CANCELLED') fail(409, 'This shift is already cancelled.');
    if (state !== 'BOOKED') fail(409, 'A worked shift cannot be cancelled.');
    await prisma.$transaction(async (tx) => {
      await tx.booking.update({ where: { id: row.id }, data: { status: 'CANCELLED' } });
      await writeAudit(actor, {
        action: 'ASSIGNMENT_CHANGED', entityType: 'OpsBooking', entityId: opsBookingId,
        oldValue: { assignmentId: row.id, status: row.status }, newValue: { assignmentId: row.id, status: 'CANCELLED' },
        reason: body.reason ?? null,
      }, tx);
    });
    await syncStaffingStatus(opsBookingId, actor);
    await notifyShifts('cancelled', [row.id]);
  } else if (body.hours !== undefined) {
    if (state === 'PAID') fail(409, 'This shift has been paid; its hours are locked.');
    if (state === 'CANCELLED') fail(409, 'This shift is cancelled.');
    if (row.invoicedAt) fail(409, 'This shift has been invoiced; its hours are locked.');
    const minimum = row.requirement?.minimumHours ?? new Decimal(PRICING.minimumChargeHours);
    const hours = new Decimal(body.hours);
    await prisma.$transaction(async (tx) => {
      await tx.booking.update({
        where: { id: row.id },
        data: {
          hoursEstimated: hours,
          totalEstimated: new Decimal(row.hourlyRateCharged).times(Decimal.max(hours, minimum)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
        },
      });
      await writeAudit(actor, {
        action: 'SHIFT_HOURS_CHANGED', entityType: 'OpsBooking', entityId: opsBookingId,
        oldValue: { assignmentId: row.id, hours: toNum(row.hoursEstimated) }, newValue: { assignmentId: row.id, hours: body.hours },
        reason: body.reason ?? null,
      }, tx);
    });
  }
  if (body.notes !== undefined) {
    await prisma.booking.update({ where: { id: row.id }, data: { adminNotes: body.notes } });
  }

  const after = await prisma.booking.findUniqueOrThrow({ where: { id: row.id }, select: shiftSelect });
  res.json({ ok: true, data: shapeShift(after, today) });
}));

// ── Marking paid ──────────────────────────────────────────────────────────

const markPaid = z.object({
  ids: z.array(z.string().min(1)).min(1).max(500),
  /** The day the money went out, London. Empty is now. */
  paidAt: ymd.optional(),
  reference: optionalText(120),
});

/**
 * Only worked, unpaid Ops shifts are marked; anything else in the list is
 * returned as skipped with the reason, and nothing about it changes.
 */
r.post('/shifts/mark-paid', handle(async (req, res) => {
  const body = markPaid.parse(req.body);
  const actor = actorOf(req);
  const today = londonDateKey(new Date());
  if (body.paidAt && body.paidAt > today) fail(400, 'paidAt: a payment date cannot be in the future');
  const paidAt = !body.paidAt || body.paidAt === today ? new Date() : londonInstant(body.paidAt, '12:00');
  const ids = [...new Set(body.ids)];
  const start = await trackingStart();

  const rows = await prisma.booking.findMany({
    where: { id: { in: ids } },
    select: { id: true, staffId: true, opsBookingId: true, eventDate: true, status: true, staffPaidAt: true, hoursEstimated: true, staffPayRate: true, requirement: { select: { minimumHours: true } } },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const skipped: Array<{ id: string; reason: string }> = [];
  const eligible: typeof rows = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row || !row.opsBookingId) { skipped.push({ id, reason: 'Not found' }); continue; }
    if (start && dateKey(row.eventDate) < start) { skipped.push({ id, reason: 'Before pay tracking start' }); continue; }
    const state = payStateOf(row);
    if (state === 'WORKED') eligible.push(row);
    else skipped.push({ id, reason: state === 'PAID' ? 'Already paid' : state === 'CANCELLED' ? 'Cancelled' : 'Not worked yet' });
  }
  if (!eligible.length) fail(409, 'None of these shifts are worked and unpaid.', { skipped });

  const perStaff = new Map<string, { ids: string[]; total: Prisma.Decimal }>();
  let total = new Decimal(0);
  for (const row of eligible) {
    const pay = shiftPay(asPayRow(row));
    total = total.plus(pay);
    const s = perStaff.get(row.staffId) ?? { ids: [], total: new Decimal(0) };
    s.ids.push(row.id);
    s.total = s.total.plus(pay);
    perStaff.set(row.staffId, s);
  }

  await prisma.$transaction(async (tx) => {
    // The status and staffPaidAt guard makes a double click or a second tab a no-op, not a second payment date.
    const done = await tx.booking.updateMany({
      where: { id: { in: eligible.map((row) => row.id) }, status: 'COMPLETED', staffPaidAt: null },
      data: { staffPaidAt: paidAt, staffPayReference: body.reference ?? null },
    });
    if (done.count !== eligible.length) fail(409, 'Some of these shifts changed while you were marking them. Reload and try again.');
    for (const [staffId, s] of perStaff) {
      await writeAudit(actor, {
        action: 'STAFF_PAID', entityType: 'Worker', entityId: staffId,
        newValue: { shiftIds: s.ids, total: money2(s.total), paidAt: londonDateKey(paidAt), reference: body.reference ?? null },
      }, tx);
    }
  }, { timeout: 20000 });

  res.json({ ok: true, data: { paid: eligible.length, total: money2(total), paidAt, reference: body.reference ?? null, skipped } });
}));

/**
 * A payment recorded by mistake: the shift goes back to worked and unpaid,
 * and shows as owed again. The audit log keeps the date it had.
 */
r.post('/shifts/mark-unpaid', handle(async (req, res) => {
  const body = z.object({ ids: z.array(z.string().min(1)).min(1).max(500), reason: optionalText(500) }).parse(req.body);
  const actor = actorOf(req);
  const rows = await prisma.booking.findMany({
    where: { id: { in: [...new Set(body.ids)] }, opsBookingId: { not: null }, staffPaidAt: { not: null } },
    select: { id: true, staffId: true, staffPaidAt: true, staffPayReference: true },
  });
  if (!rows.length) fail(409, 'None of these shifts are marked paid.');
  await prisma.$transaction(async (tx) => {
    const done = await tx.booking.updateMany({
      where: { id: { in: rows.map((x) => x.id) }, staffPaidAt: { not: null } },
      data: { staffPaidAt: null, staffPayReference: null },
    });
    if (done.count !== rows.length) fail(409, 'Some of these shifts changed. Reload and try again.');
    for (const row of rows) {
      await writeAudit(actor, {
        action: 'STAFF_PAYMENT_UNDONE', entityType: 'Worker', entityId: row.staffId,
        oldValue: { shiftId: row.id, paidAt: londonDateKey(row.staffPaidAt!), reference: row.staffPayReference }, reason: body.reason ?? null,
      }, tx);
    }
  });
  res.json({ ok: true, data: { unpaid: rows.length } });
}));

// ── Confirming a shift's times ────────────────────────────────────────────

/**
 * People > Hours: the start, finish and unpaid break someone actually worked.
 * See ops/shiftTimes.ts for what confirming does to the shift's hours.
 */
r.post('/shifts/:id/times', handle(async (req, res) => {
  const body = z.object({ start: clock, finish: clock, breakMins: z.number().int().min(0).max(240).default(0), reason: optionalText(500) }).parse(req.body);
  const actor = actorOf(req);
  const row = await prisma.booking.findUnique({ where: { id: req.params.id }, select: shiftTimesSelect });
  if (!row || !row.opsBookingId) fail(404, 'Shift not found');
  const hours = await prisma.$transaction((tx) => applyShiftTimes(tx, row, { start: body.start, finish: body.finish, breakMins: body.breakMins }, actor, body.reason ?? null));
  res.json({ ok: true, data: { id: row.id, hours: hoursOut(hours), start: body.start, finish: body.finish, breakMins: body.breakMins } });
}));

// ── Importing past shifts ─────────────────────────────────────────────────

/**
 * Preview (commit false) or import past shifts from a CSV, such as a client's
 * weekly hours sheet. See ops/shiftImport.ts for what each line becomes.
 */
r.post('/staff-pay/import', handle(async (req, res) => {
  const body = z.object({ csv: z.string().min(1).max(2_000_000), commit: z.boolean().default(false) }).parse(req.body);
  const actor = actorOf(req);
  let plan;
  try { plan = await planShiftImport(body.csv, londonDateKey(new Date()), await trackingStart()); } catch (error: any) {
    if (error?.statusCode) fail(error.statusCode, error.message);
    throw error;
  }
  if (!body.commit) return res.json({ ok: true, data: { ...plan, committed: false } });
  if (plan.summary.errors) fail(400, 'Fix the lines with errors before importing.', { lines: plan.lines });
  if (!plan.summary.toImport && !plan.summary.updates) fail(409, 'Nothing to import or fill in: every line is already in or left out.', { lines: plan.lines });
  const done = await commitShiftImport(plan.lines, actor);
  res.status(201).json({ ok: true, data: { ...plan, committed: true, ...done } });
}));

// ── Pay run ───────────────────────────────────────────────────────────────

/**
 * Worked, unpaid shifts dated in one Monday-to-Sunday week, by person. Beside
 * it: shifts in the week still waiting on a timesheet (not payable until it is
 * approved), and unpaid worked shifts from earlier weeks, so none get missed.
 */
r.get('/pay-run', handle(async (req, res) => {
  const q = z.object({ weekStart: ymd }).parse(req.query);
  if (weekStartKey(q.weekStart) !== q.weekStart) fail(400, 'weekStart: weeks start on a Monday');
  const today = londonDateKey(new Date());
  const weekEnd = addDays(q.weekStart, 6);
  const inWeek = { gte: dateOnly(q.weekStart), lte: dateOnly(weekEnd) };
  const start = await trackingStart();

  const [rows, awaiting, earlier] = await Promise.all([
    prisma.booking.findMany({
      where: { ...OPS_SHIFT, AND: tracked(start), status: 'COMPLETED', staffPaidAt: null, eventDate: inWeek },
      select: shiftSelect,
      orderBy: [{ eventDate: 'asc' }, { shiftStart: 'asc' }],
    }),
    prisma.booking.findMany({
      where: { ...OPS_SHIFT, AND: tracked(start), status: 'CONFIRMED', eventDate: { gte: inWeek.gte, lte: dateOnly(weekEnd < today ? weekEnd : today) } },
      select: { id: true, eventDate: true, staff: { select: { id: true, firstName: true, lastName: true } } },
      orderBy: { eventDate: 'asc' },
    }),
    prisma.booking.findMany({
      where: { ...OPS_SHIFT, AND: tracked(start), status: 'COMPLETED', staffPaidAt: null, eventDate: { lt: inWeek.gte } },
      select: { eventDate: true, status: true, staffPaidAt: true, hoursEstimated: true, staffPayRate: true, requirement: { select: { minimumHours: true } } },
    }),
  ]);

  const people = new Map<string, { staff: { id: string; name: string; payrollReference: string | null }; shifts: ReturnType<typeof shapeShift>[]; hours: Prisma.Decimal; total: Prisma.Decimal }>();
  let total = new Decimal(0);
  for (const row of rows) {
    const p = people.get(row.staffId) ?? {
      staff: { id: row.staff.id, name: fullName(row.staff), payrollReference: row.staff.workerProfile?.payrollExternalReference ?? null },
      shifts: [], hours: new Decimal(0), total: new Decimal(0),
    };
    const pay = shiftPay(asPayRow(row));
    p.shifts.push(shapeShift(row, today));
    p.hours = p.hours.plus(payHours(asPayRow(row)));
    p.total = p.total.plus(pay);
    total = total.plus(pay);
    people.set(row.staffId, p);
  }

  const waiting = new Map<string, { staffId: string; name: string; count: number }>();
  for (const a of awaiting) {
    const w = waiting.get(a.staff.id) ?? { staffId: a.staff.id, name: fullName(a.staff), count: 0 };
    w.count += 1;
    waiting.set(a.staff.id, w);
  }

  let earlierTotal = new Decimal(0);
  const earlierWeeks = new Set<string>();
  for (const row of earlier) {
    earlierTotal = earlierTotal.plus(shiftPay(asPayRow(row)));
    earlierWeeks.add(weekStartKey(dateKey(row.eventDate)));
  }

  res.json({
    ok: true,
    data: {
      weekStart: q.weekStart,
      weekEnd,
      trackingStartsOn: start,
      people: [...people.values()]
        .sort((a, b) => a.staff.name.localeCompare(b.staff.name))
        .map((p) => ({ ...p, hours: hoursOut(p.hours), total: money2(p.total) })),
      shiftCount: rows.length,
      total: money2(total),
      awaitingTimesheet: [...waiting.values()].sort((a, b) => a.name.localeCompare(b.name)),
      earlierUnpaid: { count: earlier.length, total: money2(earlierTotal), weeks: [...earlierWeeks].sort() },
    },
  });
}));

export default r;
