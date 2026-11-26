/**
 * Who can see a job. A job is for everyone unless the office marks it
 * "selected staff only" (Job.inviteOnly); then only the staff invited to it
 * (JobInvite) see it on the job board, open it, or apply.
 *
 * Every list, page and application route that shows staff an open job goes
 * through these, so a selected-staff job never leaks onto a public list.
 */
import type { Prisma } from '@prisma/client';

/** Prisma filter: the jobs this person may see. No user: public jobs only. */
export function jobsVisibleTo(userId?: string | null): Prisma.JobWhereInput {
  return userId
    ? { OR: [{ inviteOnly: false }, { invites: { some: { userId } } }] }
    : { inviteOnly: false };
}

/** Midnight UTC of today's London date: how calendar dates on a job are stored. */
function londonToday(now: Date): Date {
  return new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(now)}T00:00:00.000Z`);
}

/**
 * Prisma filter: jobs that are not over. A job is over once its last day
 * (eventEndDate, else eventDate) is before today in London, or its closing
 * date has passed. A job with no dates stays listed. Status alone is not
 * enough: nobody closes a job by hand the day after the event, so a finished
 * job would otherwise stay on the board asking people to apply.
 */
export function jobsNotOver(now = new Date()): Prisma.JobWhereInput {
  const today = londonToday(now);
  return {
    AND: [
      { OR: [{ eventEndDate: { gte: today } }, { eventEndDate: null, eventDate: { gte: today } }, { eventEndDate: null, eventDate: null }] },
      { OR: [{ closingDate: null }, { closingDate: { gte: today } }] },
    ],
  };
}

/** For a job already loaded: is it over (see jobsNotOver)? */
export function isJobOver(job: { eventDate: Date | null; eventEndDate: Date | null; closingDate: Date | null }, now = new Date()): boolean {
  const today = londonToday(now).getTime();
  const last = job.eventEndDate ?? job.eventDate;
  if (last && last.getTime() < today) return true;
  return job.closingDate != null && job.closingDate.getTime() < today;
}

/** For a job already loaded: may this person see it? */
export function canSeeJob(job: { inviteOnly: boolean; invites?: Array<{ userId: string }> }, userId?: string | null): boolean {
  if (!job.inviteOnly) return true;
  return !!userId && !!job.invites?.some((i) => i.userId === userId);
}
