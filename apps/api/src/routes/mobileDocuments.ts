/**
 * A worker's own VERGO Ops documents, in the app and on the website's
 * /staff/documents page (the same router, either sign-in).
 *
 *   GET  /api/v1/mobile/documents                         what is waiting and what is done
 *   GET  /api/v1/mobile/documents/:id                     one document, with its text
 *   POST /api/v1/mobile/documents/kid/:id/acknowledge     { acknowledged: true }
 *   POST /api/v1/mobile/documents/agreement/:id/accept    { agree: true, typedName, address, optOut? }
 *
 * The same rules as the secure link (src/routes/documentLinks.ts), through
 * the same service: the KID is confirmed before the agreement opens, only the
 * current issued version can be agreed, and the agreement is recorded against
 * that exact version. The JWT is the worker, so every lookup is scoped to
 * req.auth.userId and anyone else's document id is a 404.
 */

import { Router, type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../prisma';
import { requireUserJwtOrSession } from '../middleware/jwtAuth';
import { acknowledgeKid, acceptAgreement, type AcceptanceEvidence } from '../ops/documentService';
import { AGREEMENT_STATEMENT, KID_ACKNOWLEDGEMENT, OPT_OUT_STATEMENT } from '../ops/documents';
import { signingContext, signingRecord } from '../ops/signedAgreement';
import { workerPackState } from './documentLinks';
import { workerAppActor, workerChannel } from '../ops/audit';
import { dateKey } from '../ops/time';

const r = Router();

// The app sends a bearer token; the website's /staff/documents page sends its session.
r.use(requireUserJwtOrSession);
r.use(rateLimit({ windowMs: 10 * 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false }));

const WORKER_TYPES = ['KEY_INFORMATION_DOCUMENT', 'ZERO_HOURS_AGREEMENT', 'ASSIGNMENT_CONFIRMATION'] as const;
const TITLES: Record<(typeof WORKER_TYPES)[number], string> = {
  KEY_INFORMATION_DOCUMENT: 'Key Information Document',
  ZERO_HOURS_AGREEMENT: 'Worker agreement',
  ASSIGNMENT_CONFIRMATION: 'Assignment Confirmation',
};

function handle(fn: (req: Request, res: Response) => Promise<unknown>) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      await fn(req, res);
    } catch (error: any) {
      if (error instanceof z.ZodError) return res.status(400).json({ ok: false, error: error.issues[0]?.message ?? 'Check the form and try again.' });
      if (error?.statusCode) return res.status(error.statusCode).json({ ok: false, error: error.message });
      next(error);
    }
  };
}

function evidence(req: Request, method: string): AcceptanceEvidence {
  return {
    channel: 'app', method, authUserId: req.auth!.userId,
    ip: req.ip ?? null, userAgent: String(req.headers['user-agent'] ?? '') || null,
  };
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

r.get('/', handle(async (req, res) => {
  const s = await workerPackState(req.auth!.userId);
  const kidDone = Boolean(s.kid?.acknowledgedAt);
  res.json({
    ok: true,
    data: {
      kid: s.kid && { id: s.kid.id, version: s.kid.version, issuedAt: iso(s.kid.issuedAt), acknowledgedAt: iso(s.kid.acknowledgedAt) },
      agreement: s.pending
        ? { id: s.pending.id, version: s.pending.version, issuedAt: iso(s.pending.issuedAt), acceptedAt: null, acceptedName: null, replacesVersion: s.agreed?.version ?? null }
        : s.agreed && { id: s.agreed.id, version: s.agreed.version, issuedAt: iso(s.agreed.issuedAt), acceptedAt: iso(s.agreed.acceptedAt), acceptedName: s.agreed.acceptedName, replacesVersion: null },
      confirmations: s.confirmations.map((c) => ({
        id: c.id,
        issuedAt: iso(c.issuedAt),
        date: c.booking ? dateKey(c.booking.eventDate) : null,
        start: c.booking?.shiftStart ?? null,
        role: c.booking?.role ?? null,
        venue: c.booking?.venue ?? null,
      })),
      // What still needs the worker: confirm the KID, then agree the agreement.
      toDo: (s.kid && !kidDone ? 1 : 0) + (s.pending ? 1 : 0),
      statements: { kidAcknowledgement: KID_ACKNOWLEDGEMENT, agreement: AGREEMENT_STATEMENT, optOut: OPT_OUT_STATEMENT },
      // The name the typed signature must match.
      fullName: s.user ? `${s.user.firstName} ${s.user.lastName}`.trim() : null,
    },
  });
}));

r.get('/:id', handle(async (req, res) => {
  const doc = await prisma.workerDocument.findFirst({
    where: { id: req.params.id, userId: req.auth!.userId, type: { in: [...WORKER_TYPES] } },
    include: { template: { select: { title: true } } },
  });
  if (!doc) return res.status(404).json({ ok: false, error: 'Document not found' });
  const isAgreement = doc.type === 'ZERO_HOURS_AGREEMENT';
  res.json({
    ok: true,
    data: {
      id: doc.id,
      type: doc.type,
      title: isAgreement ? doc.template.title.replace(/^VERGO /, '') : TITLES[doc.type as (typeof WORKER_TYPES)[number]],
      version: doc.version,
      status: doc.status,
      issuedAt: iso(doc.issuedAt),
      acknowledgedAt: iso(doc.acknowledgedAt),
      acceptedAt: iso(doc.acceptedAt),
      acceptedName: doc.acceptedName,
      // Plain text: "# " and "## " headings, "- " list items, **bold**, blank lines between paragraphs.
      body: doc.renderedBody,
      workingTimeOptOut: doc.workingTimeOptOut,
      // Once signed: who, when, where from, as [label, value] pairs.
      signingRecord: isAgreement ? signingRecord(doc, await signingContext(doc)).map(([label, value]) => ({ label, value })) : [],
    },
  });
}));

r.post('/kid/:id/acknowledge', handle(async (req, res) => {
  z.object({ acknowledged: z.literal(true, { error: 'Tick the box to confirm you have received it.' }) }).parse(req.body ?? {});
  await acknowledgeKid(req.auth!.userId, req.params.id, evidence(req, workerChannel(req) === 'app' ? 'Acknowledged in the VERGO app' : 'Acknowledged on the VERGO website (signed in)'), await workerAppActor(req.auth!.userId, workerChannel(req)));
  res.json({ ok: true });
}));

r.post('/agreement/:id/accept', handle(async (req, res) => {
  const body = z.object({
    agree: z.literal(true, { error: 'Tick the box to confirm you have read and agree to the agreement.' }),
    typedName: z.string({ error: (issue) => (issue.input === undefined ? 'Type your full name.' : undefined) }).trim().min(2, 'Type your full name.').max(200),
    address: z.string().trim().max(300, 'That address is too long.').optional().nullable(),
    optOut: z.boolean().optional(),
  }).parse(req.body ?? {});
  await acceptAgreement(req.auth!.userId, req.params.id, body.typedName, evidence(req, workerChannel(req) === 'app' ? 'Electronic signature in the VERGO app (signed in)' : 'Electronic signature on the VERGO website (signed in)'), await workerAppActor(req.auth!.userId, workerChannel(req)),
    { address: body.address, optOut: body.optOut === true });
  res.json({ ok: true });
}));

export default r;
