/**
 * Billing by position (Will, 23 December 2026: "bill per position";
 * docs/run-o-position-billing.md), checked against the brief's section 10
 * night: three waiters 20:00 to 01:00 at £21, +25% after midnight.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET ||= 'test-secret-0123456789-abcdefghij';
process.env.SESSION_SECRET ||= 'test-session-0123456789-abcdefghij';
process.env.DATABASE_URL ||= 'postgresql://user:pass@127.0.0.1:1/none';

/* eslint-disable @typescript-eslint/no-require-imports */
const { billPositions, billsByPosition } = require('../ops/positionBilling') as typeof import('../ops/positionBilling');
/* eslint-enable @typescript-eslint/no-require-imports */

const waiters = { id: 'r1', role: 'Waiting staff', quantity: 3, minimumHours: 4, afterMidnightMultiplier: 1.25, breakMins: 0, ratePence: 2100 };
const shift = (id: string, start: string, minutes: number, breakMins = 0) =>
  ({ id, name: id, requirementId: 'r1', startClock: start, netHours: minutes / 60, breakMins, ratePence: 2100 });

test("section 10: A stays to 01:17, B leaves at 22:00, D covers from 22:30, C works the night: £333.38", () => {
  const bill = billPositions({
    startTime: '20:00', expectedFinish: '01:00', requirements: [waiters],
    shifts: [shift('A', '20:00', 317), shift('B', '20:00', 120), shift('D', '22:30', 150), shift('C', '20:00', 300)],
  });
  assert.equal(bill.positions.length, 3, 'D fills the position B left: no fourth position, no second minimum');
  assert.equal(bill.dayExactPence + bill.nightExactPence, 33337.5);
  assert.equal(bill.totalPence, 33338);
  assert.equal(bill.billedMinutes, 900, 'billed minutes unchanged at 900, as the brief says');

  const a = bill.positions.find((p) => p.shifts.some((s) => s.id === 'A'))!;
  assert.equal(a.shifts[0].overrunMinutes, 17);
  assert.equal(a.extensionMinutes, 30, '17 minutes past the finish is one started 30-minute block');
  assert.equal(a.extensionExactPence, 1312.5, '+£13.125, after midnight at £26.25 an hour');
  assert.equal(a.exactPence, 12337.5);

  const bd = bill.positions.find((p) => p.shifts.some((s) => s.id === 'B'))!;
  assert.deepEqual(bd.shifts.map((s) => s.id), ['B', 'D']);
  assert.equal(bd.uncoveredMinutes, 30);
  assert.equal(bd.creditExactPence, 1050, '−£10.50 for the half hour nobody covered');
  assert.equal(bd.exactPence, 4200 + 5775);

  const c = bill.positions.find((p) => p.shifts.some((s) => s.id === 'C'))!;
  assert.equal(c.exactPence, 11025);
  assert.equal(bill.positions.reduce((s, p) => s + p.pence, 0), bill.totalPence, 'the positions add up to the total to the penny');
});

test('a short booking charges the minimum once per position, even with a replacement', () => {
  const one = { ...waiters, quantity: 1 };
  const solo = billPositions({ startTime: '12:00', expectedFinish: '15:00', requirements: [one], shifts: [shift('A', '12:00', 180)] });
  assert.equal(solo.totalPence, 8400, '3 hours booked, 4-hour minimum: £84');
  const swapped = billPositions({ startTime: '12:00', expectedFinish: '15:00', requirements: [one], shifts: [shift('A', '12:00', 60), shift('B', '13:00', 120)] });
  assert.equal(swapped.positions.length, 1);
  assert.equal(swapped.totalPence, 8400, 'the replacement brings no second minimum');
});

test('nothing worked, nothing charged; an unpaid break is not charged', () => {
  const none = billPositions({ startTime: '12:00', expectedFinish: '18:00', requirements: [waiters], shifts: [] });
  assert.equal(none.totalPence, 0);
  const brk = billPositions({ startTime: '12:00', expectedFinish: '18:00', requirements: [{ ...waiters, quantity: 1, breakMins: 30 }], shifts: [shift('A', '12:00', 330, 30)] });
  assert.equal(brk.totalPence, Math.round(2100 * 5.5));
  assert.equal(brk.positions[0].uncoveredMinutes, 0, 'a break is not uncovered time');
});

test('more people at once than the role asks for are flagged, not hidden', () => {
  const bill = billPositions({
    startTime: '12:00', expectedFinish: '18:00', requirements: [{ ...waiters, quantity: 1 }],
    shifts: [shift('A', '12:00', 360), shift('B', '12:00', 360)],
  });
  assert.deepEqual(bill.positions.map((p) => p.extra), [false, true]);
});

test('daytime finish: an overrun before midnight is charged at the day rate, in 30-minute blocks', () => {
  const bill = billPositions({ startTime: '18:00', expectedFinish: '22:00', requirements: [{ ...waiters, quantity: 1 }], shifts: [shift('A', '18:00', 245)] });
  assert.equal(bill.positions[0].extensionMinutes, 30);
  assert.equal(bill.totalPence, 2100 * 4 + 1050);
});

test('bookings before 24 December 2026 keep the minimum per person', () => {
  assert.equal(billsByPosition('2026-12-23'), false);
  assert.equal(billsByPosition('2026-12-24'), true);
});
