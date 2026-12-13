/**
 * Staff training for the signed-in worker: the website's staff area
 * (/api/v1/user/training, session) and the app (/api/v1/mobile/training,
 * bearer token). Courses are config/training.ts; every attempt is a
 * TrainingResult row. Answers are marked here and never sent before a pass.
 *
 *   GET  /                 every course with my state
 *   GET  /:key             one course: lessons and quiz (no answers), my state,
 *                          and after a pass the answers and why, to look back on
 *   POST /:key/attempt     { answers: { [questionId]: optionIndex } }
 *   GET  /:key/certificate the latest pass, for the certificate
 */

import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma';
import { requireUserJwtOrSession } from '../middleware/jwtAuth';
import { findModule, markQuiz, publicModule, PASS_MARK } from '../config/training';
import { courseState, myCourses, trainingContext } from '../training/service';
import { TIMESHEET_DAYS } from './mobileShifts';

const r = Router();
r.use(requireUserJwtOrSession);
r.use((_req, res, next) => { res.setHeader('Cache-Control', 'private, no-store, max-age=0'); next(); });

/** At most this many attempts at one course in an hour: time to go back to the lessons. */
export const ATTEMPTS_PER_HOUR = 5;

const ctx = () => trainingContext(TIMESHEET_DAYS);

r.get('/', async (req, res, next) => {
  try {
    res.json({ ok: true, data: await myCourses(req.auth!.userId, await ctx()) });
  } catch (e) { next(e); }
});

r.get('/:key', async (req, res, next) => {
  try {
    const m = findModule(await ctx(), req.params.key);
    if (!m) return res.status(404).json({ ok: false, error: 'No such course' });
    const rows = await prisma.trainingResult.findMany({
      where: { userId: req.auth!.userId, moduleKey: m.key },
      select: { id: true, moduleKey: true, version: true, score: true, passed: true, createdAt: true },
    });
    const state = courseState(m, rows);
    res.json({
      ok: true,
      data: {
        course: publicModule(m),
        state,
        // Passed this version: the answers to look back on.
        review: state.status === 'passed' ? m.quiz.map((q) => ({ id: q.id, answer: q.answer, why: q.why })) : null,
      },
    });
  } catch (e) { next(e); }
});

const attemptBody = z.object({ answers: z.record(z.string().max(60), z.number().int().min(0).max(20)) });

r.post('/:key/attempt', async (req, res, next) => {
  try {
    const m = findModule(await ctx(), req.params.key);
    if (!m) return res.status(404).json({ ok: false, error: 'No such course' });
    const parsed = attemptBody.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ ok: false, error: 'Answer every question, then send.' });
    const userId = req.auth!.userId;
    const recent = await prisma.trainingResult.count({
      where: { userId, moduleKey: m.key, createdAt: { gte: new Date(Date.now() - 3_600_000) } },
    });
    if (recent >= ATTEMPTS_PER_HOUR) {
      return res.status(429).json({ ok: false, error: 'That’s a lot of tries in an hour. Go back over the lessons and try again later.' });
    }
    const marked = markQuiz(m, parsed.data.answers);
    if (!marked) return res.status(400).json({ ok: false, error: 'Answer every question, then send.' });
    const row = await prisma.trainingResult.create({
      data: {
        userId,
        moduleKey: m.key,
        version: m.version,
        correct: marked.correct,
        total: marked.total,
        score: marked.score,
        passed: marked.passed,
        answers: parsed.data.answers,
        via: req.headers.authorization ? 'app' : 'website',
      },
      select: { id: true, createdAt: true },
    });
    res.status(201).json({
      ok: true,
      data: { ...marked, passMark: PASS_MARK, resultId: marked.passed ? row.id : null, at: row.createdAt.toISOString() },
    });
  } catch (e) { next(e); }
});

r.get('/:key/certificate', async (req, res, next) => {
  try {
    const m = findModule(await ctx(), req.params.key);
    if (!m) return res.status(404).json({ ok: false, error: 'No such course' });
    const userId = req.auth!.userId;
    const [pass, user] = await Promise.all([
      prisma.trainingResult.findFirst({ where: { userId, moduleKey: m.key, passed: true }, orderBy: { createdAt: 'desc' } }),
      prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true } }),
    ]);
    if (!pass) return res.status(404).json({ ok: false, error: 'Pass the course to get its certificate.' });
    res.json({
      ok: true,
      data: {
        name: [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim(),
        course: m.title,
        forWho: m.forWho,
        passedAt: pass.createdAt.toISOString(),
        score: pass.score,
        version: pass.version,
        current: pass.version >= m.version,
        reference: pass.id.slice(-8).toUpperCase(),
      },
    });
  } catch (e) { next(e); }
});

export default r;
