/**
 * Who a job is for: everyone on the job board, or only the staff the office
 * picks (Job.inviteOnly, one JobInvite each). Used by Admin > Jobs both in the
 * job form itself (POST and PATCH /api/v1/jobs with `audience`) and in the
 * "Who sees it" window (/api/v1/admin/matching/:jobId/audience), so the two
 * can never disagree about what picking someone does.
 *
 * Picking someone invites them (PENDING); the app lists it under their
 * invites and the website shows it on their job board. Unpicking takes back an
 * invite they have not answered yet; answered ones stay as a record.
 * See lib/jobVisibility.ts for how the lists and pages honour it.
 */

import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { authLogger } from '../services/logger';
import { sendJobInviteEmail } from '../services/email';

export const audienceBody = z.object({
  inviteOnly: z.boolean(),
  userIds: z.array(z.string().min(1).max(50)).max(500),
  /** Email anyone newly picked, while the job is open (or waiting for approval). */
  notify: z.boolean().optional(),
  note: z.string().trim().max(500).optional(),
});
export type AudienceInput = z.infer<typeof audienceBody>;

export const NEED_SOMEONE = 'Pick at least one person, or show the job to everyone.';

export const audienceFilters = z.object({
  search: z.string().trim().max(100).optional(),
  role: z.string().trim().max(100).optional(),
  area: z.string().trim().max(10).optional(),
  status: z.enum(['AVAILABLE', 'LIMITED', 'UNAVAILABLE', 'ANY']).optional(),
  freeOnDay: z.enum(['1', 'true']).optional(),
  minRating: z.coerce.number().int().min(1).max(5).optional(),
});
export type AudienceFilters = z.infer<typeof audienceFilters>;

/**
 * Active staff to pick from, filtered, with the roles to filter by. With a
 * date, each person says whether they marked themselves free that day.
 */
export async function audienceStaff(q: AudienceFilters, eventDate: Date | null, invited = new Map<string, string>()) {
  const where: Prisma.UserWhereInput = { workerProfile: { activeStatus: 'ACTIVE' } };
  const and: Prisma.UserWhereInput[] = [];
  if (q.search) {
    and.push({ OR: [
      { firstName: { contains: q.search, mode: 'insensitive' } },
      { lastName: { contains: q.search, mode: 'insensitive' } },
      { email: { contains: q.search, mode: 'insensitive' } },
    ] });
  }
  if (q.role) and.push({ workerProfile: { roles: { has: q.role } } });
  if (q.area) and.push({ applicant: { postcode: { startsWith: q.area.toUpperCase().replace(/\s+/g, ''), mode: 'insensitive' } } });
  if (q.status && q.status !== 'ANY') and.push({ availabilityStatus: q.status });
  if (q.minRating) and.push({ workerProfile: { internalRating: { gte: q.minRating } } });
  if (q.freeOnDay && eventDate) and.push({ availability: { some: { dateFrom: { lte: eventDate }, dateTo: { gte: eventDate } } } });
  if (and.length) where.AND = and;

  const [people, roleRows] = await Promise.all([
    prisma.user.findMany({
      where,
      select: {
        id: true, firstName: true, lastName: true, email: true, availabilityStatus: true,
        applicant: { select: { postcode: true } },
        workerProfile: { select: { roles: true, internalRating: true } },
        ...(eventDate ? { availability: { where: { dateFrom: { lte: eventDate }, dateTo: { gte: eventDate } }, select: { id: true }, take: 1 } } : {}),
      },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      take: 300,
    }),
    prisma.workerProfile.findMany({ where: { activeStatus: 'ACTIVE' }, select: { roles: true } }),
  ]);
  return {
    roles: [...new Set(roleRows.flatMap((w) => w.roles))].sort(),
    staff: people.map((p: any) => ({
      id: p.id,
      name: `${p.firstName} ${p.lastName}`.trim(),
      email: p.email,
      roles: p.workerProfile?.roles ?? [],
      postcode: p.applicant?.postcode ?? null,
      availabilityStatus: p.availabilityStatus,
      rating: p.workerProfile?.internalRating ?? null,
      freeOnDay: eventDate ? (p.availability?.length ?? 0) > 0 : null,
      invite: invited.get(p.id) ?? null,
    })),
  };
}

/**
 * Set who sees a job, invite the newly picked and, when asked, email them.
 * The caller checks the job exists; an empty pick with inviteOnly is refused
 * there too (NEED_SOMEONE), so a job is never left visible to nobody.
 */
export async function setJobAudience(jobId: string, body: AudienceInput, admin: string) {
  const job = await prisma.job.findUniqueOrThrow({
    where: { id: jobId },
    select: { id: true, title: true, status: true, eventDate: true, location: true, shiftStart: true, shiftEnd: true, role: { select: { name: true } }, invites: { select: { id: true, userId: true, status: true } } },
  });

  const wanted = new Set(body.userIds);
  const have = new Set(job.invites.map((i) => i.userId));
  const toAdd = [...wanted].filter((id) => !have.has(id));
  const toRemove = job.invites.filter((i) => !wanted.has(i.userId) && i.status === 'PENDING').map((i) => i.id);

  const workers = toAdd.length
    ? await prisma.user.findMany({ where: { id: { in: toAdd }, workerProfile: { activeStatus: 'ACTIVE' } }, select: { id: true, email: true, firstName: true } })
    : [];

  const created = await prisma.$transaction(async (tx) => {
    await tx.job.update({ where: { id: job.id }, data: { inviteOnly: body.inviteOnly } });
    if (toRemove.length) await tx.jobInvite.deleteMany({ where: { id: { in: toRemove } } });
    const out: Array<{ id: string; userId: string }> = [];
    for (const w of workers) {
      out.push(await tx.jobInvite.create({ data: { jobId: job.id, userId: w.id, status: 'PENDING', adminNote: body.note ?? null }, select: { id: true, userId: true } }));
    }
    return out;
  });

  let emailed = 0;
  if (body.notify && ['OPEN', 'PENDING'].includes(job.status)) {
    for (const inv of created) {
      const w = workers.find((x) => x.id === inv.userId);
      if (!w?.email) continue;
      try {
        await sendJobInviteEmail({
          to: w.email, workerName: w.firstName, jobTitle: job.title, roleName: job.role.name, eventDate: job.eventDate,
          location: job.location, shiftStart: job.shiftStart ?? undefined, shiftEnd: job.shiftEnd ?? undefined,
          adminNote: body.note, inviteId: inv.id,
        });
        emailed += 1;
      } catch (err) {
        authLogger.warn({ err, inviteId: inv.id }, 'Failed to send job invite email');
      }
    }
  }

  authLogger.info(
    { action: 'job_audience_set', admin, jobId: job.id, inviteOnly: body.inviteOnly, added: created.length, removed: toRemove.length, emailed },
    'Admin set who can see a job'
  );
  return { inviteOnly: body.inviteOnly, added: created.length, removed: toRemove.length, emailed, invited: wanted.size };
}
