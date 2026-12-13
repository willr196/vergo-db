/**
 * Our work (site/workPages.ts): every kind of work has a page in the sitemap,
 * its copy keeps the service pages' rules, and Recent work entries file
 * themselves onto the right pages. Pure, no database.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { WORK_PAGES, workFor, workPagePath, workPageForEntry, fallbackEvidence } from '../site/workPages';
import { WORK_PHOTOS } from '../site/workPhotos';
import { SERVICE_PAGES } from '../site/servicePages';
import { PAGES } from '../site/sitemap';
import { VIEW_ROUTES } from '../site/view';

test('the four kinds of work, each with a route and a sitemap entry', () => {
  assert.deepEqual(WORK_PAGES.map((p) => p.slug), ['themed-events', 'cocktails-and-bartending', 'waiting-and-hosting', 'kitchen-work']);
  const sitemap = new Set(PAGES.map((p) => p.path));
  const routes = new Set(VIEW_ROUTES.map((r) => r.path));
  for (const path of ['/our-work', ...WORK_PAGES.map(workPagePath)]) {
    assert.ok(sitemap.has(path), `${path} is missing from the sitemap`);
    assert.ok(routes.has(path), `${path} has no route`);
  }
});

test('the copy keeps the rules: titles, descriptions, two sentences, no typed price', () => {
  for (const p of WORK_PAGES) {
    assert.ok(p.title.endsWith('| VERGO Staffing') && p.title.length <= 60, `${p.slug}: title "${p.title}"`);
    assert.ok(p.description.length >= 70 && p.description.length <= 155, `${p.slug}: description is ${p.description.length} characters`);
    const paragraphs = [p.intro, p.card, ...p.sections.flatMap((s) => s.paragraphs)].map((t) => t.replace(/<[^>]+>/g, ''));
    for (const t of paragraphs) {
      assert.ok(!/£\s?\d/.test(t), `${p.slug}: a typed price in "${t}"`);
      const sentences = t.split(/(?<=[.!?])\s+(?=[A-Z"£0-9])/).filter((s) => s.trim());
      assert.ok(sentences.length <= 2, `${p.slug}: ${sentences.length} sentences in "${t.slice(0, 60)}"`);
    }
  }
  assert.equal(new Set(WORK_PAGES.map((p) => p.title)).size, WORK_PAGES.length, 'titles are unique');
});

test('photos are real files, with alt text; links go to real service pages', () => {
  const slugs = new Set(SERVICE_PAGES.map((p) => p.slug));
  for (const p of WORK_PAGES) {
    for (const ph of p.photos) {
      assert.ok(WORK_PHOTOS[ph.name], `${p.slug}: no photo called ${ph.name}`);
      assert.ok(ph.alt.length > 10, `${p.slug}: ${ph.name} needs alt text`);
    }
    for (const s of p.hire) assert.ok(slugs.has(s), `${p.slug}: no service page ${s}`);
    assert.ok(fallbackEvidence(p).text.length > 20, `${p.slug}: no fallback evidence`);
  }
});

test('Recent work entries file themselves onto the right page', () => {
  const entries = [
    { title: 'Halloween, London', detail: 'We’ve done Halloween events before.' },
    { title: 'Film and TV production catering, London', detail: 'Recurring kitchen staffing for a production caterer feeding cast and crew.' },
    { title: 'Trade show, ExCeL London', detail: 'Stand hosts and front of house for international exhibitors.' },
    { title: 'Bars, Soho', detail: 'Bar staff on a cocktail menu.' },
  ];
  const on = (slug: string) => workFor(WORK_PAGES.find((p) => p.slug === slug)!, entries).map((e) => e.title);
  assert.deepEqual(on('themed-events'), ['Halloween, London']);
  assert.deepEqual(on('kitchen-work'), ['Film and TV production catering, London']);
  assert.deepEqual(on('waiting-and-hosting'), ['Trade show, ExCeL London']);
  assert.deepEqual(on('cocktails-and-bartending'), ['Bars, Soho']);
  assert.equal(workPageForEntry(entries[0])?.slug, 'themed-events');
});
