/**
 * Where a person stands on one course, from their attempts at it. Pure: the
 * staff API, People > Training and the unit tests all use it.
 */

import type { TrainingModule } from '../config/training';

export type CourseStatus = 'passed' | 'outdated' | 'failed' | 'new';

export interface CourseState {
  status: CourseStatus;
  /** The latest pass, any version. */
  passedAt: string | null;
  passedVersion: number | null;
  passedScore: number | null;
  resultId: string | null;
  attempts: number;
  lastAttemptAt: string | null;
  lastScore: number | null;
}

export type TrainingRow = { id: string; moduleKey: string; version: number; score: number; passed: boolean; createdAt: Date };

/** One course's state from that person's attempts at it (any order). */
export function courseState(m: Pick<TrainingModule, 'version'>, rows: TrainingRow[]): CourseState {
  const sorted = [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const pass = sorted.find((r) => r.passed) ?? null;
  const last = sorted[0] ?? null;
  let status: CourseStatus = 'new';
  if (pass && pass.version >= m.version) status = 'passed';
  else if (pass) status = 'outdated';
  else if (last) status = 'failed';
  return {
    status,
    passedAt: pass ? pass.createdAt.toISOString() : null,
    passedVersion: pass ? pass.version : null,
    passedScore: pass ? pass.score : null,
    resultId: pass ? pass.id : null,
    attempts: sorted.length,
    lastAttemptAt: last ? last.createdAt.toISOString() : null,
    lastScore: last ? last.score : null,
  };
}
