import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTodoList } from '../services/todoList';

test('markdown checklist: headings are sections, [x] is done, the title is skipped', () => {
  const items = parseTodoList([
    '# VERGO to do',
    'Written 8 Dec. Paste this once.',
    '',
    '## You: keys',
    '- [ ] Create the key',
    '- [x] Add credit',
    '',
    '### Later',
    '* plain bullet',
    '1. numbered',
    '2) also numbered',
    'a bare line under a heading'
  ].join('\r\n'));
  assert.deepEqual(items, [
    { section: 'You: keys', title: 'Create the key', done: false },
    { section: 'You: keys', title: 'Add credit', done: true },
    { section: 'Later', title: 'plain bullet', done: false },
    { section: 'Later', title: 'numbered', done: false },
    { section: 'Later', title: 'also numbered', done: false },
    { section: 'Later', title: 'a bare line under a heading', done: false }
  ]);
});

test('no headings: bullets go under General, prose lines are ignored', () => {
  assert.deepEqual(parseTodoList('Some notes\n- one\n- [X] two'), [
    { section: 'General', title: 'one', done: false },
    { section: 'General', title: 'two', done: true }
  ]);
  assert.deepEqual(parseTodoList(''), []);
});
