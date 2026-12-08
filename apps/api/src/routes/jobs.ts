import { Router, type NextFunction, type Request, type Response } from "express";
import { jobsVisibleTo, jobsNotOver } from "../lib/jobVisibility";
import { audienceBody, setJobAudience, NEED_SOMEONE } from "../lib/jobAudience";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { adminAuth } from "../middleware/adminAuth";
import { optionalUser } from "../middleware/userAuth";
import { crewSizeFromDays, toDayKey } from "../lib/jobDays";
import {
  JobStaffingError,
  assignStaffToDay,
  ensureJobDays,
  getJobCandidates,
  getJobDays,
  refitJobDaysToRange,
  replaceJobDays,
  unassignStaffFromDay,
} from "../services/jobStaffing";
import {
  sendJobApprovalEmail,
  sendJobRejectionEmail,
  sendJobSubmissionNotification,
} from "../services/email";
import {
  AppJobError,
  addPersonToAppJob,
  getLinkedCrewDays,
  removePersonFromAppJob,
  setAppJobHeadcounts,
  syncAppJobsQuietly,
} from "../scheduling/appJobs";
import {
  OpsAppJobError,
  addWorkerToOpsJob,
  getOpsCrewDays,
  removeWorkerFromOpsJob,
  setOpsJobHeadcounts,
  syncOpsAppJobsQuietly,
} from "../ops/appJobs";

const r = Router();

/// What VERGO Scheduling owns on a job it is linked to. Admin edits to these
/// are dropped: they are changed on the board and follow from there.
const SCHEDULING_FIELDS = [
  "title", "venue", "companyName", "eventDate", "eventEndDate",
  "shiftStart", "shiftEnd", "staffNeeded", "days",
] as const;

/// What Ops owns on a listing posted from an Ops booking (ops/appJobs.ts):
/// the same, bar the title (written here), plus the pay, which is the role's
/// pay rate in Ops so the app never promises a different one.
const OPS_FIELDS = [
  "venue", "companyName", "eventDate", "eventEndDate",
  "shiftStart", "shiftEnd", "staffNeeded", "days", "payRate", "payType", "type",
] as const;

const submitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many job submissions. Please try again later." },
});

// ============================================
// VALIDATION SCHEMAS
// ============================================
const createJobSchema = z.object({
  title: z.string().min(3).max(200).trim(),
  description: z.string().min(10).max(5000).trim(),
  requirements: z.string().max(2000).trim().nullable().optional(),
  type: z.enum(["INTERNAL", "EXTERNAL"]).default("INTERNAL"),
  status: z.enum(["DRAFT", "OPEN", "FILLED", "CLOSED"]).default("DRAFT"),
  location: z.string().min(2).max(200).trim(),
  venue: z.string().max(200).trim().nullable().optional(),
  payRate: z.number().positive().max(1000).nullable().optional(),
  payType: z.enum(["HOURLY", "DAILY", "FIXED"]).default("HOURLY"),
  eventDate: z.string().nullable().optional(), // ISO date string
  eventEndDate: z.string().nullable().optional(),
  shiftStart: z.string().max(10).trim().nullable().optional(), // "18:00"
  shiftEnd: z.string().max(10).trim().nullable().optional(),
  staffNeeded: z.number().int().min(1).max(100).default(1),
  /// Optional per-day staffing plan. Omit it and the days are derived from the
  /// event date range at the job's overall headcount.
  days: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD"),
        staffNeeded: z.number().int().min(1).max(100),
      })
    )
    .max(366)
    .optional(),
  companyName: z.string().max(200).trim().nullable().optional(), // For external jobs
  externalUrl: z.string().url().max(500).trim().nullable().optional(),
  closingDate: z.string().nullable().optional(),
  roleId: z.string().min(1),
  /// Who sees it, set in the same save: everyone, or only the staff picked (lib/jobAudience.ts).
  audience: audienceBody.optional()
});

// No defaults on an edit: partial() keeps .default() on zod 4, so a PATCH that
// left out status, type, pay type or headcount quietly reset them (a job back
// to a draft). Same fix as the client app's edit (mobileClient.ts).
const updateJobSchema = createJobSchema.omit({ type: true, status: true, payType: true, staffNeeded: true }).partial().extend({
  type: z.enum(["INTERNAL", "EXTERNAL"]).optional(),
  status: z.enum(["DRAFT", "OPEN", "FILLED", "CLOSED"]).optional(),
  payType: z.enum(["HOURLY", "DAILY", "FIXED"]).optional(),
  staffNeeded: z.number().int().min(1).max(100).optional(),
});

const optionalTrimmedString = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((value) => {
    if (typeof value !== "string") return value;
    const trimmed = value.trim();
    return trimmed === "" ? undefined : trimmed;
  }, schema.optional());

const submitJobSchema = z.object({
  companyName: z.string().min(2).max(200).trim(),
  posterEmail: z.string().email().max(255).trim(),
  title: z.string().min(3).max(200).trim(),
  roleId: z.string().min(1),
  location: z.string().min(2).max(200).trim(),
  description: z.string().min(20).max(5000).trim(),
  payRateMin: z.number().positive().max(1000).optional(),
  payRateMax: z.number().positive().max(1000).optional(),
  payType: z.enum(["HOURLY", "DAILY", "FIXED"]).default("HOURLY"),
  applyEmail: optionalTrimmedString(z.string().email().max(255)),
  externalUrl: optionalTrimmedString(z.string().url().max(500)),
  website: z.preprocess((value) => value === "" ? undefined : value, z.string().max(200).optional()),
  confirm: z.literal(true, {
    error: "You must confirm the information is accurate",
  }),
}).superRefine((data, ctx) => {
  const hasApplyEmail = Boolean(data.applyEmail);
  const hasExternalUrl = Boolean(data.externalUrl);

  if (!hasApplyEmail && !hasExternalUrl) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["applyEmail"],
      message: "Provide an application email or external URL",
    });
  }

  if (hasApplyEmail && hasExternalUrl) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["externalUrl"],
      message: "Choose either an application email or an external URL",
    });
  }
});

const listJobsQuerySchema = z.object({
  status: z.enum(["PENDING", "DRAFT", "OPEN", "FILLED", "CLOSED"]).optional(),
  type: z.enum(["INTERNAL", "EXTERNAL"]).optional(),
  roleId: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

function isPendingExternalSubmission(job: { status: string }) {
  return job.status === "PENDING";
}

// ============================================
// PUBLIC: GET /api/v1/jobs - List open jobs
// ============================================
r.get("/", optionalUser, async (req, res, next) => {
  try {
    const query = listJobsQuerySchema.parse(req.query);
    const skip = (query.page - 1) * query.limit;
    
    // Public can only see OPEN jobs, and a selected-staff job only its invited staff.
    const where: any = { status: "OPEN", AND: [jobsVisibleTo(req.session?.isUser ? req.session.userId : null), jobsNotOver()] };
    
    if (query.type) where.type = query.type;
    if (query.roleId) where.roleId = query.roleId;
    
    const [jobs, total] = await Promise.all([
      prisma.job.findMany({
        where,
        orderBy: [
          { eventDate: "asc" },
          { createdAt: "desc" }
        ],
        skip,
        take: query.limit,
        include: {
          role: {
            select: { id: true, name: true }
          },
          _count: {
            select: { applications: true }
          }
        }
      }),
      prisma.job.count({ where })
    ]);
    
    // Shape response (hide sensitive fields)
    const shaped = jobs.map(job => ({
      id: job.id,
      title: job.title,
      description: job.description,
      requirements: job.requirements,
      type: job.type,
      location: job.location,
      venue: job.venue,
      payRate: job.payRate ? Number(job.payRate) : null,
      payType: job.payType,
      eventDate: job.eventDate,
      eventEndDate: job.eventEndDate,
      shiftStart: job.shiftStart,
      shiftEnd: job.shiftEnd,
      staffNeeded: job.staffNeeded,
      staffConfirmed: job.staffConfirmed,
      spotsLeft: job.staffNeeded - job.staffConfirmed,
      companyName: job.companyName,
      externalUrl: job.externalUrl,
      closingDate: job.closingDate,
      publishedAt: job.publishedAt,
      role: job.role,
      applicationCount: job._count.applications
    }));
    
    const payload = {
      jobs: shaped,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit)
      }
    };

    res.json({ ok: true, ...payload, data: payload });
    
  } catch (error) {
    next(error);
  }
});

// ============================================
// PUBLIC: GET /api/v1/jobs/roles - Get available roles
// ============================================
r.get("/meta/roles", optionalUser, async (req, res, next) => {
  try {
    const roles = await prisma.role.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true }
    });
    
    res.json({ ok: true, roles, data: roles });
  } catch (error) {
    next(error);
  }
});

// ============================================
// PUBLIC: GET /api/v1/jobs/:id - Get single job
// ============================================
r.get("/:id", optionalUser, async (req, res, next) => {
  try {
    const job = await prisma.job.findUnique({
      where: { id: req.params.id },
      include: {
        role: {
          select: { id: true, name: true }
        },
        _count: {
          select: { applications: true }
        }
      }
    });
    
    // A selected-staff job: only its invited staff (and the office) may open it.
    const viewer = req.session?.isUser ? req.session.userId : null;
    if (!job || (job.inviteOnly && !(req.session as any)?.isAdmin && !(viewer && await prisma.jobInvite.count({ where: { jobId: job.id, userId: viewer } })))) {
      return res.status(404).json({ error: "Job not found" });
    }
    
    // Only show if OPEN (unless admin - handled by different route)
    if (job.status !== "OPEN") {
      return res.status(404).json({ error: "Job not found" });
    }
    
    const payload = {
      id: job.id,
      title: job.title,
      description: job.description,
      requirements: job.requirements,
      type: job.type,
      status: job.status,
      location: job.location,
      venue: job.venue,
      payRate: job.payRate ? Number(job.payRate) : null,
      payType: job.payType,
      eventDate: job.eventDate,
      eventEndDate: job.eventEndDate,
      shiftStart: job.shiftStart,
      shiftEnd: job.shiftEnd,
      staffNeeded: job.staffNeeded,
      staffConfirmed: job.staffConfirmed,
      spotsLeft: job.staffNeeded - job.staffConfirmed,
      companyName: job.companyName,
      externalUrl: job.externalUrl,
      closingDate: job.closingDate,
      publishedAt: job.publishedAt,
      role: job.role,
      applicationCount: job._count.applications
    };

    res.json({ ok: true, ...payload, data: payload });

  } catch (error) {
    next(error);
  }
});

// ============================================
// ADMIN: GET /api/v1/jobs/admin/all - List ALL jobs (including drafts)
// ============================================
async function listAdminJobs(req: Request, res: Response, next: NextFunction) {
  try {
    const query = listJobsQuerySchema.parse(req.query);
    const skip = (query.page - 1) * query.limit;
    await syncAppJobsQuietly();
    await syncOpsAppJobsQuietly();
    
    const where: any = {};
    if (query.status) where.status = query.status;
    if (query.type) where.type = query.type;
    if (query.roleId) where.roleId = query.roleId;
    
    // Closest date first, the way the office works through them: jobs still to
    // come (or running now, through their last day) soonest first, then jobs
    // with no date yet, then past jobs, most recent first. Ordered in SQL so
    // each page is the right slice of that order, not a re-sort of one page.
    const startOfToday = new Date(`${toDayKey(new Date())}T00:00:00.000Z`);
    const filters = [Prisma.sql`TRUE`];
    if (query.status) filters.push(Prisma.sql`"status" = ${query.status}::"JobStatus"`);
    if (query.type) filters.push(Prisma.sql`"type" = ${query.type}::"JobType"`);
    if (query.roleId) filters.push(Prisma.sql`"roleId" = ${query.roleId}`);
    const ordered = await prisma.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Job"
      WHERE ${Prisma.join(filters, " AND ")}
      ORDER BY
        CASE WHEN COALESCE("eventEndDate", "eventDate") >= ${startOfToday} THEN 0
             WHEN "eventDate" IS NULL THEN 1
             ELSE 2 END,
        CASE WHEN COALESCE("eventEndDate", "eventDate") >= ${startOfToday} THEN "eventDate" END ASC,
        CASE WHEN COALESCE("eventEndDate", "eventDate") < ${startOfToday} THEN "eventDate" END DESC,
        "createdAt" DESC,
        "id"
      OFFSET ${skip} LIMIT ${query.limit}`;
    const position = new Map(ordered.map((row, i) => [row.id, i]));

    const [unordered, total] = await Promise.all([
      prisma.job.findMany({
        where: { id: { in: ordered.map((row) => row.id) } },
        include: {
          role: {
            select: { id: true, name: true }
          },
          _count: {
            select: { applications: true }
          },
          days: {
            select: { id: true, date: true, staffNeeded: true, _count: { select: { assignments: true } } },
            orderBy: { date: "asc" }
          },
          schedJobs: {
            where: { status: { not: "CANCELLED" } },
            select: { id: true, reference: true, date: true, _count: { select: { assignments: true } } },
            orderBy: { date: "asc" }
          },
          opsRequirements: {
            where: { opsBooking: { status: { not: "CANCELLED" } } },
            select: { opsBooking: { select: { id: true, reference: true, eventDate: true } } },
            orderBy: { opsBooking: { eventDate: "asc" } }
          }
        }
      }),
      prisma.job.count({ where })
    ]);
    const jobs = unordered.sort((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0));

    // The list only needs the shape of the roster, not the names on it: how
    // many day-slots exist and how many are filled, so the table can show
    // "11/14 staffed" without a request per job.
    const today = toDayKey(new Date());
    const shapedJobs = jobs.map(({ days, schedJobs, opsRequirements, ...job }) => {
      // Defensive: a job that predates per-day staffing, or a caller that
      // selected without the relation, must still shape rather than throw.
      const jobDays = days ?? [];
      const slots = jobDays.reduce((sum, day) => sum + day.staffNeeded, 0);
      // On a Scheduling job the crew is the board's, account or not.
      const filled = job.schedSynced
        ? schedJobs.reduce((sum, day) => sum + day._count.assignments, 0)
        : jobDays.reduce((sum, day) => sum + day._count.assignments, 0);
      return {
        ...job,
        staffing: {
          dayCount: jobDays.length,
          slots,
          filled,
          fullyStaffed: jobDays.length > 0 && filled >= slots,
          firstDate: jobDays.length > 0 ? toDayKey(jobDays[0].date) : null,
          lastDate: jobDays.length > 0 ? toDayKey(jobDays[jobDays.length - 1].date) : null
        },
        // Where to open it on the board: the next day to come, else the last.
        scheduling: job.schedSynced
          ? (() => {
              const next = schedJobs.find((s) => toDayKey(s.date) >= today) ?? schedJobs[schedJobs.length - 1];
              return { schedJobId: next?.id ?? null, reference: next?.reference ?? null, days: schedJobs.length };
            })()
          : null,
        // The Ops booking it follows: the next day to come, else the last.
        ops: job.opsSynced
          ? (() => {
              const linked = (opsRequirements ?? []).map((r) => r.opsBooking);
              const next = linked.find((b) => toDayKey(b.eventDate) >= today) ?? linked[linked.length - 1];
              return { bookingId: next?.id ?? null, reference: next?.reference ?? null, days: linked.length };
            })()
          : null
      };
    });
    
    const payload = {
      jobs: shapedJobs,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit)
      }
    };
    
    res.json({ ok: true, ...payload, data: payload });
    
  } catch (error) {
    next(error);
  }
}

r.get("/admin/all", adminAuth, listAdminJobs);

// Legacy alias used by older admin UI.
r.get("/admin/list", adminAuth, listAdminJobs);

// ============================================
// ADMIN: GET /api/v1/jobs/admin/:id - Get any job (including drafts)
// ============================================
r.get("/admin/:id", adminAuth, async (req, res, next) => {
  try {
    const job = await prisma.job.findUnique({
      where: { id: req.params.id },
      include: {
        role: true,
        applications: {
          include: {
            user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                phone: true
              }
            }
          },
          orderBy: { createdAt: "desc" }
        }
      }
    });
    
    if (!job) {
      return res.status(404).json({ error: "Job not found" });
    }
    
    res.json({ ok: true, job, data: job });
    
  } catch (error) {
    next(error);
  }
});

// ============================================
// ADMIN: per-day staffing for one job
//
// Mounted under /admin so the two-segment public GET /:id can't swallow them.
// ============================================
const daysBodySchema = z.object({
  days: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD"),
        staffNeeded: z.number().int().min(1).max(100),
      })
    )
    .max(366),
});

const assignBodySchema = z.object({ userId: z.string().min(1) });

async function findAdminJob(id: string) {
  return prisma.job.findUnique({
    where: { id },
    select: {
      id: true,
      title: true,
      status: true,
      staffNeeded: true,
      eventDate: true,
      eventEndDate: true,
      shiftStart: true,
      shiftEnd: true,
      schedSynced: true,
      opsSynced: true,
      payRate: true,
      payType: true,
    },
  });
}

function handleStaffingError(error: unknown, res: Response, next: NextFunction) {
  if (error instanceof JobStaffingError || error instanceof AppJobError || error instanceof OpsAppJobError) {
    return res.status(error.status).json({ error: error.message });
  }
  if (error instanceof z.ZodError) {
    return res.status(400).json({ error: "Invalid input", details: error.issues });
  }
  next(error);
}

// GET /api/v1/jobs/admin/:id/days - the day plan plus who can be rostered
r.get("/admin/:id/days", adminAuth, async (req, res, next) => {
  try {
    await syncAppJobsQuietly();
    await syncOpsAppJobsQuietly();
    const job = await findAdminJob(req.params.id);
    if (!job) return res.status(404).json({ error: "Job not found" });

    // A Scheduling job's crew is whoever is on its days there, account or not;
    // an Ops listing's is whoever holds a shift on its Ops booking.
    // Jobs created before per-day staffing have no days; seed them on first view.
    const days = job.schedSynced ? await getLinkedCrewDays(job.id)
      : job.opsSynced ? await getOpsCrewDays(job.id)
      : await ensureJobDays(job.id);
    const candidates = await getJobCandidates(job.id);

    const payload = { job, days, candidates };
    res.json({ ok: true, ...payload, data: payload });
  } catch (error) {
    handleStaffingError(error, res, next);
  }
});

// PUT /api/v1/jobs/admin/:id/days - replace the day plan wholesale
r.put("/admin/:id/days", adminAuth, async (req, res, next) => {
  try {
    const job = await findAdminJob(req.params.id);
    if (!job) return res.status(404).json({ error: "Job not found" });

    const body = daysBodySchema.parse(req.body);
    let days;
    if (job.schedSynced) {
      await setAppJobHeadcounts(job.id, body.days);
      days = await getLinkedCrewDays(job.id);
    } else if (job.opsSynced) {
      await setOpsJobHeadcounts(job.id, body.days, req.session.username || "admin");
      days = await getOpsCrewDays(job.id);
    } else {
      days = await replaceJobDays(job.id, body.days);
    }

    console.log(`[AUDIT] Job days updated | ID: ${job.id} | Admin: ${req.session.username} | Days: ${days.length}`);

    res.json({ ok: true, days, data: { days } });
  } catch (error) {
    handleStaffingError(error, res, next);
  }
});

/** The calendar date of one of a job's days, for the Scheduling side. */
async function dayKeyOf(jobId: string, dayId: string) {
  const day = await prisma.jobDay.findFirst({ where: { id: dayId, jobId }, select: { date: true } });
  if (!day) throw new JobStaffingError("Day not found on this job", 404);
  return toDayKey(day.date);
}

// POST /api/v1/jobs/admin/:id/days/:dayId/assignments - roster someone on
r.post("/admin/:id/days/:dayId/assignments", adminAuth, async (req, res, next) => {
  try {
    const body = assignBodySchema.parse(req.body);
    const job = await findAdminJob(req.params.id);
    if (!job) return res.status(404).json({ error: "Job not found" });

    let days;
    if (job.schedSynced) {
      await addPersonToAppJob(job.id, { userId: body.userId }, [await dayKeyOf(job.id, req.params.dayId)]);
      days = await getLinkedCrewDays(job.id);
    } else if (job.opsSynced) {
      // Onto the Ops booking, through every Ops check; refused, it says why.
      await addWorkerToOpsJob(job.id, body.userId, req.session.username || "admin", { dates: [await dayKeyOf(job.id, req.params.dayId)] });
      days = await getOpsCrewDays(job.id);
    } else {
      days = await assignStaffToDay(req.params.id, req.params.dayId, body.userId);
    }

    console.log(`[AUDIT] Job day assignment added | Job: ${req.params.id} | Day: ${req.params.dayId} | User: ${body.userId} | Admin: ${req.session.username}`);

    res.json({ ok: true, days, data: { days } });
  } catch (error) {
    handleStaffingError(error, res, next);
  }
});

// DELETE /api/v1/jobs/admin/:id/days/:dayId/assignments/:userId - take them off
r.delete("/admin/:id/days/:dayId/assignments/:userId", adminAuth, async (req, res, next) => {
  try {
    const job = await findAdminJob(req.params.id);
    if (!job) return res.status(404).json({ error: "Job not found" });

    let days;
    if (job.schedSynced) {
      await removePersonFromAppJob(job.id, { userId: req.params.userId }, [await dayKeyOf(job.id, req.params.dayId)]);
      days = await getLinkedCrewDays(job.id);
    } else if (job.opsSynced) {
      await removeWorkerFromOpsJob(job.id, req.params.userId, req.session.username || "admin", { dates: [await dayKeyOf(job.id, req.params.dayId)] });
      days = await getOpsCrewDays(job.id);
    } else {
      days = await unassignStaffFromDay(req.params.id, req.params.dayId, req.params.userId);
    }

    console.log(`[AUDIT] Job day assignment removed | Job: ${req.params.id} | Day: ${req.params.dayId} | User: ${req.params.userId} | Admin: ${req.session.username}`);

    res.json({ ok: true, days, data: { days } });
  } catch (error) {
    handleStaffingError(error, res, next);
  }
});

// ============================================
// ADMIN: people on a VERGO Scheduling job, by hand
//
// Anyone can go on: a worker account, someone already in Scheduling, or a
// name typed in (no account needed). Without dates it is every day to come.
// ============================================
const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD");
const rate = z.number().positive().max(1000).nullable().optional();
const addPersonSchema = z.union([
  z.object({ userId: z.string().min(1), hourlyRate: rate, dates: z.array(dayKey).max(366).optional() }),
  z.object({ staffId: z.string().min(1), hourlyRate: rate, dates: z.array(dayKey).max(366).optional() }),
  z.object({
    firstName: z.string().trim().min(1, "First name is required").max(100),
    lastName: z.string().trim().min(1, "Last name is required").max(100),
    email: z.string().trim().email().max(255).nullable().optional().or(z.literal("")),
    phone: z.string().trim().max(40).nullable().optional(),
    hourlyRate: rate,
    dates: z.array(dayKey).max(366).optional(),
  }),
]);

r.post("/admin/:id/people", adminAuth, async (req, res, next) => {
  try {
    const { dates, ...person } = addPersonSchema.parse(req.body);
    const result = await addPersonToAppJob(req.params.id, person, dates);
    const days = await getLinkedCrewDays(req.params.id);

    console.log(`[AUDIT] Person added to job | Job: ${req.params.id} | Staff: ${result.staffId} | Days: ${result.added} | Admin: ${req.session.username}`);

    res.json({ ok: true, ...result, days, data: { ...result, days } });
  } catch (error) {
    handleStaffingError(error, res, next);
  }
});

// DELETE /api/v1/jobs/admin/:id/people/:staffId[?date=YYYY-MM-DD]
r.delete("/admin/:id/people/:staffId", adminAuth, async (req, res, next) => {
  try {
    const date = typeof req.query.date === "string" ? dayKey.parse(req.query.date) : undefined;
    const result = await removePersonFromAppJob(req.params.id, { staffId: req.params.staffId }, date ? [date] : undefined);
    const days = await getLinkedCrewDays(req.params.id);

    console.log(`[AUDIT] Person removed from job | Job: ${req.params.id} | Staff: ${req.params.staffId} | Days: ${result.removed} | Admin: ${req.session.username}`);

    res.json({ ok: true, ...result, days, data: { ...result, days } });
  } catch (error) {
    handleStaffingError(error, res, next);
  }
});

// GET /api/v1/jobs/admin/people/search?q= - workers and Scheduling people to add
r.get("/admin/people/search", adminAuth, async (req, res, next) => {
  try {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (q.length < 2) return res.json({ ok: true, people: [], data: { people: [] } });
    const match = { contains: q, mode: "insensitive" as const };
    const [workers, staff] = await Promise.all([
      prisma.user.findMany({
        where: { userType: "JOB_SEEKER", OR: [{ firstName: match }, { lastName: match }, { email: match }] },
        select: { id: true, firstName: true, lastName: true, email: true, phone: true },
        take: 10,
      }),
      prisma.schedStaff.findMany({
        where: { OR: [{ firstName: match }, { lastName: match }, { email: match }] },
        select: { id: true, firstName: true, lastName: true, email: true, phone: true, hourlyRate: true, status: true },
        take: 10,
      }),
    ]);
    const workerEmails = new Set(workers.map((w) => w.email.toLowerCase()));
    const people = [
      ...workers.map((w) => ({ kind: "worker", userId: w.id, name: `${w.firstName} ${w.lastName}`.trim(), email: w.email, phone: w.phone })),
      ...staff
        .filter((s) => !s.email || !workerEmails.has(s.email.toLowerCase()))
        .map((s) => ({
          kind: "scheduling", staffId: s.id, name: `${s.firstName} ${s.lastName}`.trim(), email: s.email, phone: s.phone,
          hourlyRate: s.hourlyRate ? Number(s.hourlyRate) : null, inactive: s.status === "INACTIVE",
        })),
    ];
    res.json({ ok: true, people, data: { people } });
  } catch (error) {
    next(error);
  }
});

// ============================================
// PUBLIC: POST /api/v1/jobs/submit - Submit external job for review
// ============================================
r.post("/submit", submitLimiter, async (req, res, next) => {
  try {
    const data = submitJobSchema.parse(req.body);

    if (data.website) {
      return res.status(201).json({
        ok: true,
        success: true,
        message: "Job submitted for review",
      });
    }

    const role = await prisma.role.findUnique({
      where: { id: data.roleId },
      select: { id: true, name: true },
    });

    if (!role) {
      return res.status(400).json({ error: "Invalid role selected" });
    }

    const payRate = data.payRateMax || data.payRateMin || null;
    const externalUrl = data.applyEmail ? `mailto:${data.applyEmail}` : data.externalUrl;

    const job = await prisma.job.create({
      data: {
        title: data.title,
        description: data.description,
        type: "EXTERNAL",
        status: "PENDING",
        location: data.location,
        companyName: data.companyName,
        posterEmail: data.posterEmail,
        payRate,
        payType: data.payType,
        externalUrl,
        roleId: role.id,
        staffNeeded: 1,
      },
      include: {
        role: {
          select: { id: true, name: true },
        },
      },
    });

    console.log(`[JOB SUBMISSION] New | Company: ${data.companyName} | Email: ${data.posterEmail} | Title: ${data.title} | ID: ${job.id}`);

    sendJobSubmissionNotification({
      companyName: data.companyName,
      posterEmail: data.posterEmail,
      jobTitle: data.title,
      roleName: role.name,
      location: data.location,
      payRate: payRate ? Number(payRate) : null,
      externalUrl,
    }).catch((err) => {
      console.error("[EMAIL] Failed to send job submission notification:", err);
    });

    res.status(201).json({
      ok: true,
      success: true,
      message: "Job submitted successfully! We'll review and publish it within 24 hours.",
      id: job.id,
      data: {
        id: job.id,
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({
        error: "Invalid input",
        details: error.issues.map((issue) => issue.message),
      });
    }
    next(error);
  }
});

// ============================================
// ADMIN: POST /api/v1/jobs - Create job
// ============================================
r.post("/", adminAuth, async (req, res, next) => {
  try {
    const data = createJobSchema.parse(req.body);
    if (data.audience?.inviteOnly && !data.audience.userIds.length) return res.status(400).json({ error: NEED_SOMEONE });
    
    // Verify role exists
    const role = await prisma.role.findUnique({ 
      where: { id: data.roleId } 
    });
    
    if (!role) {
      return res.status(400).json({ error: "Invalid role" });
    }
    
    const job = await prisma.job.create({
      data: {
        title: data.title,
        description: data.description,
        requirements: data.requirements || null,
        type: data.type,
        status: data.status,
        location: data.location,
        venue: data.venue || null,
        payRate: data.payRate || null,
        payType: data.payType,
        eventDate: data.eventDate ? new Date(data.eventDate) : null,
        eventEndDate: data.eventEndDate ? new Date(data.eventEndDate) : null,
        shiftStart: data.shiftStart || null,
        shiftEnd: data.shiftEnd || null,
        staffNeeded: data.staffNeeded,
        companyName: data.companyName || null,
        externalUrl: data.externalUrl || null,
        closingDate: data.closingDate ? new Date(data.closingDate) : null,
        publishedAt: data.status === "OPEN" ? new Date() : null,
        roleId: data.roleId,
        // Selected staff only from the moment it exists, never briefly on the open board.
        inviteOnly: data.audience?.inviteOnly ?? false
      },
      include: {
        role: true
      }
    });
    
    // A job is only staffable once it has days, so seed them now: the caller's
    // explicit plan if it sent one, otherwise one day per day of the event.
    const days = data.days ? await replaceJobDays(job.id, data.days) : await ensureJobDays(job.id);
    const audience = data.audience ? await setJobAudience(job.id, data.audience, req.session.username || 'admin') : null;

    // AUDIT LOG
    console.log(`[AUDIT] Job created | ID: ${job.id} | Title: ${job.title} | Admin: ${req.session.username} | Type: ${data.type} | Status: ${data.status}`);

    // An internal job with dates goes on the Scheduling board straight away.
    if (job.type === "INTERNAL" && days.length > 0) await syncAppJobsQuietly();

    const created = { ...job, inviteOnly: data.audience?.inviteOnly ?? false, staffNeeded: crewSizeFromDays(days, job.staffNeeded), days, audience };
    res.status(201).json({ ok: true, job: created, data: created });
    
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ 
        error: "Invalid input", 
        details: error.issues 
      });
    }
    next(error);
  }
});

// ============================================
// ADMIN: PATCH /api/v1/jobs/:id - Update job
// ============================================
r.patch("/:id", adminAuth, async (req, res, next) => {
  try {
    const data = updateJobSchema.parse(req.body);
    if (data.audience?.inviteOnly && !data.audience.userIds.length) return res.status(400).json({ error: NEED_SOMEONE });
    
    const existing = await prisma.job.findUnique({ 
      where: { id: req.params.id } 
    });
    
    if (!existing) {
      return res.status(404).json({ error: "Job not found" });
    }

    // Dates, times, venue, client and headcount of a Scheduling job are
    // changed on the board; here they would only be overwritten again.
    if (existing.schedSynced) {
      for (const field of SCHEDULING_FIELDS) delete (data as Record<string, unknown>)[field];
      delete (data as Record<string, unknown>).type;
    }
    // Likewise what Ops owns on a listing posted from an Ops booking.
    if (existing.opsSynced) {
      for (const field of OPS_FIELDS) delete (data as Record<string, unknown>)[field];
    }
    
    // If role is being changed, verify it exists
    if (data.roleId) {
      const role = await prisma.role.findUnique({ 
        where: { id: data.roleId } 
      });
      if (!role) {
        return res.status(400).json({ error: "Invalid role" });
      }
    }
    
    // Set publishedAt when status changes to OPEN
    let publishedAt = existing.publishedAt;
    if (data.status === "OPEN" && existing.status !== "OPEN") {
      publishedAt = new Date();
    }
    
    const job = await prisma.job.update({
      where: { id: req.params.id },
      data: {
        ...(data.title && { title: data.title }),
        ...(data.description && { description: data.description }),
        ...(data.requirements !== undefined && { requirements: data.requirements || null }),
        ...(data.type && { type: data.type }),
        ...(data.status && { status: data.status }),
        ...(data.location && { location: data.location }),
        ...(data.venue !== undefined && { venue: data.venue || null }),
        ...(data.payRate !== undefined && { payRate: data.payRate || null }),
        ...(data.payType && { payType: data.payType }),
        ...(data.eventDate !== undefined && { eventDate: data.eventDate ? new Date(data.eventDate) : null }),
        ...(data.eventEndDate !== undefined && { eventEndDate: data.eventEndDate ? new Date(data.eventEndDate) : null }),
        ...(data.shiftStart !== undefined && { shiftStart: data.shiftStart || null }),
        ...(data.shiftEnd !== undefined && { shiftEnd: data.shiftEnd || null }),
        ...(data.staffNeeded && { staffNeeded: data.staffNeeded }),
        ...(data.companyName !== undefined && { companyName: data.companyName || null }),
        ...(data.externalUrl !== undefined && { externalUrl: data.externalUrl || null }),
        ...(data.closingDate !== undefined && { closingDate: data.closingDate ? new Date(data.closingDate) : null }),
        ...(data.roleId && { roleId: data.roleId }),
        // In the same write as a publish, so a selected-staff job never shows to everyone.
        ...(data.audience && { inviteOnly: data.audience.inviteOnly }),
        publishedAt
      },
      include: {
        role: true
      }
    });
    
    // An explicit plan wins. Failing that, a moved event date drags the days
    // along with it, keeping the people already rostered on days that survive.
    const datesChanged =
      (data.eventDate !== undefined && `${existing.eventDate?.toISOString() ?? ''}` !== `${job.eventDate?.toISOString() ?? ''}`) ||
      (data.eventEndDate !== undefined && `${existing.eventEndDate?.toISOString() ?? ''}` !== `${job.eventEndDate?.toISOString() ?? ''}`);

    let days;
    if (job.schedSynced) {
      days = await getLinkedCrewDays(job.id);
    } else if (job.opsSynced) {
      days = await getOpsCrewDays(job.id);
    } else if (data.days) {
      days = await replaceJobDays(job.id, data.days);
    } else if (datesChanged) {
      days = await refitJobDaysToRange(job.id);
    } else {
      days = await ensureJobDays(job.id);
    }
    if (!job.schedSynced && !job.opsSynced && job.type === "INTERNAL" && days.length > 0) await syncAppJobsQuietly();
    const audience = data.audience ? await setJobAudience(job.id, data.audience, req.session.username || 'admin') : null;

    // AUDIT LOG
    console.log(`[AUDIT] Job updated | ID: ${job.id} | Admin: ${req.session.username} | Fields: ${Object.keys(data).join(', ')}`);

    const updated = { ...job, staffNeeded: crewSizeFromDays(days, job.staffNeeded), days, audience };
    res.json({ ok: true, job: updated, data: updated });
    
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ 
        error: "Invalid input", 
        details: error.issues 
      });
    }
    next(error);
  }
});

// ============================================
// ADMIN: POST /api/v1/jobs/:id/approve - Approve pending external job
// ============================================
r.post("/:id/approve", adminAuth, async (req, res, next) => {
  try {
    const existing = await prisma.job.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        title: true,
        status: true,
        type: true,
        posterEmail: true,
      },
    });

    if (!existing) {
      return res.status(404).json({ error: "Job not found" });
    }

    if (!isPendingExternalSubmission(existing)) {
      return res.status(400).json({ error: "Job is not pending approval" });
    }

    const job = await prisma.job.update({
      where: { id: req.params.id },
      data: {
        status: "OPEN",
        publishedAt: new Date(),
      },
    });

    console.log(`[AUDIT] Job approved | ID: ${job.id} | Title: ${existing.title} | Admin: ${req.session.username}`);

    if (existing.posterEmail) {
      sendJobApprovalEmail({
        to: existing.posterEmail,
        jobTitle: existing.title,
        jobId: job.id,
      }).catch((err) => {
        console.error("[EMAIL] Failed to send job approval:", err);
      });
    }

    res.json({ ok: true, job, data: job });
  } catch (error) {
    next(error);
  }
});

// ============================================
// ADMIN: POST /api/v1/jobs/:id/reject - Reject pending external job
// ============================================
r.post("/:id/reject", adminAuth, async (req, res, next) => {
  try {
    const { reason } = z.object({
      reason: z.string().max(500).optional(),
    }).parse(req.body);

    const existing = await prisma.job.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        title: true,
        status: true,
        type: true,
        posterEmail: true,
        companyName: true,
      },
    });

    if (!existing) {
      return res.status(404).json({ error: "Job not found" });
    }

    if (!isPendingExternalSubmission(existing)) {
      return res.status(400).json({ error: "Job is not pending approval" });
    }

    await prisma.job.delete({ where: { id: req.params.id } });

    console.log(`[AUDIT] Job rejected | ID: ${existing.id} | Title: ${existing.title} | Company: ${existing.companyName || "-"} | Reason: ${reason || "None provided"} | Admin: ${req.session.username}`);

    if (existing.posterEmail) {
      sendJobRejectionEmail({
        to: existing.posterEmail,
        jobTitle: existing.title,
        reason,
      }).catch((err) => {
        console.error("[EMAIL] Failed to send job rejection:", err);
      });
    }

    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// ============================================
// ADMIN: DELETE /api/v1/jobs/:id - Delete job
// ============================================
r.delete("/:id", adminAuth, async (req, res, next) => {
  try {
    const existing = await prisma.job.findUnique({ 
      where: { id: req.params.id },
      include: { _count: { select: { applications: true, schedJobs: true } } }
    });
    
    if (!existing) {
      return res.status(404).json({ error: "Job not found" });
    }

    // Deleting it here would only bring it back on the next sync.
    if (existing._count.schedJobs > 0) {
      return res.status(409).json({
        error: "This job is on VERGO Scheduling. Close it here to take it off the app, or cancel or delete it in Scheduling.",
      });
    }
    
    await prisma.job.delete({ where: { id: req.params.id } });
    
    // AUDIT LOG
    console.log(`[AUDIT] Job deleted | ID: ${req.params.id} | Title: ${existing.title} | Admin: ${req.session.username} | Had ${existing._count.applications} applications`);
    
    res.json({ ok: true });
    
  } catch (error) {
    next(error);
  }
});

// ============================================
// ADMIN: PATCH /api/v1/jobs/:id/status - Quick status update
// ============================================
r.patch("/:id/status", adminAuth, async (req, res, next) => {
  try {
    const { status } = z.object({
      status: z.enum(["DRAFT", "OPEN", "FILLED", "CLOSED"])
    }).parse(req.body);
    
    const existing = await prisma.job.findUnique({ 
      where: { id: req.params.id } 
    });
    
    if (!existing) {
      return res.status(404).json({ error: "Job not found" });
    }
    
    const job = await prisma.job.update({
      where: { id: req.params.id },
      data: { 
        status,
        publishedAt: status === "OPEN" && !existing.publishedAt ? new Date() : existing.publishedAt
      }
    });
    
    // AUDIT LOG
    console.log(`[AUDIT] Job status changed | ID: ${job.id} | From: ${existing.status} | To: ${status} | Admin: ${req.session.username}`);
    
    res.json({ ok: true, id: job.id, status: job.status, data: { id: job.id, status: job.status } });
    
  } catch (error) {
    next(error);
  }
});

export default r;
