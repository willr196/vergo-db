import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// The admin pages' house rules (CLAUDE.md, "Admin Panel") that a page can break
// without any error showing.

const publicDir = path.resolve(process.cwd(), 'public');
const read = (dir: string, match: RegExp) =>
  fs.readdirSync(path.join(publicDir, dir)).filter((f) => match.test(f)).map((f) => ({
    name: path.posix.join(dir, f),
    text: fs.readFileSync(path.join(publicDir, dir, f), 'utf8').replace(/\r\n/g, '\n'),
  }));

const pages = read('.', /^admin.*\.html$/);
const scripts = [...read('js', /^admin.*\.js$/), ...read('pages/js', /^admin.*\.js$/)];
const styles = read('pages/css', /^admin.*\.css$/).map((s) => s.text).join('\n');

test('every button and badge style used in the admin exists', () => {
  const missing = new Set<string>();
  for (const { name, text } of [...pages, ...scripts]) {
    for (const [cls] of text.matchAll(/(?<![\w-])btn-(?!group)[a-z]+(?:-[a-z]+)*(?![\w-])/g)) {
      // Ids and data-actions share the prefix; only class lists count.
      const inClass = new RegExp(`class(?:Name)?=?[^\\n]{0,60}\\bbtn\\b[^"'\\n]*\\b${cls}\\b`).test(text);
      if (inClass && !styles.includes(`.${cls}`)) missing.add(`${name}: .${cls}`);
    }
  }
  assert.deepEqual([...missing], []);
});

test('no browser dialogs and no leftover debug logging', () => {
  for (const { name, text } of scripts) {
    const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(code, /(?<![\w.$])(?:window\.)?(?:alert|confirm|prompt)\((?!\))/, `${name}: use AdminCore.confirm / AdminCore.ask`);
    // AdminCore.toast logs until the toast stack is on the page.
    if (name !== 'js/admin-core.js') assert.doesNotMatch(code, /console\.(?:log|debug)\(/, `${name}: console.log left in`);
  }
});

test('a table shown as cards on a phone names every column but its tick box and buttons', () => {
  let found = 0;
  for (const { name, text } of pages) {
    for (const [, head] of text.matchAll(/<table class="as-cards">\s*<thead>([\s\S]*?)<\/thead>/g)) {
      found++;
      const names = [...head.matchAll(/<th([^>]*)>([\s\S]*?)<\/th>/g)]
        .filter(([, attrs]) => !attrs.includes('checkbox-col'))
        .map(([, , inner]) => inner.replace(/<span[\s\S]*?<\/span>/g, '').trim());
      names.slice(0, -1).forEach((n, i) => assert.ok(n, `${name}: column ${i + 1} has no name`));
    }
  }
  assert.ok(found >= 12, `expected the list pages' tables, found ${found}`);
});
