import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import '../lib/zodMessages';

const first = (schema: z.ZodType, value: unknown) => {
  const result = schema.safeParse(value);
  assert.equal(result.success, false);
  return result.error!.issues[0].message;
};

test('validation messages read as they did on zod 3', () => {
  assert.equal(first(z.object({ name: z.string() }), {}), 'Required');
  assert.equal(first(z.number(), 'four'), 'Expected number, received string');
  assert.equal(first(z.string(), null), 'Expected string, received null');
  assert.equal(first(z.string().min(2), 'a'), 'String must contain at least 2 character(s)');
  assert.equal(first(z.string().max(3), 'abcd'), 'String must contain at most 3 character(s)');
  assert.equal(first(z.array(z.string()).min(1), []), 'Array must contain at least 1 element(s)');
  assert.equal(first(z.array(z.string()).max(1), ['a', 'b']), 'Array must contain at most 1 element(s)');
  assert.equal(first(z.number().min(1), 0), 'Number must be greater than or equal to 1');
  assert.equal(first(z.number().positive(), 0), 'Number must be greater than 0');
  assert.equal(first(z.number().max(100), 101), 'Number must be less than or equal to 100');
  assert.equal(first(z.string().email(), 'nope'), 'Invalid email');
  assert.equal(first(z.string().url(), 'nope'), 'Invalid url');
  assert.equal(first(z.string().regex(/^\d+$/), 'x'), 'Invalid');
  assert.equal(first(z.enum(['HOURLY', 'DAILY']), 'WEEKLY'), "Invalid enum value. Expected 'HOURLY' | 'DAILY', received 'WEEKLY'");
  assert.equal(first(z.literal(true), false), 'Invalid literal value, expected true');
});

test("a schema's own message still wins", () => {
  assert.equal(first(z.string().min(2, 'Type your full name.'), 'a'), 'Type your full name.');
  assert.equal(first(z.literal(true, { error: 'Tick the box.' }), false), 'Tick the box.');
  assert.equal(
    first(z.object({ typedName: z.string({ error: (i) => (i.input === undefined ? 'Type your full name.' : undefined) }) }), {}),
    'Type your full name.',
  );
});
