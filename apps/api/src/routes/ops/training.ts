/**
 * People > Training: every worker against every staff course
 * (training/service.ts). Read only: staff take the courses themselves.
 *
 * Mounted inside the Ops router: admin session, rate limited.
 */

import { Router } from 'express';
import { handle } from './common';
import { trainingContext, trainingMatrix } from '../../training/service';
import { TIMESHEET_DAYS } from '../mobileShifts';

const r = Router();

r.get('/training', handle(async (_req, res) => {
  res.json({ ok: true, data: await trainingMatrix(await trainingContext(TIMESHEET_DAYS)) });
}));

export default r;
