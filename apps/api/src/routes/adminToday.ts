import { Router } from 'express';
import { adminAuth } from '../middleware/adminAuth';
import { loadToday } from '../ops/today';

// GET /api/v1/admin/today: Inbox > Today, the morning view (src/ops/today.ts).
const r = Router();
r.use(adminAuth);

r.get('/', async (_req, res, next) => {
  try {
    res.json({ ok: true, data: await loadToday() });
  } catch (err) {
    next(err);
  }
});

export default r;
