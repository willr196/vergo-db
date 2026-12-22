import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DigestData } from '../services/weeklyDigest';

// The digest service reads env.ts, which insists on these; CI has no .env.
process.env.JWT_SECRET ||= 'test-secret-0123456789-abcdefghij';
process.env.SESSION_SECRET ||= 'test-session-0123456789-abcdefghij';
process.env.DATABASE_URL ||= 'postgresql://user:pass@127.0.0.1:1/none';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { digestDue, digestEmail, digestSubject } = require('../services/weeklyDigest') as typeof import('../services/weeklyDigest');

function data(over: Partial<DigestData> = {}): DigestData {
  return {
    monday: '2026-12-14',
    enquiries: { newLastWeek: 0, waitingCount: 0, waiting: [], appQuotesNew: 0, sources: [] },
    applications: { newLastWeek: 0, inScreening: 0 },
    week: { bookings: 0, needed: 0, filled: 0, unconfirmed: 0, short: [] },
    money: { unpaidCount: 0, overdue: [] },
    todos: { open: 0, top: [] },
    ...over,
  };
}

test('due on Monday from 08:00 London time, not before and not on other days', () => {
  assert.equal(digestDue(new Date('2026-12-14T07:59:00Z')), false); // 07:59 GMT
  assert.equal(digestDue(new Date('2026-12-14T08:00:00Z')), true);
  assert.equal(digestDue(new Date('2026-12-15T09:00:00Z')), false); // Tuesday
  // Summer time: 08:00 BST is 07:00 UTC.
  assert.equal(digestDue(new Date('2026-06-15T07:00:00Z')), true);
  assert.equal(digestDue(new Date('2026-06-15T06:59:00Z')), false);
});

test('the subject lists what is waiting, or says the week is clear', () => {
  assert.equal(digestSubject(data()), 'Your week from Mon 14 Dec: nothing waiting on you');
  const busy = data({
    enquiries: { newLastWeek: 3, waitingCount: 2, waiting: [], appQuotesNew: 0, sources: [] },
    week: { bookings: 2, needed: 10, filled: 7, unconfirmed: 1, short: [
      { reference: 'VB-1', day: 'Fri 18 Dec 18:00', where: 'Venue', unfilled: 2 },
      { reference: 'VB-2', day: 'Sat 19 Dec 12:00', where: 'Venue', unfilled: 1 },
    ] },
    money: { unpaidCount: 2, overdue: [{ reference: 'VB-0', client: 'Co', daysOver: 3 }] },
    applications: { newLastWeek: 4, inScreening: 1 },
  });
  assert.equal(digestSubject(busy), 'Your week from Mon 14 Dec: 2 enquiries waiting, 3 shifts to fill, 1 invoice overdue, 1 CV to screen');
});

test('the email escapes what people typed and links to the right pages', () => {
  const html = digestEmail(data({
    enquiries: {
      newLastWeek: 1, waitingCount: 1, appQuotesNew: 0,
      waiting: [{ name: '<script>x</script>', what: 'Call sheet from the website', waitingFor: '30 hours' }],
      sources: [{ label: 'Google search', count: 4 }, { label: 'Instagram', count: 1 }],
    },
    todos: { open: 7, top: ['Set the key'] },
  }), 'https://vergoltd.com');
  assert.equal(html.includes('<script>x</script>'), false);
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('https://vergoltd.com/admin-requests?waiting=1'));
  assert.ok(html.includes('Google search 4 · Instagram 1'));
  assert.ok(html.includes('and 6 more'));
  assert.ok(html.includes('No Ops bookings this week.'));
  // No invoices sent: no invoice block.
  assert.equal(html.includes('Past their payment terms'), false);
});
