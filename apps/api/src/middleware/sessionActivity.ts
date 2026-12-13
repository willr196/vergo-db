/**
 * When a signed-in request last happened, kept on the session for the idle
 * timeouts (admin 30 minutes, staff 2 hours).
 *
 * Writing it on every request made every request save the session: a second
 * round trip to the database (Neon, about 15-20ms from Fly) before the answer
 * could go. It is written at most once a minute instead. A session that has
 * not changed is not saved, so most requests now cost one session read.
 *
 * The idle timeouts are therefore exact to within a minute, and the cookie
 * (re-sent whenever the session is saved) still slides while someone is active.
 */

export const ACTIVITY_WRITE_INTERVAL = 60_000;

/** The new value to store, or null when the stored one is recent enough to keep. */
export function activityToWrite(stored: number | undefined, now: number): number | null {
  if (!stored || now - stored >= ACTIVITY_WRITE_INTERVAL || now < stored) return now;
  return null;
}
