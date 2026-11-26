/**
 * Staff pay arithmetic (ops/staffPay.ts): how a shift stands for pay, the
 * minimum-hours floor, penny rounding in Decimal, and the three totals.
 * Pure functions, no database.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';
import { payStateOf, payHours, shiftPay, payTotals, totalsOut, type PayRow } from '../ops/staffPay';

const row = (over: Partial<PayRow> = {}): PayRow => ({
  status: 'COMPLETED', staffPaidAt: null, hoursEstimated: 6, staffPayRate: '14.50', minimumHours: 4, ...over,
});

test('pay state follows the shift status and whether it has been paid', () => {
  assert.equal(payStateOf({ status: 'PENDING', staffPaidAt: null }), 'BOOKED');
  assert.equal(payStateOf({ status: 'CONFIRMED', staffPaidAt: null }), 'BOOKED');
  assert.equal(payStateOf({ status: 'COMPLETED', staffPaidAt: null }), 'WORKED');
  assert.equal(payStateOf({ status: 'COMPLETED', staffPaidAt: new Date() }), 'PAID');
  for (const status of ['CANCELLED', 'REJECTED', 'NO_SHOW']) assert.equal(payStateOf({ status, staffPaidAt: null }), 'CANCELLED');
});

test('a short shift is paid the minimum hours; empty minimum uses the site-wide four', () => {
  assert.equal(payHours({ hoursEstimated: 3, minimumHours: 4 }).toString(), '4');
  assert.equal(payHours({ hoursEstimated: 3, minimumHours: null }).toString(), '4');
  assert.equal(payHours({ hoursEstimated: 3, minimumHours: 2 }).toString(), '3');
  assert.equal(payHours({ hoursEstimated: '7.25', minimumHours: 4 }).toString(), '7.25');
  assert.equal(shiftPay(row({ hoursEstimated: 3 })).toFixed(2), '58.00');
});

test('pay is hours x the shift rate in Decimal, rounded half up to the penny', () => {
  assert.equal(shiftPay(row({ hoursEstimated: '7.25', staffPayRate: '14.35' })).toFixed(2), '104.04'); // 104.0375
  assert.equal(shiftPay(row({ hoursEstimated: '4.5', staffPayRate: '13.01' })).toFixed(2), '58.55'); // 58.545
  // 0.1-style float error would show here: 3 x 4.1 x ... stays exact in Decimal.
  assert.equal(shiftPay(row({ hoursEstimated: '4.3', staffPayRate: '12.10' })).toFixed(2), '52.03');
  assert.ok(Prisma.Decimal.isDecimal(shiftPay(row())));
});

test('cancelled shifts and shifts without a rate pay nothing', () => {
  assert.equal(shiftPay(row({ status: 'CANCELLED' })).toFixed(2), '0.00');
  assert.equal(shiftPay(row({ status: 'NO_SHOW' })).toFixed(2), '0.00');
  assert.equal(shiftPay(row({ staffPayRate: null })).toFixed(2), '0.00');
});

test('totals: owed is worked-not-paid, paid this month goes by the London date paid', () => {
  const now = new Date('2026-09-15T12:00:00Z');
  const rows: PayRow[] = [
    row({ hoursEstimated: 6 }), // owed 87.00
    row({ hoursEstimated: 3 }), // owed 58.00 (four-hour minimum)
    row({ hoursEstimated: 8, staffPaidAt: new Date('2026-09-02T10:00:00Z') }), // paid this month 116.00
    // 00:30 on 1 September in London (BST): this month, though it is still August in UTC.
    row({ hoursEstimated: 4, staffPaidAt: new Date('2026-08-31T23:30:00Z') }), // 58.00
    row({ hoursEstimated: 5, staffPaidAt: new Date('2026-08-20T10:00:00Z') }), // last month 72.50
    row({ hoursEstimated: 10, status: 'CANCELLED' }),
    row({ hoursEstimated: 10, status: 'CONFIRMED' }), // booked: not owed yet
  ];
  assert.deepEqual(totalsOut(payTotals(rows, now)), { owedNow: '145.00', paidThisMonth: '174.00', paidToDate: '246.50' });
});

test('each shift keeps its own rate: totals never use a current rate', () => {
  const rows = [row({ staffPayRate: '12.00', hoursEstimated: 5 }), row({ staffPayRate: '15.00', hoursEstimated: 5 })];
  assert.equal(totalsOut(payTotals(rows)).owedNow, '135.00');
});
