/**
 * VERGO Ops API, mounted at /api/v1/ops. Every route sits behind adminAuth:
 * an admin web session (idle and absolute timeouts) plus CSRF on writes. A
 * mobile JWT does not open it, and nothing here is reachable without a session.
 */

import { Router } from 'express';
import { adminAuth } from '../../middleware/adminAuth';
import workers from './workers';
import bookings from './bookings';
import admin from './admin';
import planning from './planning';
import documents from './documents';
import series from './series';
import pay from './pay';
import sheets from './sheets';
import appJobs from './appJobs';
import hours from './hours';
import training from './training';
import quotes from './quotes';
import { syncOpsAppJobs } from '../../ops/appJobs';

const r = Router();
r.use(adminAuth);

// Listings posted to the app follow their Ops bookings (ops/appJobs.ts). Any
// change that went through brings them back into line, after the answer.
r.use((req, res, next) => {
  if (req.method !== 'GET') {
    res.on('finish', () => {
      if (res.statusCode < 400) syncOpsAppJobs().catch((error) => console.error('[OPS APP SYNC]', error));
    });
  }
  next();
});

r.use(workers);
r.use(bookings);
r.use(admin);
r.use(planning);
r.use(documents);
r.use(series);
r.use(pay);
r.use(sheets);
r.use(appJobs);
r.use(hours);
r.use(training);
r.use(quotes);

export default r;
