/**
 * Ops bookings posted to the app (Admin > Jobs). See src/ops/appJobs.ts.
 */

import { Router } from 'express';
import { z } from 'zod';
import { handle, fail } from './common';
import { actorOf } from '../../ops/audit';
import { OpsAppJobError, postRequirementToApp, switchBoardListingsToOps } from '../../ops/appJobs';

const r = Router();

async function orFail<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof OpsAppJobError) fail(error.status, error.message);
    throw error;
  }
}

// Post one role of a booking (and its run's days to come) as a draft listing.
r.post('/requirements/:id/post-to-app', handle(async (req, res) => {
  const result = await orFail(() => postRequirementToApp(req.params.id, actorOf(req)));
  res.status(result.created ? 201 : 200).json({ ok: true, data: result });
}));

// Listings that follow the Scheduling board, moved onto the Ops bookings it was imported as.
r.post('/legacy-import/board/listings', handle(async (req, res) => {
  const body = z.object({ commit: z.boolean().default(false) }).parse(req.body ?? {});
  res.json({ ok: true, data: await switchBoardListingsToOps({ commit: body.commit, actor: actorOf(req) }) });
}));

export default r;
