/**
 * Staff training: the courses with this worker's results, attempts, and the
 * office's view. Content is config/training.ts; results are TrainingResult
 * rows (every attempt kept).
 */

import { prisma } from '../prisma';
import { ON_COSTS, PRICING } from '../config/pricing';
import { PAY_FREQUENCY_WORDS } from '../config/staffTerms';
import { loadOpsSettings } from '../ops/settings';
import { WORKER_WHERE } from '../ops/service';
import { PASS_MARK, trainingModules, type TrainingContext } from '../config/training';
import { courseState, type CourseState, type TrainingRow } from './state';

/** timesheetDays: the shift API's window to agree hours (routes/mobileShifts.ts TIMESHEET_DAYS). */
export async function trainingContext(timesheetDays: number): Promise<TrainingContext> {
  const settings = await loadOpsSettings();
  return {
    minimumHours: PRICING.minimumChargeHours,
    holidayPercent: Math.round(ON_COSTS.holidayAccrualRate * 10000) / 100,
    timesheetDays,
    payFrequency: PAY_FREQUENCY_WORDS[settings.payFrequency],
  };
}

export { courseState } from './state';
export type { CourseState, CourseStatus } from './state';

const ROW_SELECT = { id: true, userId: true, moduleKey: true, version: true, score: true, passed: true, createdAt: true } as const;

/** Every course with one person's state, in course order. */
export async function myCourses(userId: string, ctx: TrainingContext) {
  const rows = await prisma.trainingResult.findMany({ where: { userId }, select: ROW_SELECT });
  const modules = trainingModules(ctx);
  const courses = modules.map((m) => ({
    key: m.key,
    title: m.title,
    summary: m.summary,
    minutes: m.minutes,
    forWho: m.forWho,
    startHere: !!m.startHere,
    version: m.version,
    lessons: m.lessons.length,
    questions: m.quiz.length,
    ...courseState(m, rows.filter((r) => r.moduleKey === m.key)),
  }));
  const passed = courses.filter((c) => c.status === 'passed').length;
  const next = courses.find((c) => c.status !== 'passed') ?? null;
  return { courses, passed, total: courses.length, next: next ? next.key : null, passMark: PASS_MARK };
}

/** People > Training: every worker against every course. */
export async function trainingMatrix(ctx: TrainingContext) {
  const modules = trainingModules(ctx);
  const [workers, rows] = await Promise.all([
    prisma.user.findMany({
      where: WORKER_WHERE,
      select: { id: true, firstName: true, lastName: true, staffTier: true, workerProfile: { select: { activeStatus: true } } },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    }),
    prisma.trainingResult.findMany({ select: ROW_SELECT }),
  ]);
  const byUser = new Map<string, TrainingRow[]>();
  for (const r of rows) {
    const list = byUser.get(r.userId) ?? [];
    list.push(r);
    byUser.set(r.userId, list);
  }
  const people = workers.map((w) => {
    const mine = byUser.get(w.id) ?? [];
    const courses: Record<string, CourseState> = {};
    for (const m of modules) courses[m.key] = courseState(m, mine.filter((r) => r.moduleKey === m.key));
    const lastAttempt = mine.reduce<Date | null>((at, r) => (!at || r.createdAt > at ? r.createdAt : at), null);
    return {
      id: w.id,
      name: [w.firstName, w.lastName].filter(Boolean).join(' ').trim() || '(no name)',
      tier: w.staffTier,
      active: (w.workerProfile?.activeStatus ?? 'ACTIVE') === 'ACTIVE',
      passed: Object.values(courses).filter((c) => c.status === 'passed').length,
      lastAttemptAt: lastAttempt ? lastAttempt.toISOString() : null,
      courses,
    };
  });
  const totals = modules.map((m) => ({
    key: m.key,
    passed: people.filter((p) => p.courses[m.key].status === 'passed').length,
    attempted: people.filter((p) => p.courses[m.key].attempts > 0).length,
  }));
  return {
    modules: modules.map((m) => ({ key: m.key, title: m.title, short: m.short, version: m.version, minutes: m.minutes, forWho: m.forWho, startHere: !!m.startHere, questions: m.quiz.length })),
    people,
    totals,
  };
}
