import type { NextFunction, Request, Response } from 'express';

/**
 * Refuses a request body with a list of more than 1,000 items, or more than
 * 20,000 items and keys in all, before any route validates it.
 *
 * zod 3 built an issue for every bad item in a list before it applied
 * .max(): a 0.5MB list cost about 80MB. On 23 November 2026 one 5MB POST of
 * {"roles":[0,0,...]} to the public contact form ran the API out of memory
 * (259MB heap, as on Fly) in about a second. zod 4.6.6 fixed it upstream
 * (GHSA-mrhx-c7xc-m3w5) and the API moved to zod 4 the same day; this stays
 * as a cap that doesn't depend on any one library, and on every schema
 * remembering its .max().
 *
 * No form sends a list longer than 500 (candidate groups, matching), and the
 * big uploads (photos, backups, CSVs) are single strings, which this ignores.
 */
export const MAX_ARRAY_ITEMS = 1_000;
export const MAX_TOTAL_ITEMS = 20_000;

/** Why the body is refused, or null if it is fine. */
export function jsonShapeProblem(body: unknown): string | null {
  const pending: unknown[] = [body];
  let total = 0;
  while (pending.length) {
    const value = pending.pop();
    // A raw body (a Buffer) is bytes, not items.
    if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) continue;
    const items = Array.isArray(value) ? value : Object.values(value);
    if (Array.isArray(value) && value.length > MAX_ARRAY_ITEMS) {
      return `a list of ${value.length} items (the most is ${MAX_ARRAY_ITEMS})`;
    }
    total += items.length;
    if (total > MAX_TOTAL_ITEMS) return `over ${MAX_TOTAL_ITEMS} items and keys`;
    for (const item of items) {
      if (item !== null && typeof item === 'object') pending.push(item);
    }
  }
  return null;
}

/** After the body parsers: a 413 for a body jsonShapeProblem() refuses. */
export function limitJsonShape(req: Request, res: Response, next: NextFunction): void {
  const problem = jsonShapeProblem(req.body);
  if (!problem) return next();
  console.warn(`[BODY] refused ${req.method} ${req.path}: ${problem}`);
  res.status(413).json({ ok: false, error: 'Too many items in the request' });
}
