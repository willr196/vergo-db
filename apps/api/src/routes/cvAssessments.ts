// Admin: Claude's read of applicants' CVs, for sorting Pipeline by experience.
// Mounted on /api/v1/applications ahead of the applications router, so
// /cv-assessments/* is never taken for an application id. The work is in
// src/services/cvAssessment.ts; the parameters in src/config/cvAssessment.ts.
import { Router } from 'express';
import { z } from 'zod';
import { adminAuth } from '../middleware/adminAuth';
import { prisma } from '../prisma';
import { authLogger } from '../services/logger';
import {
  cvAssessmentConfigured, cvAssessmentStatus, queueCvAssessment,
  queueMissingCvAssessments, rescoreCvAssessments, shapeCvAssessmentDetail,
  listScreening, rejectFlagged, keepFlagged
} from '../services/cvAssessment';

const r = Router();

const NOT_CONFIGURED = 'CV reading is off: set ANTHROPIC_API_KEY on the server.';

/** How many pipeline CVs are read, being read, or still to read. */
r.get('/cv-assessments/status', adminAuth, async (_req, res, next) => {
  try {
    const status = await cvAssessmentStatus();
    res.json({ ok: true, ...status, data: status });
  } catch (e) { next(e); }
});

/** Re-scores what's read with the current weights, then queues every pipeline CV not yet read. */
r.post('/cv-assessments/run', adminAuth, async (_req, res, next) => {
  try {
    if (!cvAssessmentConfigured()) return res.status(503).json({ error: NOT_CONFIGURED });
    const rescored = await rescoreCvAssessments();
    const queued = await queueMissingCvAssessments();
    res.json({ ok: true, queued, rescored, data: { queued, rescored } });
  } catch (e) { next(e); }
});

// ── Screening (Inbox > Screening) ───────────────────────
// Claude flags; a person decides. Rejecting here sends nothing to the applicant.
const idsBody = z.object({ ids: z.array(z.string().min(1).max(40)).min(1).max(500) });
const adminName = (req: any) => String(req.session?.username || 'admin').slice(0, 100);

r.get('/cv-assessments/screening', adminAuth, async (_req, res, next) => {
  try {
    const [applications, status] = await Promise.all([listScreening(), cvAssessmentStatus()]);
    const payload = { applications, status };
    res.json({ ok: true, ...payload, data: payload });
  } catch (e) { next(e); }
});

r.post('/cv-assessments/screening/reject', adminAuth, async (req, res, next) => {
  try {
    const { ids } = idsBody.parse(req.body);
    const admin = adminName(req);
    const rejected = await rejectFlagged(ids, admin);
    authLogger.info({ action: 'screening_rejected', admin, count: rejected }, 'Admin rejected flagged CVs');
    res.json({ ok: true, rejected, data: { rejected } });
  } catch (e) { next(e); }
});

r.post('/cv-assessments/screening/keep', adminAuth, async (req, res, next) => {
  try {
    const { ids } = idsBody.parse(req.body);
    const admin = adminName(req);
    const kept = await keepFlagged(ids, admin);
    authLogger.info({ action: 'screening_kept', admin, count: kept }, 'Admin kept flagged CVs');
    res.json({ ok: true, kept, data: { kept } });
  } catch (e) { next(e); }
});

/** Reads one application's CV again. */
r.post('/:id/cv-assessment', adminAuth, async (req, res, next) => {
  try {
    if (!cvAssessmentConfigured()) return res.status(503).json({ error: NOT_CONFIGURED });
    const exists = await prisma.application.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!exists) return res.status(404).json({ error: 'Application not found' });
    await queueCvAssessment(req.params.id);
    const app = await prisma.application.findUnique({
      where: { id: req.params.id },
      select: { cvKey: true, cvAssessment: true }
    });
    const assessment = app ? shapeCvAssessmentDetail(app) : null;
    res.status(202).json({ ok: true, assessment, data: { assessment } });
  } catch (e) { next(e); }
});

export default r;
