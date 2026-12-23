/**
 * What a client is charged for an Ops booking, by position (Will, 23 December
 * 2026: "bill per position"; docs/run-o-position-billing.md).
 *
 * A role for three waiters is three positions, each covering the booking's
 * times. The people who worked a position are packed into it by their times:
 * someone who replaces a worker who left fills that worker's position, so a
 * replacement never brings a second minimum. For each position:
 *
 * - the time someone was there, inside the booking's times, net of breaks, is
 *   charged at the shift's rate, with the after-midnight uplift on the minutes
 *   after midnight;
 * - time nobody covered is not charged (shown as a credit);
 * - time worked past the booking's finish is charged in started 30-minute
 *   blocks (shown as an extension);
 * - the minimum applies once, to the requested position: when the booking's
 *   times are shorter than the minimum, the difference is added once, and only
 *   if someone worked it.
 *
 * Full precision until the booking's total, rounded half up to the penny.
 * Staff pay is not worked out here and never from what a client is charged
 * (ops/staffPay.ts). Bookings before POSITION_BILLING.from keep the old rule
 * (a minimum per person, ops/profit.ts).
 */

import { PRICING, POSITION_BILLING } from '../config/pricing';
import { clockMinutes } from './time';

export interface BillingRequirement {
  id: string;
  role: string;
  quantity: number;
  minimumHours: number | null;
  afterMidnightMultiplier: number | null;
  breakMins: number;
  ratePence: number;
}

export interface BillingShift {
  id: string;
  name: string;
  requirementId: string | null;
  /** Counted shifts only (offered, accepted, done). */
  startClock: string;
  /** Hours worked or planned, net of the break. */
  netHours: number;
  breakMins: number;
  ratePence: number;
}

export interface BilledShift {
  id: string;
  name: string;
  from: string;
  to: string;
  /** Minutes charged inside the booking's times, net of the break. */
  minutes: number;
  /** Minutes past the booking's finish, and the started 30-minute blocks charged for them. */
  overrunMinutes: number;
  extensionMinutes: number;
  exactPence: number;
}

export interface BilledPosition {
  requirementId: string | null;
  role: string;
  /** 1, 2, 3 within the role; beyond the role's quantity, extra = true. */
  number: number;
  extra: boolean;
  shifts: BilledShift[];
  uncoveredMinutes: number;
  /** What the uncovered time would have cost: the credit against the full position. */
  creditExactPence: number;
  extensionMinutes: number;
  extensionExactPence: number;
  /** Minimum padding, minutes, when the booking's times are shorter than the minimum. */
  minimumMinutes: number;
  exactPence: number;
  /** Rounded so the positions add up to the total to the penny. */
  pence: number;
}

export interface PositionBilling {
  rule: 'per-position';
  positions: BilledPosition[];
  billedMinutes: number;
  dayExactPence: number;
  nightExactPence: number;
  totalPence: number;
  nightPence: number;
}

const MIDNIGHT = 24 * 60;
const BLOCK = 30;

const clock = (m: number) => {
  const x = ((Math.round(m) % MIDNIGHT) + MIDNIGHT) % MIDNIGHT;
  return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
};

/** Minutes of [a, b) after midnight (on the booking's timeline). */
const nightPart = (a: number, b: number) => Math.max(0, b - Math.max(a, MIDNIGHT));

/** Whether a booking's event date uses billing by position. */
export function billsByPosition(eventDate: string): boolean {
  return eventDate >= POSITION_BILLING.from;
}

export function billPositions(input: {
  startTime: string;
  expectedFinish: string;
  requirements: BillingRequirement[];
  shifts: BillingShift[];
}): PositionBilling {
  const ws = clockMinutes(input.startTime);
  let we = clockMinutes(input.expectedFinish);
  if (we <= ws) we += MIDNIGHT;

  // A shift's start on the booking's timeline: a start "before" the booking that
  // is really the early hours of the next day moves past midnight.
  const place = (c: string) => {
    let m = clockMinutes(c);
    if (m < ws && m + MIDNIGHT <= we + 12 * 60) m += MIDNIGHT;
    return m;
  };

  const reqById = new Map(input.requirements.map((r) => [r.id, r]));
  const groups = new Map<string, { req: BillingRequirement | null; shifts: BillingShift[] }>();
  for (const r of input.requirements) groups.set(r.id, { req: r, shifts: [] });
  for (const s of input.shifts) {
    const key = s.requirementId && reqById.has(s.requirementId) ? s.requirementId : `none:${s.id}`;
    if (!groups.has(key)) groups.set(key, { req: null, shifts: [] });
    groups.get(key)!.shifts.push(s);
  }

  const positions: BilledPosition[] = [];
  let dayExact = 0;
  let nightExact = 0;
  let billedMinutes = 0;

  for (const g of groups.values()) {
    if (!g.shifts.length) continue;
    const req = g.req;
    const quantity = req?.quantity ?? 1;
    const minimumMinutes = (req?.minimumHours ?? PRICING.minimumChargeHours) * 60;
    const mult = req?.afterMidnightMultiplier ?? PRICING.afterMidnightMultiplier;
    const requested = Math.max(0, we - ws - (req?.breakMins ?? 0));

    // Pack people into positions by their times: each goes to the position whose
    // last person left latest, but before they arrived; otherwise a new position.
    const timed = g.shifts.map((s) => {
      const start = place(s.startClock);
      const end = start + Math.round(s.netHours * 60) + (s.breakMins ?? 0);
      return { s, start, end };
    }).sort((a, b) => a.start - b.start || a.end - b.end);
    const lanes: Array<{ lastEnd: number; items: typeof timed }> = [];
    for (const t of timed) {
      let best = -1;
      lanes.forEach((l, i) => { if (l.lastEnd <= t.start && (best < 0 || l.lastEnd > lanes[best].lastEnd)) best = i; });
      if (best < 0) { lanes.push({ lastEnd: t.end, items: [t] }); continue; }
      lanes[best].items.push(t);
      lanes[best].lastEnd = Math.max(lanes[best].lastEnd, t.end);
    }

    lanes.forEach((lane, i) => {
      const shifts: BilledShift[] = [];
      let laneExact = 0;
      let covered = 0;
      let extension = 0;
      let extensionExact = 0;
      // Covered stretches of the booking's times, for the uncovered credit.
      const inside: Array<[number, number]> = [];
      for (const t of lane.items) {
        const rate = t.s.ratePence;
        const a = Math.max(t.start, ws);
        const b = Math.min(t.end, we);
        let day = 0, night = 0;
        if (b > a) {
          inside.push([a, b]);
          night = nightPart(a, b);
          day = b - a - night;
          // The unpaid break comes off the day part first.
          const brk = Math.min(t.s.breakMins ?? 0, day + night);
          const offDay = Math.min(brk, day);
          day -= offDay;
          night -= brk - offDay;
        }
        const overrun = Math.max(0, t.end - Math.max(we, t.start));
        const blocks = overrun > 0 ? Math.ceil(overrun / BLOCK) * BLOCK : 0;
        const extNight = nightPart(we, we + blocks);
        const extDay = blocks - extNight;
        const exact = rate * (day + extDay) / 60 + rate * mult * (night + extNight) / 60;
        dayExact += rate * (day + extDay) / 60;
        nightExact += rate * mult * (night + extNight) / 60;
        billedMinutes += day + night + blocks;
        covered += day + night;
        extension += blocks;
        extensionExact += rate * extDay / 60 + rate * mult * extNight / 60;
        laneExact += exact;
        shifts.push({ id: t.s.id, name: t.s.name, from: clock(t.start), to: clock(t.end), minutes: day + night, overrunMinutes: overrun, extensionMinutes: blocks, exactPence: exact });
      }

      // Uncovered stretches of the booking's times, valued at the position's rate.
      const rate = lane.items[0].s.ratePence;
      inside.sort((x, y) => x[0] - y[0]);
      let cursor = ws;
      let creditExact = 0;
      let uncovered = 0;
      for (const [a, b] of [...inside, [we, we] as [number, number]]) {
        if (a > cursor) {
          const n = nightPart(cursor, a);
          uncovered += a - cursor;
          creditExact += rate * (a - cursor - n) / 60 + rate * mult * n / 60;
        }
        cursor = Math.max(cursor, b);
      }

      // The minimum, once per requested position, when its times fall short of it.
      const extra = i >= quantity;
      const padding = covered > 0 ? Math.max(0, minimumMinutes - requested) : 0;
      const paddingExact = rate * padding / 60;
      dayExact += paddingExact;
      billedMinutes += padding;
      laneExact += paddingExact;

      positions.push({
        requirementId: req?.id ?? null,
        role: req?.role ?? 'Other',
        number: i + 1,
        extra,
        shifts,
        uncoveredMinutes: uncovered,
        creditExactPence: creditExact,
        extensionMinutes: extension,
        extensionExactPence: extensionExact,
        minimumMinutes: padding,
        exactPence: laneExact,
        pence: 0,
      });
    });
  }

  const totalPence = Math.floor(dayExact + nightExact + 0.5 + 1e-9);
  // Round each position, then give the last one the pennies needed to match the total.
  let running = 0;
  positions.forEach((p, i) => {
    p.pence = i === positions.length - 1 ? totalPence - running : Math.floor(p.exactPence + 0.5 + 1e-9);
    running += p.pence;
  });
  return {
    rule: 'per-position',
    positions,
    billedMinutes,
    dayExactPence: dayExact,
    nightExactPence: nightExact,
    totalPence,
    nightPence: Math.min(totalPence, Math.floor(nightExact + 0.5 + 1e-9)),
  };
}
