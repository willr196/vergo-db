/**
 * Staff training content (config/training.ts) and its marking. Pure.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { trainingModules, findModule, markQuiz, publicModule, PASS_MARK, TRAINING_INDEX, TRAINING_PATH } from '../config/training';
import { courseState } from '../training/state';
import { VIEW_ROUTES } from '../site/view';

const CTX = { minimumHours: 4, holidayPercent: 12.07, timesheetDays: 14, payFrequency: 'monthly' };
const modules = trainingModules(CTX);

test('courses are well formed: unique keys and questions, answers in range, a pass is possible', () => {
  const keys = new Set<string>();
  for (const m of modules) {
    assert.ok(!keys.has(m.key), `unique key ${m.key}`);
    keys.add(m.key);
    assert.match(m.key, /^[a-z0-9-]+$/);
    assert.ok(m.lessons.length >= 3, `${m.key}: lessons`);
    assert.ok(m.quiz.length >= 5, `${m.key}: at least five questions`);
    assert.ok(m.short && m.title && m.summary && m.forWho && m.minutes > 0);
    const ids = new Set<string>();
    for (const q of m.quiz) {
      assert.ok(!ids.has(q.id), `${m.key}: unique question ${q.id}`);
      ids.add(q.id);
      assert.ok(q.options.length >= 2 && q.options.length <= 6, `${m.key}/${q.id}: options`);
      assert.ok(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < q.options.length, `${m.key}/${q.id}: answer in range`);
      assert.equal(new Set(q.options).size, q.options.length, `${m.key}/${q.id}: no repeated option`);
      assert.ok(q.why.length > 10, `${m.key}/${q.id}: says why`);
    }
    // One wrong answer still passes on every course of five or more questions.
    assert.ok(Math.round(((m.quiz.length - 1) / m.quiz.length) * 100) >= PASS_MARK, `${m.key}: one slip passes`);
  }
  assert.equal(modules.filter((m) => m.startHere).length, 1, 'one course to start with');
  assert.equal(modules[0].startHere, true, 'and it comes first');
});

test('the words: no typed pay figures, short paragraphs', () => {
  for (const m of modules) {
    const text = JSON.stringify(m);
    assert.ok(!/£\s?\d/.test(text), `${m.key}: no typed £ figure`);
    for (const l of m.lessons) {
      for (const p of l.body) {
        const sentences = p.split(/(?<=[.!?”])\s+(?=[A-Z“])/).length;
        assert.ok(sentences <= 3, `${m.key} / ${l.title}: at most three sentences in a paragraph: ${p}`);
      }
    }
  }
});

test('the first course quotes config, not typed figures', () => {
  const m = findModule({ ...CTX, minimumHours: 5, holidayPercent: 9.5, payFrequency: 'weekly' }, 'first-shift')!;
  const text = JSON.stringify(m);
  assert.ok(text.includes('usually five'));
  assert.ok(text.includes('(9.5%)'));
  assert.ok(text.includes('paid weekly'));
  const q = m.quiz.find((x) => x.id === 'minimum')!;
  assert.equal(q.options[q.answer], '5');
});

test('marking: a pass explains, a fail only says which, bad input is refused', () => {
  const m = findModule(CTX, 'allergens')!;
  const right = Object.fromEntries(m.quiz.map((q) => [q.id, q.answer]));
  const all = markQuiz(m, right)!;
  assert.equal(all.score, 100);
  assert.equal(all.passed, true);
  assert.ok(all.results.every((r) => r.correct && r.why));

  const two = { ...right, [m.quiz[0].id]: (m.quiz[0].answer + 1) % m.quiz[0].options.length, [m.quiz[1].id]: (m.quiz[1].answer + 1) % m.quiz[1].options.length };
  const failed = markQuiz(m, two)!;
  assert.equal(failed.passed, false);
  assert.equal(failed.correct, m.quiz.length - 2);
  assert.ok(failed.results.every((r) => r.answer === undefined && r.why === undefined));

  const missing = { ...right };
  delete missing[m.quiz[0].id];
  assert.equal(markQuiz(m, missing), null, 'every question');
  assert.equal(markQuiz(m, { ...missing, nope: 0 }), null, 'no made-up questions');
  assert.equal(markQuiz(m, { ...right, [m.quiz[0].id]: 99 }), null, 'an option that exists');
});

test('what staff see before a pass has no answers', () => {
  for (const m of modules) {
    const text = JSON.stringify(publicModule(m).quiz);
    assert.ok(!/"answer"|"why"/.test(text), m.key);
  }
});

test('course state: new, failed, passed, and passed an older version', () => {
  const m = { version: 2 };
  const at = (d: string) => new Date(`${d}T12:00:00Z`);
  assert.equal(courseState(m, []).status, 'new');
  assert.equal(courseState(m, [{ id: 'a', moduleKey: 'x', version: 2, score: 50, passed: false, createdAt: at('2026-12-01') }]).status, 'failed');
  const s = courseState(m, [
    { id: 'a', moduleKey: 'x', version: 2, score: 50, passed: false, createdAt: at('2026-12-01') },
    { id: 'b', moduleKey: 'x', version: 2, score: 100, passed: true, createdAt: at('2026-12-02') },
    { id: 'c', moduleKey: 'x', version: 2, score: 60, passed: false, createdAt: at('2026-12-03') },
  ]);
  assert.equal(s.status, 'passed', 'a later fail does not undo a pass');
  assert.equal(s.resultId, 'b');
  assert.equal(s.attempts, 3);
  assert.equal(s.lastScore, 60);
  assert.equal(courseState(m, [{ id: 'a', moduleKey: 'x', version: 1, score: 100, passed: true, createdAt: at('2026-12-01') }]).status, 'outdated');
});

test('every course has a page in the staff area', () => {
  const paths = new Set(VIEW_ROUTES.map((r) => r.path));
  assert.ok(paths.has(TRAINING_PATH));
  for (const c of TRAINING_INDEX) assert.ok(paths.has(c.path), c.path);
  assert.equal(TRAINING_INDEX.length, modules.length);
});
