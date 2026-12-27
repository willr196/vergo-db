/**
 * Quote versions (Run O piece 4, docs/run-o-quotes.md): the quote is worked out
 * by the invoice's own calculation, the deposit is 25% of the total and counts
 * towards it, and a new version says what changed in plain words.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET ||= 'test-secret-0123456789-abcdefghij';
process.env.SESSION_SECRET ||= 'test-session-0123456789-abcdefghij';
process.env.DATABASE_URL ||= 'postgresql://user:pass@127.0.0.1:1/none';

/* eslint-disable @typescript-eslint/no-require-imports */
const { FULL_PAYMENT_WORDS, draftQuote, paymentWords, quoteChanges } = require('../ops/quotes') as typeof import('../ops/quotes');
/* eslint-enable @typescript-eslint/no-require-imports */

type Booking = Parameters<typeof draftQuote>[0];

function booking(over: Partial<Record<string, unknown>> = {}, reqs: Array<Record<string, unknown>> = [], costs: Array<Record<string, unknown>> = []): Booking {
  return {
    id: 'b1', reference: 'VB-2026-0042', status: 'DRAFT', eventDate: new Date('2027-01-14T00:00:00Z'), startTime: '20:00', expectedFinish: '01:00',
    eventType: 'Winter dinner', venue: 'The Hall', address: '1 Hall St, London', guestNumbers: 80,
    advancePaymentRequired: false, paymentTermsDays: 14, termsVersionAtBooking: 'v9',
    client: { companyName: 'Sample Events Ltd', tradingName: null },
    requirements: reqs.length ? reqs : [{ role: 'Waiting staff', quantity: 3, clientChargeRate: 21, workerPayRate: 16, minimumHours: 4, afterMidnightMultiplier: 1.25, breakMins: 0, travelContribution: null, expenses: null, duties: null, dressCode: null }],
    costs,
    ...over,
  } as unknown as Booking;
}

test("the brief's section 10 quote: three waiters 20:00 to 01:00 at £21 is 3 × (4 × £21 + 1 × £26.25) = £330.75", () => {
  const { draft, blockers } = draftQuote(booking());
  assert.deepEqual(blockers, []);
  assert.equal(draft.lines.length, 1);
  const l = draft.lines[0];
  assert.equal(l.hours, 5);
  assert.equal(l.afterMidnightHours, 1);
  assert.equal(l.afterMidnightPct, 25);
  assert.equal(l.eachPence, 11025);
  assert.equal(draft.totalPence, 33075);
  // 25% deposit on the total, rounded half up, counting towards it.
  assert.equal(draft.depositPct, 25);
  assert.equal(draft.depositPence, 8269);
  assert.equal(draft.balancePence, 24806);
});

test('the minimum per person applies to a short shift; the deposit splits £84 into £21 and £63', () => {
  const { draft } = draftQuote(booking({ startTime: '12:00', expectedFinish: '15:00' }, [{ role: 'Waiting staff', quantity: 1, clientChargeRate: 21, workerPayRate: 13, minimumHours: null, afterMidnightMultiplier: null, breakMins: 0 }]));
  assert.equal(draft.lines[0].hours, 3);
  assert.equal(draft.lines[0].billableHours, 4);
  assert.equal(draft.totalPence, 8400);
  assert.equal(draft.depositPence, 2100);
  assert.equal(draft.balancePence, 6300);
});

test('agreed charges are on the quote; private costs are not', () => {
  const { draft, costing } = draftQuote(booking({}, [], [
    { kind: 'CHARGE', category: 'charge', description: 'Glassware hire', amountPence: 4500 },
    { kind: 'COST', category: 'supplier', description: 'Van', amountPence: 3000 },
  ]));
  assert.deepEqual(draft.charges, [{ description: 'Glassware hire', amountPence: 4500 }]);
  assert.equal(draft.totalPence, 33075 + 4500);
  assert.equal(costing.otherCostsPence, 3000);
  assert.ok(!JSON.stringify(draft).includes('Van'), 'a cost never reaches the client view');
  assert.ok(!JSON.stringify(draft).match(/payRate|wage|margin|contribution|nightPay|holiday/i), 'no pay or margin in the client view');
  assert.ok(!JSON.stringify(draft).includes('1600'), 'the worker pay rate (£16) is nowhere in the client view');
});

test('the private costing counts night pay once, from the pay rate', () => {
  const { costing } = draftQuote(booking());
  // 3 people × 5 h at £16, plus 25% of £16 for the hour after midnight: 3 × £84 = £252 all in.
  assert.equal(costing.nightPayPence, 3 * 400);
  assert.equal(costing.wagesPence + costing.holidayPayPence, 3 * 8400);
  assert.equal(costing.contributionPence, 33075 - 25200);
  assert.ok(costing.margin! > 0.23 && costing.margin! < 0.24);
  assert.ok(costing.missing.some((m) => /Employer NI/.test(m)), 'employer costs show as missing, not nought');
});

test('a one-off event is quoted on the deposit terms; regular staffing keeps what was agreed', () => {
  const oneOff = draftQuote(booking({ paymentTermsDays: null, eventDate: new Date('2027-07-24T00:00:00Z') })).draft;
  assert.equal(oneOff.paymentPlan, 'DEPOSIT');
  assert.equal(oneOff.balanceDueOn, '2027-07-17');
  assert.match(oneOff.payment, /^A 25% deposit confirms the booking.*balance is due by .*17 July 2027.*full amount is due to confirm it\.$/);
  // The Booking Confirmation knows the day it was booked: 7 days away or less, and there's no balance date left to give.
  const oneOffBooking = { seriesId: null, paymentTermsDays: null, advancePaymentRequired: false, eventDate: new Date('2027-07-24T00:00:00Z') };
  assert.match(paymentWords(oneOffBooking, '2027-07-16'), /balance is due by .*17 July 2027/);
  assert.equal(paymentWords(oneOffBooking, '2027-07-17'), FULL_PAYMENT_WORDS);
  const regular = draftQuote(booking({ paymentTermsDays: null, seriesId: 's1' })).draft;
  assert.equal(regular.paymentPlan, 'AGREED');
  assert.equal(regular.balanceDueOn, null);
  assert.doesNotMatch(regular.payment, /deposit/);
  assert.equal(draftQuote(booking()).draft.payment, 'Invoice payable within 14 days of the invoice date.');
});

test('nothing to quote is a blocker, not a £0 quote', () => {
  const { blockers } = draftQuote(booking({}, [{ role: 'Waiting staff', quantity: 0, clientChargeRate: 21, workerPayRate: 13, breakMins: 0 }]));
  assert.ok(blockers.some((b) => /at least one role/.test(b)));
});

test("a worked change in plain words: \"Finish moved from 23:00 to 00:30\", the people, the rate and both totals", () => {
  const before = draftQuote(booking({ expectedFinish: '23:00' })).draft;
  const after = draftQuote(booking({ expectedFinish: '00:30' }, [{ role: 'Waiting staff', quantity: 4, clientChargeRate: 22, workerPayRate: 16, minimumHours: 4, afterMidnightMultiplier: 1.25, breakMins: 0 }])).draft;
  const changes = quoteChanges(before, after);
  assert.ok(changes.includes('Finish moved from 23:00 to 00:30.'), changes.join(' | '));
  assert.ok(changes.includes('Waiting staff: 3 → 4 people.'));
  assert.ok(changes.includes('Waiting staff rate: £21.00 → £22.00 an hour.'));
  assert.ok(changes.some((c) => /^Total: £252\.00 → £/.test(c)), changes.join(' | '));
  assert.deepEqual(quoteChanges(before, before), [], 'no change, no lines');
});
