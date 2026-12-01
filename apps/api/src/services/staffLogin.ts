/**
 * Staff logins on the website. A worker never gets a password from us: they
 * get a one-time link to /staff/set-password and choose their own. The same
 * link shape serves an invite from Ops (emailed, or copied to send by WhatsApp
 * or text), the roster welcome email and a forgotten password; only how long
 * it lasts differs. Choosing a password there signs them in, and someone who
 * already has one may keep it and sign in instead.
 *
 * The token rides in User.resetToken (hashed) and User.resetTokenExp, which is
 * what POST /api/v1/user/reset-password and /set-password/* check.
 */

import crypto from 'node:crypto';
import { prisma } from '../prisma';
import { env } from '../env';
import { hashToken } from '../utils/jwt';

/** An invite waits a week; someone added on a Monday may not look until Sunday. */
export const INVITE_LINK_DAYS = 7;

/**
 * Whether they have a password of their own, so a login link may offer to keep
 * it. Staff added in Ops, imported or put on the roster carry a password nobody
 * knows (random, or temporary and marked must-change), so having signed in is
 * the sign, as Ops reads it ("has signed in before").
 */
export function hasOwnPassword(user: { passwordHash: string | null; mustChangePassword: boolean; lastLoginAt: Date | null }): boolean {
  return Boolean(user.passwordHash) && !user.mustChangePassword && user.lastLoginAt != null;
}

/** Same prefix userAuth.ts uses, so a stored hash can never be replayed as a token. */
export function hashResetToken(token: string): string {
  return `sha256:${hashToken(token)}`;
}

export function setPasswordPath(token: string, kind: 'invite' | 'reset' = 'reset'): string {
  return `/staff/set-password?token=${encodeURIComponent(token)}${kind === 'invite' ? '&invite=1' : ''}`;
}

export function setPasswordUrl(token: string, kind: 'invite' | 'reset' = 'reset'): string {
  const base = (env.webOrigin || `http://localhost:${env.port}`).replace(/\/+$/, '');
  return `${base}${setPasswordPath(token, kind)}`;
}

/**
 * Issues a fresh link for this worker, replacing any earlier one: only the
 * newest link in their inbox works. Returns the URL to email and when it stops.
 */
export async function issueSetPasswordLink(userId: string, days = INVITE_LINK_DAYS) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  await prisma.user.update({
    where: { id: userId },
    data: { resetToken: hashResetToken(token), resetTokenExp: expiresAt },
  });
  return { url: setPasswordUrl(token, 'invite'), path: setPasswordPath(token, 'invite'), expiresAt };
}
