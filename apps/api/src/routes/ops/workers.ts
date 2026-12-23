/**
 * VERGO Ops: workers, right to work, and the documents issued to them.
 * Mounted under /api/v1/ops behind adminAuth (session + CSRF).
 */

import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../prisma';
import { writeAudit, actorOf, diff } from '../../ops/audit';
import {
  loadWorkers, loadWorker, ensureApplicant, unusablePasswordHash, WORKER_WHERE, workerRef, ensureWorkerProfile,
  type WorkerView,
} from '../../ops/service';
import { identityNumberIn } from '../../ops/compliance';
import { loadOpsSettings } from '../../ops/settings';
import { dateKey, londonDateKey } from '../../ops/time';
import { handle, fail, ymd, optionalText, dateOnly, money } from './common';
import { issueSetPasswordLink, hasOwnPassword, hashResetToken, setPasswordUrl } from '../../services/staffLogin';
import { decodeStoredPhoto } from '../../services/staffPhoto';
import { sendStaffLoginInviteEmail } from '../../services/email';

const r = Router();

// ── List and search ───────────────────────────────────────────────────────

export const listQuery = z.object({
  search: z.string().max(100).optional(),
  role: z.string().max(80).optional(),
  ready: z.enum(['ready', 'not_ready', 'overridden']).optional(),
  availability: z.enum(['AVAILABLE', 'LIMITED', 'UNAVAILABLE']).optional(),
  rtw: z.enum(['not_checked', 'valid', 'follow_up_required', 'expired', 'blocked']).optional(),
  rtwExpiry: z.enum(['expired', 'within_30', 'within_60', 'later', 'no_expiry', 'no_check']).optional(),
  contract: z.enum(['not_issued', 'issued', 'accepted', 'superseded']).optional(),
  kid: z.enum(['not_issued', 'issued', 'superseded']).optional(),
  pension: z.string().max(40).optional(),
  active: z.enum(['ACTIVE', 'INACTIVE', 'LEFT']).optional(),
  lastShiftBefore: ymd.optional(),
  lastShiftAfter: ymd.optional(),
  minRating: z.coerce.number().int().min(1).max(5).optional(),
});

export function filterWorkers(workers: WorkerView[], q: z.infer<typeof listQuery>) {
  const term = q.search?.trim().toLowerCase();
  return workers.filter((w) => {
    if (term && !`${w.workerRef ?? ''} ${w.name} ${w.email} ${w.phone ?? ''}`.toLowerCase().includes(term)) return false;
    if (q.role && !w.roles.some((role) => role.toLowerCase() === q.role!.toLowerCase())) return false;
    if (q.ready === 'ready' && !w.readiness.ready) return false;
    if (q.ready === 'not_ready' && w.readiness.ready) return false;
    if (q.ready === 'overridden' && !w.readiness.overridden) return false;
    if (q.availability && w.availabilityStatus !== q.availability) return false;
    if (q.rtw && w.rtw.status !== q.rtw) return false;
    if (q.rtwExpiry && w.rtw.expiryBucket !== q.rtwExpiry) return false;
    if (q.contract && w.contract.status !== q.contract) return false;
    if (q.kid && w.kid.status !== q.kid) return false;
    if (q.pension && w.pensionStatus !== q.pension) return false;
    if (q.active && w.activeStatus !== q.active) return false;
    if (q.lastShiftBefore && !(w.lastAssignmentDate && w.lastAssignmentDate < q.lastShiftBefore)) return false;
    if (q.lastShiftAfter && !(w.lastAssignmentDate && w.lastAssignmentDate >= q.lastShiftAfter)) return false;
    if (q.minRating && !(w.rating != null && w.rating >= q.minRating)) return false;
    return true;
  });
}

r.get('/workers', handle(async (req, res) => {
  const q = listQuery.parse(req.query);
  const workers = filterWorkers(await loadWorkers(), q);
  res.json({ ok: true, data: workers });
}));

// Job-seeker accounts not yet on the Ops roster, to add without making a duplicate.
r.get('/workers/candidates', handle(async (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const users = await prisma.user.findMany({
    where: {
      userType: 'JOB_SEEKER',
      NOT: WORKER_WHERE,
      ...(search ? { OR: [
        { firstName: { contains: search, mode: 'insensitive' } },
        { lastName: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
      ] } : {}),
    },
    select: {
      id: true, firstName: true, lastName: true, email: true, phone: true,
      workerProfile: { select: { workerNo: true, removedAt: true } },
    },
    take: 25,
    orderBy: { createdAt: 'desc' },
  });
  // Someone removed from Ops shows here too; adding them back keeps their number.
  res.json({
    ok: true,
    data: users.map(({ workerProfile, ...u }) => ({
      ...u,
      workerRef: workerRef(workerProfile?.workerNo),
      removedAt: workerProfile?.removedAt ?? null,
    })),
  });
}));

const createWorker = z.union([
  z.object({ userId: z.string().min(1) }),
  z.object({
    firstName: z.string().trim().min(1).max(80),
    lastName: z.string().trim().min(1).max(80),
    email: z.string().trim().toLowerCase().email().max(200),
    phone: optionalText(40),
  }),
]);

r.post('/workers', handle(async (req, res) => {
  const body = createWorker.parse(req.body);
  const actor = actorOf(req);

  let userId: string;
  if ('userId' in body) {
    const user = await prisma.user.findUnique({ where: { id: body.userId }, select: { id: true, userType: true } });
    if (!user || user.userType !== 'JOB_SEEKER') fail(404, 'No worker account with that id');
    userId = user.id;
  } else {
    const existing = await prisma.user.findUnique({ where: { email: body.email }, select: { id: true, userType: true } });
    if (existing) {
      fail(409, existing.userType === 'JOB_SEEKER'
        ? 'A worker account with this email already exists. Add that account instead.'
        : 'This email belongs to a client account.', { existingUserId: existing.id });
    }
    const user = await prisma.user.create({
      data: {
        email: body.email, firstName: body.firstName, lastName: body.lastName, phone: body.phone ?? null,
        passwordHash: await unusablePasswordHash(), userType: 'JOB_SEEKER',
      },
      select: { id: true },
    });
    userId = user.id;
  }

  let { profile } = await ensureWorkerProfile(prisma, userId);
  const removedAt = profile.removedAt;
  if (removedAt) profile = await prisma.workerProfile.update({ where: { userId }, data: { removedAt: null, removedBy: null } });
  await writeAudit(actor, removedAt
    ? { action: 'WORKER_RESTORED', entityType: 'Worker', entityId: userId, oldValue: { removedAt }, newValue: { workerNo: profile.workerNo } }
    : { action: 'WORKER_ADDED', entityType: 'Worker', entityId: userId, newValue: { profileId: profile.id, workerNo: profile.workerNo } });
  res.status(201).json({ ok: true, data: await loadWorker(userId) });
}));

/**
 * Take someone off the Ops roster (and People > Staff). Nothing is deleted:
 * their shifts, pay, documents and right-to-work history stay on record, the
 * worker number stays theirs, and Add worker brings them back. Refused while
 * they have shifts to come or pay owed, so nothing drops out of sight.
 */
r.post('/workers/:id/remove', handle(async (req, res) => {
  const actor = actorOf(req);
  const user = await prisma.user.findFirst({
    where: { AND: [WORKER_WHERE, { id: req.params.id }] },
    select: { id: true, firstName: true, lastName: true },
  });
  if (!user) fail(404, 'Worker not found');

  const today = londonDateKey(new Date());
  const start = (await loadOpsSettings()).payTrackingStartsOn;
  const [upcoming, owed] = await Promise.all([
    prisma.booking.count({
      where: { staffId: user.id, status: { in: ['PENDING', 'CONFIRMED'] }, eventDate: { gte: dateOnly(today) } },
    }),
    prisma.booking.count({
      where: {
        staffId: user.id, opsBookingId: { not: null }, status: 'COMPLETED', staffPaidAt: null,
        ...(start ? { eventDate: { gte: dateOnly(start) } } : {}),
      },
    }),
  ]);
  const name = `${user.firstName} ${user.lastName}`.trim();
  if (upcoming) fail(409, `${name} is on ${upcoming} shift${upcoming === 1 ? '' : 's'} still to come. Take them off ${upcoming === 1 ? 'it' : 'those'} first.`);
  if (owed) fail(409, `${name} is owed pay for ${owed} shift${owed === 1 ? '' : 's'}. Mark ${owed === 1 ? 'it' : 'them'} paid first.`);

  const at = new Date();
  await ensureWorkerProfile(prisma, user.id);
  const profile = await prisma.workerProfile.update({
    where: { userId: user.id }, data: { removedAt: at, removedBy: actor.slice(0, 100) },
  });
  await writeAudit(actor, { action: 'WORKER_REMOVED', entityType: 'Worker', entityId: user.id, newValue: { workerNo: profile.workerNo, removedAt: at } });
  res.json({ ok: true, data: { id: user.id, workerRef: workerRef(profile.workerNo) } });
}));

// ── One worker ────────────────────────────────────────────────────────────

// ── Profile photo ─────────────────────────────────────────────────────────
// The photo a worker added at /staff/profile, as an image. Any worker login
// (JOB_SEEKER), so People > Staff can show hired applicants not yet in Ops.

r.get('/workers/:id/photo', handle(async (req, res) => {
  const user = await prisma.user.findFirst({ where: { id: req.params.id, userType: 'JOB_SEEKER' }, select: { staffAvatar: true } });
  const photo = decodeStoredPhoto(user?.staffAvatar);
  if (!photo) fail(404, 'No photo');
  // Private: never in a shared cache. The URL carries ?v=, so the browser may keep it a day.
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.type(photo!.mimeType).send(photo!.buffer);
}));

/** Takes a photo off (wrong person, not a face). The staff pages ask them for a new one. */
r.delete('/workers/:id/photo', handle(async (req, res) => {
  const user = await prisma.user.findFirst({ where: { id: req.params.id, userType: 'JOB_SEEKER' }, select: { id: true, staffAvatar: true } });
  if (!user) fail(404, 'Worker not found');
  if (user!.staffAvatar) {
    await prisma.user.update({ where: { id: user!.id }, data: { staffAvatar: null } });
    await writeAudit(actorOf(req), { action: 'WORKER_PHOTO_REMOVED', entityType: 'Worker', entityId: user!.id });
  }
  res.json({ ok: true });
}));

r.get('/workers/:id', handle(async (req, res) => {
  const worker = await loadWorker(req.params.id);
  if (!worker) fail(404, 'Worker not found');
  const [documents, assignments, audit, availability] = await Promise.all([
    prisma.workerDocument.findMany({
      where: { userId: worker.id },
      orderBy: { issuedAt: 'desc' },
      select: {
        id: true, type: true, version: true, status: true, issuedAt: true, issuedBy: true, acceptedAt: true,
        acceptedName: true, acceptanceMethod: true, supersededAt: true, bookingId: true, workingTimeOptOut: true, signerAddress: true,
      },
    }),
    prisma.booking.findMany({
      where: { staffId: worker.id },
      orderBy: { eventDate: 'desc' },
      take: 50,
      select: {
        id: true, eventDate: true, shiftStart: true, shiftEnd: true, status: true, role: true, venue: true,
        opsBooking: { select: { id: true, reference: true } }, client: { select: { companyName: true } },
      },
    }),
    prisma.auditLog.findMany({ where: { entityType: 'Worker', entityId: worker.id }, orderBy: { at: 'desc' }, take: 100 }),
    prisma.availability.findMany({ where: { userId: worker.id }, orderBy: { dateFrom: 'asc' } }),
  ]);
  res.json({
    ok: true,
    data: {
      ...worker,
      documents,
      assignments: assignments.map((a) => ({ ...a, eventDate: dateKey(a.eventDate) })),
      availabilityWindows: availability.map((w) => ({ from: dateKey(w.dateFrom), to: dateKey(w.dateTo), notes: w.notes })),
      audit,
    },
  });
}));

/**
 * Upcoming places this worker could be booked onto, for "Book onto a shift"
 * on their page (the old desktop tool's open jobs). Booking still goes through
 * POST /bookings/:id/assignments, so every warning and block applies.
 */
r.get('/workers/:id/open-shifts', handle(async (req, res) => {
  const worker = await prisma.user.findFirst({ where: { AND: [WORKER_WHERE, { id: req.params.id }] }, select: { id: true } });
  if (!worker) fail(404, 'Worker not found');
  const bookings = await prisma.opsBooking.findMany({
    where: { eventDate: { gte: dateOnly(londonDateKey(new Date())) }, status: { in: ['DRAFT', 'QUOTED', 'CONFIRMED', 'STAFFING'] } },
    orderBy: [{ eventDate: 'asc' }, { startTime: 'asc' }],
    take: 200,
    select: {
      id: true, reference: true, eventDate: true, startTime: true, expectedFinish: true, venue: true, eventType: true, status: true,
      client: { select: { companyName: true } },
      requirements: { orderBy: { createdAt: 'asc' }, select: { id: true, role: true, quantity: true, clientChargeRate: true, workerPayRate: true } },
      assignments: { select: { requirementId: true, staffId: true, status: true } },
    },
  });
  const filling = new Set(['PENDING', 'CONFIRMED', 'COMPLETED']);
  const shifts = bookings.flatMap((b) => b.requirements.flatMap((r) => {
    const on = b.assignments.filter((a) => a.requirementId === r.id && filling.has(a.status));
    if (on.some((a) => a.staffId === worker.id)) return [];
    const unfilled = r.quantity - on.length;
    if (unfilled <= 0) return [];
    return [{
      bookingId: b.id, reference: b.reference, eventDate: dateKey(b.eventDate), startTime: b.startTime, expectedFinish: b.expectedFinish,
      client: b.client.companyName, venue: b.venue, eventType: b.eventType, status: b.status,
      requirementId: r.id, role: r.role, unfilled, workerPayRate: Number(r.workerPayRate), clientChargeRate: Number(r.clientChargeRate),
    }];
  })).slice(0, 60);
  res.json({ ok: true, data: shifts });
}));

const PENSION = ['NOT_ASSESSED', 'NOT_ELIGIBLE_CURRENTLY', 'ELIGIBLE', 'ENROLLED', 'OPTED_IN', 'OPTED_OUT', 'ENTITLED_WORKER', 'POSTPONED', 'REVIEW_REQUIRED'] as const;

const updateWorker = z.object({
  /** Their name and login email, kept in step on the linked applicant record. */
  firstName: z.string().trim().min(1, 'First name is required.').max(80).optional(),
  lastName: z.string().trim().min(1, 'Last name is required.').max(80).optional(),
  email: z.string().trim().toLowerCase().email('That email address does not look right.').max(255).optional(),
  phone: optionalText(40),
  dateOfBirth: ymd.nullable().optional(),
  activeStatus: z.enum(['ACTIVE', 'INACTIVE', 'LEFT']).optional(),
  roles: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  qualifications: z.array(z.string().trim().min(1).max(120)).max(30).optional(),
  experienceNotes: optionalText(2000),
  internalNotes: optionalText(2000),
  internalRating: z.number().int().min(1).max(5).nullable().optional(),
  availabilityNotes: optionalText(1000),
  /** The usual pay rate, filled in when they are booked onto a shift. */
  defaultPayRate: money.nullable().optional(),
  emergencyContactName: optionalText(120),
  emergencyContactPhone: optionalText(40),
  payrollStatus: z.enum(['NOT_ADDED', 'PENDING', 'ACTIVE', 'LEAVER']).optional(),
  payrollExternalReference: optionalText(120),
  pensionStatus: z.enum(PENSION).optional(),
  pensionNotes: optionalText(1000),
  /** Required when recording OPTED_OUT: where the worker's own opt-out came from. */
  optOutEvidence: optionalText(500),
});

/**
 * The audit log records that these changed and who changed them, not the
 * values: it is kept long and read widely, and the record holds the details.
 */
const PERSONAL_FIELDS = ['email', 'phone', 'dateOfBirth', 'emergencyContactName', 'emergencyContactPhone', 'internalNotes', 'experienceNotes', 'payrollExternalReference', 'pensionNotes'];
function redactPersonal(values: Record<string, unknown>) {
  for (const key of PERSONAL_FIELDS) {
    if (key in values) values[key] = values[key] == null || values[key] === '' ? null : '(recorded)';
  }
}

r.patch('/workers/:id', handle(async (req, res) => {
  const body = updateWorker.parse(req.body);
  const actor = actorOf(req);
  const user = await prisma.user.findFirst({
    where: { AND: [WORKER_WHERE, { id: req.params.id }] },
    include: { workerProfile: true, applicant: { select: { id: true, dateOfBirth: true } } },
  });
  if (!user) fail(404, 'Worker not found');

  const { firstName, lastName, email, phone, dateOfBirth, optOutEvidence, ...profileFields } = body;
  const before = user.workerProfile;
  const emailChanged = email !== undefined && email !== user.email.toLowerCase();
  if (emailChanged) {
    const [otherUser, otherApplicant] = await Promise.all([
      prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' }, id: { not: user.id } }, select: { id: true } }),
      prisma.applicant.findFirst({ where: { email: { equals: email, mode: 'insensitive' }, id: { not: user.applicant?.id ?? '' } }, select: { id: true } }),
    ]);
    if (otherUser || otherApplicant) fail(409, 'Another account already uses that email address.');
  }

  if (profileFields.pensionStatus === 'OPTED_OUT' && before?.pensionStatus !== 'OPTED_OUT' && !optOutEvidence) {
    fail(400, "Recording an opt-out needs the evidence: the worker's own opt-out notice as received by the pension provider. VERGO Ops never opts anyone out.");
  }
  if (body.payrollExternalReference && /^[A-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]$/i.test(body.payrollExternalReference)) {
    fail(400, 'That looks like a National Insurance number. Store the payroll provider\'s employee reference instead.');
  }

  await prisma.$transaction(async (tx) => {
    const profileData: any = { ...profileFields };
    if (profileFields.pensionStatus && profileFields.pensionStatus !== before?.pensionStatus) {
      profileData.pensionLastAssessedAt = new Date();
      if (optOutEvidence) {
        profileData.pensionNotes = [before?.pensionNotes, `Opt-out evidence (${londonDateKey(new Date())}, ${actor}): ${optOutEvidence}`].filter(Boolean).join('\n');
      }
    }
    await ensureWorkerProfile(tx, user.id);
    const after = await tx.workerProfile.update({ where: { userId: user.id }, data: profileData });

    const changes = diff((before ?? {}) as Record<string, unknown>, profileData);
    const identity: { firstName?: string; lastName?: string; email?: string; loginLinkHash?: null; loginLinkExp?: null } = {};
    if (firstName !== undefined && firstName !== user.firstName) { identity.firstName = firstName; changes.oldValue.firstName = user.firstName; changes.newValue.firstName = firstName; }
    if (lastName !== undefined && lastName !== user.lastName) { identity.lastName = lastName; changes.oldValue.lastName = user.lastName; changes.newValue.lastName = lastName; }
    if (emailChanged) {
      // A login link already sent went to the old address; it stops working.
      Object.assign(identity, { email, loginLinkHash: null, loginLinkExp: null });
      changes.oldValue.email = user.email; changes.newValue.email = email;
    }
    if (Object.keys(identity).length) {
      await tx.user.update({ where: { id: user.id }, data: identity });
      if (user.applicant) {
        const { loginLinkHash: _h, loginLinkExp: _e, ...applicantData } = identity;
        await tx.applicant.update({ where: { id: user.applicant.id }, data: applicantData });
      }
    }
    if (phone !== undefined && phone !== user.phone) {
      await tx.user.update({ where: { id: user.id }, data: { phone } });
      changes.oldValue.phone = user.phone; changes.newValue.phone = phone;
    }
    const prevDob = user.applicant?.dateOfBirth ? dateKey(user.applicant.dateOfBirth) : null;
    if (dateOfBirth !== undefined && dateOfBirth !== prevDob) {
      const applicantId = await ensureApplicant(user.id, tx);
      await tx.applicant.update({ where: { id: applicantId }, data: { dateOfBirth: dateOfBirth ? dateOnly(dateOfBirth) : null } });
      changes.oldValue.dateOfBirth = prevDob; changes.newValue.dateOfBirth = dateOfBirth;
    }
    redactPersonal(changes.oldValue);
    redactPersonal(changes.newValue);
    // Margins read User.pensionEnrolled; keep it in step with the recorded status.
    if (profileFields.pensionStatus) {
      const enrolled = profileFields.pensionStatus === 'ENROLLED' || profileFields.pensionStatus === 'OPTED_IN';
      await tx.user.update({ where: { id: user.id }, data: { pensionEnrolled: enrolled } });
    }

    if (Object.keys(changes.newValue).length) {
      const action = profileFields.pensionStatus && profileFields.pensionStatus !== before?.pensionStatus
        ? 'PENSION_STATUS_CHANGED'
        : profileFields.payrollStatus && profileFields.payrollStatus !== before?.payrollStatus ? 'PAYROLL_STATUS_CHANGED' : 'WORKER_UPDATED';
      await writeAudit(actor, {
        action, entityType: 'Worker', entityId: user.id, oldValue: changes.oldValue, newValue: changes.newValue,
        reason: optOutEvidence ?? null,
      }, tx);
    }
    return after;
  });

  res.json({ ok: true, data: await loadWorker(user.id) });
}));

// ── Staff login ───────────────────────────────────────────────────────────
//
// A one-time link to a staff member's profile on the website: it signs them
// in once they choose a password, and one who already has a password may keep
// it. Admin makes it from the worker's page in Ops, or from any staff login by
// typing the address (Ops > Workers, People > Staff: public/js/admin-login-link.js).
// It is emailed, or handed back to copy and pass on by WhatsApp, text or the
// admin's own email; a link already made can then be emailed too. Making a new
// one replaces the old, so only the newest works.

const sendChoice = z.enum(['email', 'copy']);
const loginInviteBody = z.object({ send: sendChoice.default('email') });
const loginEmail = z.string().trim().toLowerCase().email().max(200);
const loginUserId = z.string().trim().min(1).max(64);
const loginLinkBody = z.object({ email: loginEmail.optional(), userId: loginUserId.optional(), send: sendChoice })
  .refine((b) => Boolean(b.email || b.userId), { message: 'Type the email address they log in with.', path: ['email'] });
const loginLinkSendBody = z.object({ userId: loginUserId, token: z.string().regex(/^[a-f0-9]{64}$/) });

const LOGIN_USER_SELECT = {
  id: true, email: true, firstName: true, lastName: true, userType: true,
  passwordHash: true, mustChangePassword: true, lastLoginAt: true,
  resetToken: true, resetTokenExp: true, staffTier: true,
  workerProfile: { select: { userId: true } },
} as const;

type LoginUser = NonNullable<Awaited<ReturnType<typeof findLoginUser>>>;

/** A staff login (never a client's), by id or by the address they log in with (stored lower case). */
function findLoginUser(where: { id: string } | { email: string }) {
  return prisma.user.findFirst({ where: { ...where, userType: 'JOB_SEEKER' }, select: LOGIN_USER_SELECT });
}

function isWorker(user: LoginUser) {
  return Boolean(user.workerProfile) || user.staffTier != null;
}

/** Who the link is for, as the admin's screens show it. */
function loginPerson(user: LoginUser) {
  return {
    userId: user.id,
    name: `${user.firstName} ${user.lastName}`.trim(),
    firstName: user.firstName,
    sentTo: user.email,
    hasPassword: hasOwnPassword(user),
    isWorker: isWorker(user),
  };
}

/** Makes a fresh link (any earlier one stops working), then emails it or hands it back. */
async function makeLoginLink(actor: string, user: LoginUser, send: 'email' | 'copy') {
  const link = await issueSetPasswordLink(user.id);
  const sent = send === 'email'
    ? await sendStaffLoginInviteEmail({ to: user.email, name: user.firstName, url: link.url, expiresAt: link.expiresAt, userId: user.id, hasPassword: hasOwnPassword(user) })
    : null;
  await writeAudit(actor, {
    action: send === 'email' ? 'STAFF_LOGIN_INVITE_SENT' : 'STAFF_LOGIN_LINK_COPIED',
    entityType: isWorker(user) ? 'Worker' : 'User', entityId: user.id,
    newValue: { emailSent: Boolean(sent?.success), expiresAt: link.expiresAt.toISOString() },
  });
  // The link is live either way. Asked to copy it, or if the email failed,
  // hand it to the admin to pass on; otherwise it stays in the inbox only.
  return {
    ...loginPerson(user),
    emailSent: Boolean(sent?.success),
    expiresAt: link.expiresAt.toISOString(),
    ...(sent?.success ? {} : { path: link.path }),
    ...(sent && !sent.success ? { emailError: sent.error || 'unknown error' } : {}),
  };
}

r.post('/workers/:id/login-invite', handle(async (req, res) => {
  const { send } = loginInviteBody.parse(req.body ?? {});
  const worker = await loadWorker(req.params.id);
  if (!worker) fail(404, 'Worker not found');
  const user = await prisma.user.findUnique({ where: { id: worker.id }, select: LOGIN_USER_SELECT });
  if (!user?.email || !/@/.test(user.email)) fail(400, 'This worker has no email address to sign in with. Add one first.');
  res.json({ ok: true, data: await makeLoginLink(actorOf(req), user, send) });
}));

/**
 * The same for any staff login: by the address they log in with (typed by the
 * admin), or by the account behind a People > Staff row.
 */
r.post('/login-links', handle(async (req, res) => {
  const { email, userId, send } = loginLinkBody.parse(req.body ?? {});
  const user = await findLoginUser(userId ? { id: userId } : { email: email! });
  if (!user) fail(404, 'No staff login uses that email address.', { code: 'NO_LOGIN' });
  res.json({ ok: true, data: await makeLoginLink(actorOf(req), user, send) });
}));

/**
 * Emails a link the admin has already made, so the one they copied keeps
 * working: only while it is still that login's newest, unused link. It goes
 * to the address the login belongs to, never one typed here.
 */
r.post('/login-links/send', handle(async (req, res) => {
  const { userId, token } = loginLinkSendBody.parse(req.body ?? {});
  const user = await findLoginUser({ id: userId });
  const live = user && user.resetToken === hashResetToken(token) && user.resetTokenExp && user.resetTokenExp > new Date();
  if (!user || !live) fail(409, 'That link has been used, replaced by a newer one, or has expired. Make a new one.', { code: 'LINK_GONE' });
  const expiresAt = user.resetTokenExp!;
  const sent = await sendStaffLoginInviteEmail({ to: user.email, name: user.firstName, url: setPasswordUrl(token, 'invite'), expiresAt, userId: user.id, hasPassword: hasOwnPassword(user) });
  await writeAudit(actorOf(req), {
    action: 'STAFF_LOGIN_INVITE_SENT', entityType: isWorker(user) ? 'Worker' : 'User', entityId: user.id,
    newValue: { emailSent: sent.success, expiresAt: expiresAt.toISOString(), linkAlreadyMade: true },
  });
  res.json({
    ok: true,
    data: { ...loginPerson(user), emailSent: sent.success, expiresAt: expiresAt.toISOString(), ...(sent.success ? {} : { emailError: sent.error || 'unknown error' }) },
  });
}));

const overrideBody = z.object({ active: z.boolean(), reason: optionalText(500) });

r.post('/workers/:id/ready-override', handle(async (req, res) => {
  const body = overrideBody.parse(req.body);
  const actor = actorOf(req);
  const worker = await loadWorker(req.params.id);
  if (!worker) fail(404, 'Worker not found');
  if (body.active && (!body.reason || body.reason.length < 10)) {
    fail(400, 'An override needs a reason of at least 10 characters.');
  }
  await prisma.$transaction(async (tx) => {
    await ensureWorkerProfile(tx, worker.id);
    await tx.workerProfile.update({
      where: { userId: worker.id },
      data: { readyOverride: body.active, readyOverrideReason: body.active ? body.reason ?? null : null, readyOverrideBy: actor, readyOverrideAt: new Date() },
    });
    await writeAudit(actor, {
      action: body.active ? 'READY_OVERRIDE_SET' : 'READY_OVERRIDE_CLEARED',
      entityType: 'Worker', entityId: worker.id,
      oldValue: worker.readyOverride, newValue: { active: body.active, missing: worker.readiness.missing },
      reason: body.reason ?? null,
    }, tx);
  });
  res.json({ ok: true, data: await loadWorker(worker.id) });
}));

// ── Right to work ─────────────────────────────────────────────────────────

const blockBody = z.object({ blocked: z.boolean(), reason: optionalText(500) });

r.post('/workers/:id/rtw-block', handle(async (req, res) => {
  const body = blockBody.parse(req.body);
  const actor = actorOf(req);
  const worker = await loadWorker(req.params.id);
  if (!worker) fail(404, 'Worker not found');
  if (body.blocked && !body.reason) fail(400, 'Say why the worker is blocked.');
  await prisma.$transaction(async (tx) => {
    await ensureWorkerProfile(tx, worker.id);
    await tx.workerProfile.update({
      where: { userId: worker.id },
      data: { rtwBlocked: body.blocked, rtwBlockedReason: body.blocked ? body.reason ?? null : null },
    });
    await writeAudit(actor, {
      action: 'RTW_STATUS_CHANGED', entityType: 'Worker', entityId: worker.id,
      oldValue: { status: worker.rtw.status }, newValue: { blocked: body.blocked }, reason: body.reason ?? null,
    }, tx);
  });
  res.json({ ok: true, data: await loadWorker(worker.id) });
}));

const rtwCheckBody = z.object({
  method: z.enum(['SHARE_CODE', 'DOCUMENT', 'IDSP']),
  performedOn: ymd,
  performedBy: z.string().trim().min(2).max(100),
  outcome: z.enum(['PENDING', 'PASS', 'FAIL']),
  validUntil: ymd.nullable().optional(),
  followUpDue: ymd.nullable().optional(),
  documentType: optionalText(120),
  evidenceReference: optionalText(120),
  notes: optionalText(1000),
  prescribedCheckConfirmed: z.boolean(),
});

r.post('/workers/:id/rtw-checks', handle(async (req, res) => {
  const body = rtwCheckBody.parse(req.body);
  const actor = actorOf(req);
  const worker = await loadWorker(req.params.id);
  if (!worker) fail(404, 'Worker not found');

  if (body.outcome === 'PASS' && !body.prescribedCheckConfirmed) {
    fail(400, 'A pass can only be recorded once you confirm the prescribed check was actually performed. Uploading or holding a document is not the check.');
  }
  const identity = body.evidenceReference ? identityNumberIn(body.evidenceReference) : null;
  if (identity) {
    fail(400, `That looks like a ${identity}. Do not store it; record where the evidence is kept (e.g. "Profile PDF in RTW folder, 2026-10-03").`);
  }
  const today = londonDateKey(new Date());
  if (body.performedOn > today) fail(400, 'The check date cannot be in the future.');
  if (body.outcome === 'PASS' && body.validUntil && body.validUntil <= today) {
    fail(400, 'Valid-until is in the past; a pass cannot be recorded against expired permission.');
  }
  if (body.validUntil && !body.followUpDue && body.outcome === 'PASS') {
    fail(400, 'Time-limited permission needs a follow-up date before it expires.');
  }

  await prisma.$transaction(async (tx) => {
    const applicantId = await ensureApplicant(worker.id, tx);
    const check = await tx.rightToWorkCheck.create({
      data: {
        applicantId,
        method: body.method,
        outcome: body.outcome,
        documentType: body.documentType ?? null,
        reference: body.evidenceReference ?? null,
        expiresAt: body.validUntil ? dateOnly(body.validUntil) : null,
        followUpDue: body.followUpDue ? dateOnly(body.followUpDue) : null,
        checkedAt: dateOnly(body.performedOn),
        checkedBy: actor,
        performedBy: body.performedBy,
        prescribedCheckConfirmed: body.prescribedCheckConfirmed,
        notes: body.notes ?? null,
      },
    });
    await writeAudit(actor, {
      action: 'RTW_CHECK_RECORDED', entityType: 'Worker', entityId: worker.id,
      oldValue: { status: worker.rtw.status, expiresAt: worker.rtw.expiresAt },
      newValue: { checkId: check.id, method: body.method, outcome: body.outcome, validUntil: body.validUntil ?? null, performedBy: body.performedBy, confirmed: body.prescribedCheckConfirmed },
    }, tx);
  });
  res.status(201).json({ ok: true, data: await loadWorker(worker.id) });
}));

export default r;
