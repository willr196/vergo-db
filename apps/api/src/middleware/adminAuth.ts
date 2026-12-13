import { Request, Response, NextFunction } from 'express';
import { csrfProtection } from './csrf';
import { activityToWrite } from './sessionActivity';

const MAX_IDLE_TIME = 30 * 60 * 1000; // 30 minutes
const MAX_SESSION_AGE = 8 * 60 * 60 * 1000; // 8 hours

function setNoStoreHeaders(res: Response) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
}

declare module 'express-session' {
  interface SessionData {
    isAdmin?: boolean;
    username?: string;
    userId?: string;
    loginTime?: number;
    lastActivity?: number;
  }
}

/** Whether an admin session has run out: idle for 30 minutes, or 8 hours since login. */
export function adminSessionLapsed(session: { lastActivity?: number; loginTime?: number }, now: number): 'idle' | 'expired' | null {
  if (session.lastActivity && now - session.lastActivity > MAX_IDLE_TIME) return 'idle';
  if (session.loginTime && now - session.loginTime > MAX_SESSION_AGE) return 'expired';
  return null;
}

export function adminAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.session?.isAdmin) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  
  const now = Date.now();
  const lastActivity = req.session.lastActivity || 0;
  const loginTime = req.session.loginTime || 0;
  
  // Check idle timeout
  if (lastActivity && (now - lastActivity > MAX_IDLE_TIME)) {
    console.warn(`[SECURITY] Session expired (idle): ${req.session.username}`);
    res.clearCookie("vergo.sid");
    return req.session.destroy(() => {
      res.status(401).json({
        error: 'Session expired due to inactivity. Please log in again.'
      });
    });
  }

  // Check absolute session age
  if (loginTime && (now - loginTime > MAX_SESSION_AGE)) {
    console.warn(`[SECURITY] Session expired (age): ${req.session.username}`);
    res.clearCookie("vergo.sid");
    return req.session.destroy(() => {
      res.status(401).json({
        error: 'Session expired. Please log in again.'
      });
    });
  }

  const stamp = activityToWrite(req.session.lastActivity, now);
  if (stamp != null) req.session.lastActivity = stamp;
  setNoStoreHeaders(res);
  return csrfProtection(req, res, next);
}

export function adminPageAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.session?.isAdmin) {
    const accept = req.headers['accept'] || '';
    const wantsHTML = typeof accept === 'string' && accept.includes('text/html');
    
    if (wantsHTML) {
      const redirectPath = req.originalUrl.startsWith('/') && !req.originalUrl.startsWith('//') ? req.originalUrl : '/admin';
      return res.redirect('/login?redirect=' + encodeURIComponent(redirectPath));
    }
    return res.status(401).json({ error: 'Unauthorized' });
  }
  
  const now = Date.now();
  const lastActivity = req.session.lastActivity || 0;
  const loginTime = req.session.loginTime || 0;
  
  if (lastActivity && (now - lastActivity > MAX_IDLE_TIME)) {
    res.clearCookie("vergo.sid");
    req.session.destroy(() => {
      res.redirect('/login?timeout=idle');
    });
    return;
  }

  if (loginTime && (now - loginTime > MAX_SESSION_AGE)) {
    res.clearCookie("vergo.sid");
    req.session.destroy(() => {
      res.redirect('/login?timeout=expired');
    });
    return;
  }
  
  const stamp = activityToWrite(req.session.lastActivity, now);
  if (stamp != null) req.session.lastActivity = stamp;
  setNoStoreHeaders(res);
  return next();
}
