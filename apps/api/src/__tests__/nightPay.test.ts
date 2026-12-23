/**
 * Night pay for staff (owner, 22 December 2026): hours after midnight pay 25%
 * more on the worker's own rate, the client pays the same percentage on the
 * charge rate, and the uplift is counted once in the private costing.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.JWT_SECRET ||= 'test-secret-0123456789-abcdefghij';
process.env.SESSION_SECRET ||= 'test-session-0123456789-abcdefghij';
process.env.DATABASE_URL ||= 'postgresql://user:pass@127.0.0.1:1/none';

/* eslint-disable @typescript-eslint/no-require-imports */
const { payBreakdown, shiftPay, nightHoursOf, nightPayOf } = require('../ops/staffPay') as typeof import('../ops/staffPay');
const { bookingProfit } = require('../ops/profit') as typeof import('../ops/profit');
const { STAFF_NIGHT_PAY, PRICING } = require('../config/pricing') as typeof import('../config/pricing');
const mobile = require('../routes/mobileShifts') as typeof import('../routes/mobileShifts');
const { londonInstant } = require('../ops/time') as typeof import('../ops/time');
/* eslint-enable @typescript-eslint/no-require-imports */

const worked = (hours: number, rate: number, nightHours: number) =>
  ({ status: 'COMPLETED', staffPaidAt: null, hoursEstimated: hours, staffPayRate: rate, minimumHours: 4, nightHours });

test('the owner\'s example: 20:00 to 01:00 at £16 pays four hours at £16 and one at £20, £84', () => {
  assert.equal(STAFF_NIGHT_PAY.upliftPct, 25);
  const night = nightHoursOf({ eventDate: '2026-12-28', shiftStart: '20:00', shiftEnd: '01:00' });
  assert.equal(night, 1);
  const p = payBreakdown(worked(5, 16, night));
  assert.equal(p.total.toFixed(2), '84.00');
  assert.equal(p.base.toFixed(2), '80.00');
  assert.equal(p.night.toFixed(2), '4.00');
  assert.equal(p.nightHours, 1);
});

test('the client pays the same 25% on £21: £110.25, and the costing counts the worker\'s uplift once', () => {
  const profit = bookingProfit([{
    status: 'COMPLETED', hours: 5, hoursAreActual: true, minimumHours: 4, clientRatePence: 2100, payRatePence: 1600,
    afterMidnightHours: 1, afterMidnightMultiplier: null, staffNightHours: 1, niLiable: false, pensionEnrolled: false, travelPence: 0, expensesPence: 0,
  }], []);
  assert.equal(profit.revenuePence, 11025);
  assert.equal(profit.workerWagesPence + profit.holidayPayPence, 8400, 'wages and holiday together are the £84 the worker is paid');
  assert.equal(PRICING.afterMidnightMultiplier, 1 + STAFF_NIGHT_PAY.upliftPct / 100, 'one percentage for both');
});

test('the worker\'s own estimate in the app agrees, and says what the night pay is', () => {
  const p = mobile.shiftPay(5, 16, 1);
  assert.equal(p.payPence, 8400);
  assert.equal(p.nightPence, 400);
  assert.equal(mobile.shiftPay(5, 16).payPence, 8000, 'no night hours, no uplift');
});

test('night hours: by the confirmed times once there are both, none in the day, none before 22 December 2026', () => {
  assert.equal(nightHoursOf({ eventDate: '2026-12-28', shiftStart: '12:00', shiftEnd: '18:00' }), 0);
  assert.equal(nightHoursOf({ eventDate: '2026-12-28', shiftStart: '22:00', shiftEnd: '02:30' }), 2.5);
  assert.equal(nightHoursOf({
    eventDate: '2026-12-28', shiftStart: '20:00', shiftEnd: '01:00',
    checkedInAt: londonInstant('2026-12-28', '21:00'), checkedOutAt: londonInstant('2026-12-29', '02:00'),
  }), 2, 'the times worked, not the times booked');
  assert.equal(nightHoursOf({ eventDate: '2026-12-21', shiftStart: '20:00', shiftEnd: '01:00' }), 0, 'earlier shifts keep the pay they were booked at');
  assert.equal(nightHoursOf({ eventDate: new Date('2026-12-22T00:00:00Z'), shiftStart: '20:00', shiftEnd: '01:00' }), 1);
  assert.equal(nightHoursOf({ eventDate: '2026-12-28', shiftStart: '00:00', shiftEnd: '00:00' }), 0, 'an imported shift with no times');
});

test('the minimum and the night: a two-hour 23:00 to 01:00 shift pays four hours plus two hours of uplift, never more uplift than paid hours', () => {
  assert.equal(shiftPay(worked(2, 16, 2)).toFixed(2), '72.00');
  assert.equal(payBreakdown(worked(1, 16, 6)).nightHours, 4, 'capped at the paid hours');
  assert.equal(shiftPay({ ...worked(5, 16, 1), status: 'CANCELLED' }).toFixed(2), '0.00');
});

test('New Year\'s Eve: the hours from 22:00 pay 50% more instead of 25%, never both', () => {
  assert.equal(STAFF_NIGHT_PAY.newYearsEveUpliftPct, Math.round((PRICING.newYearsEveMultiplier - 1) * 100));
  assert.equal(STAFF_NIGHT_PAY.newYearsEveUpliftPct, 50);
  // 20:00 to 02:00 at £16: six hours, 22:00 to 02:00 at +50%: 96.00 + 32.00.
  const nye = nightPayOf({ eventDate: '2026-12-31', shiftStart: '20:00', shiftEnd: '02:00' });
  assert.deepEqual(nye, { nightHours: 4, nightPct: 50 });
  assert.equal(shiftPay({ ...worked(6, 16, nye.nightHours), nightPct: nye.nightPct }).toFixed(2), '128.00');
  assert.deepEqual(nightPayOf({ eventDate: '2026-12-31', shiftStart: '23:00', shiftEnd: '03:00' }), { nightHours: 4, nightPct: 50 });
  assert.deepEqual(nightPayOf({ eventDate: '2026-12-31', shiftStart: '12:00', shiftEnd: '18:00' }), { nightHours: 0, nightPct: 25 }, 'a day shift on the 31st');
  assert.deepEqual(nightPayOf({ eventDate: '2026-12-30', shiftStart: '20:00', shiftEnd: '02:00' }), { nightHours: 2, nightPct: 25 }, 'any other night');
  assert.equal(mobile.shiftPay(6, 16, 4, 50).payPence, 12800, 'the worker\'s estimate agrees');
  const profit = bookingProfit([{
    status: 'COMPLETED', hours: 6, hoursAreActual: true, minimumHours: 4, clientRatePence: 2100, payRatePence: 1600,
    afterMidnightHours: 2, afterMidnightMultiplier: null, staffNightHours: 4, staffNightPct: 50, niLiable: false, pensionEnrolled: false, travelPence: 0, expensesPence: 0,
  }], []);
  assert.equal(profit.workerWagesPence + profit.holidayPayPence, 12800);
});

test('wages stay private: no public page or the public config mentions staff night pay', () => {
  const views = path.join(process.cwd(), 'views');
  const files: string[] = [];
  const walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (p.endsWith('.eta')) files.push(p); } };
  walk(views);
  for (const f of files) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /STAFF_NIGHT_PAY|night pay/i, f);
  assert.doesNotMatch(fs.readFileSync(path.join(process.cwd(), 'src', 'site', 'siteConfig.ts'), 'utf8'), /STAFF_NIGHT_PAY/);
});
