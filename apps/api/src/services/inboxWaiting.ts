/**
 * A website enquiry waiting for a reply: still New a day after it came in,
 * and not added to the board. Flagged in Inbox > Requests (a "No reply"
 * badge, and the count under New), in the sidebar on every admin page, and
 * in the Monday email. Mirrored in public/pages/js/admin-requests.js
 * (isWaiting); change both together.
 *
 * Enquiries older than WAITING_LOOKBACK_DAYS are left out: a month-old lead
 * still marked New is a status nobody updated, not one to chase today.
 */

import type { Prisma } from '@prisma/client';

export const REPLY_WITHIN_HOURS = 24;
export const WAITING_LOOKBACK_DAYS = 30;

/** The stamp Add to board writes into a request's notes. */
export const BOARD_STAMP = 'Added to the board as VJ-';

export function waitingWhere(now = new Date()): Prisma.ContactWhereInput {
  return {
    status: 'NEW',
    createdAt: {
      lt: new Date(now.getTime() - REPLY_WITHIN_HOURS * 3600_000),
      gte: new Date(now.getTime() - WAITING_LOOKBACK_DAYS * 86400_000),
    },
    OR: [{ adminNotes: null }, { NOT: { adminNotes: { contains: BOARD_STAMP } } }],
  };
}

/** "3 hours", "2 days": how long it has been waiting, for a badge or an email. */
export function waitingFor(createdAt: Date, now = new Date()): string {
  const hours = Math.max(0, Math.floor((now.getTime() - createdAt.getTime()) / 3600_000));
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.floor(hours / 24);
  return `${days} days`;
}
