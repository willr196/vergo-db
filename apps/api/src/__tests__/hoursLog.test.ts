/**
 * People > Hours (ops/hoursLog.ts): one person across the board and Ops, and a
 * job's hours from its times. Pure functions, no database. Made-up names.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { personKeys, jobHours } from '../ops/hoursLog';

test('the same email on the board and in Ops is one person', () => {
  const keys = personKeys([
    { kind: 'ops', id: 'u1', firstName: 'Sam', lastName: 'Carter', email: 'sam@example.com' },
    { kind: 'board', id: 's1', firstName: 'Sammy', lastName: 'C', email: 'SAM@example.com ' },
  ]);
  assert.equal(keys.get('board:s1'), keys.get('ops:u1'));
});

test('with no email, the same full name (any case or spacing) is one person', () => {
  const keys = personKeys([
    { kind: 'board', id: 's1', firstName: 'Alex ', lastName: 'Moore', email: null },
    { kind: 'ops', id: 'u1', firstName: 'alex', lastName: 'moore', email: 'alex@example.com' },
  ]);
  assert.equal(keys.get('ops:u1'), keys.get('board:s1'));
});

test('different people keep their own keys, and a repeat is stable', () => {
  const keys = personKeys([
    { kind: 'board', id: 's1', firstName: 'Jo', lastName: 'Bell', email: null },
    { kind: 'board', id: 's2', firstName: 'Jo', lastName: 'Bennett', email: null },
    { kind: 'board', id: 's1', firstName: 'Jo', lastName: 'Bell', email: null },
  ]);
  assert.equal(keys.size, 2);
  assert.notEqual(keys.get('board:s1'), keys.get('board:s2'));
});

test('job hours: times less the break, past midnight wraps', () => {
  assert.equal(jobHours('09:00', '17:00', 30).toFixed(2), '7.50');
  assert.equal(jobHours('19:30', '02:00').toFixed(2), '6.50');
  assert.equal(jobHours('18:30', '23:15').toFixed(2), '4.75');
});
