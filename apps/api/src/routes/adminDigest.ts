import { Router } from 'express';
import { adminAuth } from '../middleware/adminAuth';
import { env } from '../env';
import { buildDigest, digestEmail, digestSubject, sendDigestNow } from '../services/weeklyDigest';

/** The Monday email (services/weeklyDigest.ts): see it, or send one now. */
const r = Router();
r.use(adminAuth);

/** GET /api/v1/admin/weekly-digest/preview: the email as it would go now. */
r.get('/preview', async (_req, res, next) => {
  try {
    const data = await buildDigest();
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src https: data:");
    res.type('html').send(digestEmail(data, env.webOrigin.replace(/\/+$/, '')).replace('<head>', `<head><title>${digestSubject(data).replace(/[<>&]/g, '')}</title>`));
  } catch (err) {
    next(err);
  }
});

/** POST /api/v1/admin/weekly-digest/send: send this week's to the alert inbox now. */
r.post('/send', async (_req, res, next) => {
  try {
    const sent = await sendDigestNow();
    if (!sent.ok) return res.status(502).json({ ok: false, error: `Not sent: ${sent.error}` });
    res.json({ ok: true, subject: sent.subject });
  } catch (err) {
    next(err);
  }
});

export default r;
