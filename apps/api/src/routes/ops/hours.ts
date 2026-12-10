/**
 * People > Hours: who worked, across the Scheduling board and Ops, for a date
 * range (see ops/hoursLog.ts). Read only: hours are logged and corrected
 * through the board's own crew calls, or on the shift in Ops.
 *
 * Mounted inside the Ops router: admin session, rate limited.
 */

import { Router } from 'express';
import { z } from 'zod';
import { handle, fail, ymd } from './common';
import { loadHoursLog } from '../../ops/hoursLog';

const r = Router();

r.get('/hours', handle(async (req, res) => {
  const q = z.object({ from: ymd, to: ymd }).parse(req.query);
  if (q.from > q.to) fail(400, 'from: the start comes before the end');
  const days = (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000;
  if (days > 400) fail(400, 'Pick a range of at most 400 days');
  res.json({ ok: true, data: await loadHoursLog(q.from, q.to) });
}));

export default r;
