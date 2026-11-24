import { z } from 'zod';

/**
 * zod 3's wording for its default messages, kept through the move to zod 4
 * (November 2026). Routes send these to the page when a schema has no
 * message of its own: the staff profile and admin jobs pages show the first
 * one, and the app gets them in `details`. zod 4 would otherwise say
 * "Invalid input: expected string, received undefined" where people saw
 * "Required". A schema's own message still wins; anything not covered here
 * keeps zod 4's default.
 *
 * Imported for its side effect, first thing in index.ts.
 */

function received(input: unknown): string {
  if (input === undefined) return 'undefined';
  if (input === null) return 'null';
  if (Array.isArray(input)) return 'array';
  if (input instanceof Date) return 'date';
  if (typeof input === 'number' && Number.isNaN(input)) return 'nan';
  return typeof input;
}

type Bound = { origin?: string; inclusive?: boolean; exact?: boolean };

function tooSmall(issue: Bound & { minimum: number | bigint }): string | undefined {
  const { origin, inclusive, exact, minimum } = issue;
  if (origin === 'string') return `String must contain ${exact ? 'exactly' : inclusive ? 'at least' : 'over'} ${minimum} character(s)`;
  if (origin === 'array') return `Array must contain ${exact ? 'exactly' : inclusive ? 'at least' : 'more than'} ${minimum} element(s)`;
  if (origin === 'number' || origin === 'int' || origin === 'bigint') {
    return `Number must be ${exact ? 'exactly equal to ' : inclusive ? 'greater than or equal to ' : 'greater than '}${minimum}`;
  }
  return undefined;
}

function tooBig(issue: Bound & { maximum: number | bigint }): string | undefined {
  const { origin, inclusive, exact, maximum } = issue;
  if (origin === 'string') return `String must contain ${exact ? 'exactly' : inclusive ? 'at most' : 'under'} ${maximum} character(s)`;
  if (origin === 'array') return `Array must contain ${exact ? 'exactly' : inclusive ? 'at most' : 'less than'} ${maximum} element(s)`;
  if (origin === 'number' || origin === 'int' || origin === 'bigint') {
    return `Number must be ${exact ? 'exactly' : inclusive ? 'less than or equal to' : 'less than'} ${maximum}`;
  }
  return undefined;
}

const FORMATS: Record<string, string> = {
  email: 'Invalid email',
  url: 'Invalid url',
  uuid: 'Invalid uuid',
  regex: 'Invalid',
  datetime: 'Invalid datetime',
  date: 'Invalid date',
};

/** The message zod 3 gave for this issue, or undefined to keep zod 4's. */
export function zod3Message(issue: z.core.$ZodRawIssue): string | undefined {
  switch (issue.code) {
    case 'invalid_type':
      return issue.input === undefined ? 'Required' : `Expected ${issue.expected}, received ${received(issue.input)}`;
    case 'too_small':
      return tooSmall(issue);
    case 'too_big':
      return tooBig(issue);
    case 'invalid_format':
      return FORMATS[issue.format];
    case 'invalid_value':
      return issue.values.length === 1
        ? `Invalid literal value, expected ${JSON.stringify(issue.values[0])}`
        : `Invalid enum value. Expected ${issue.values.map((v) => `'${String(v)}'`).join(' | ')}, received '${String(issue.input)}'`;
    case 'not_multiple_of':
      return `Number must be a multiple of ${issue.divisor}`;
    case 'unrecognized_keys':
      return `Unrecognized key(s) in object: ${issue.keys.map((k) => `'${k}'`).join(', ')}`;
    default:
      return undefined;
  }
}

z.config({ customError: zod3Message });
