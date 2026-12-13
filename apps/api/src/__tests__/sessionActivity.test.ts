import test from 'node:test';
import assert from 'node:assert/strict';
import { activityToWrite, ACTIVITY_WRITE_INTERVAL } from '../middleware/sessionActivity';

test('activity is written when nothing is stored yet', () => {
  assert.equal(activityToWrite(undefined, 1_000), 1_000);
  assert.equal(activityToWrite(0, 1_000), 1_000);
});

test('a recent stamp is kept, so the session is not saved again', () => {
  const t = 10_000_000;
  assert.equal(activityToWrite(t, t + 1), null);
  assert.equal(activityToWrite(t, t + ACTIVITY_WRITE_INTERVAL - 1), null);
});

test('a stamp a minute old or more is moved on', () => {
  const t = 10_000_000;
  assert.equal(activityToWrite(t, t + ACTIVITY_WRITE_INTERVAL), t + ACTIVITY_WRITE_INTERVAL);
  assert.equal(activityToWrite(t, t + 31 * 60_000), t + 31 * 60_000);
});

test('a stamp from the future (clock moved back) is replaced', () => {
  assert.equal(activityToWrite(5_000_000, 1_000_000), 1_000_000);
});
