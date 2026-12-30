/**
 * The photos of our work (site/workPhotos.ts): the sizes the pages give the
 * browser are the files' own, every page that shows one gives it a frame,
 * alt text and a size, and the case studies run in their set order. /hire
 * has a strip of three under its hero, /book one banner above the form.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WORK_PHOTOS } from '../site/workPhotos';
import { renderView } from '../site/view';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const sharp = require('sharp');
const DIR = path.join(process.cwd(), 'public', 'images', 'work');

test('each photo has its four files, at the sizes the pages say, under 300 KB', async () => {
  for (const [name, photo] of Object.entries(WORK_PHOTOS)) {
    for (const [suffix, width] of [['', photo.width], ['-800', photo.smallWidth]] as const) {
      for (const ext of ['webp', 'jpg']) {
        const file = path.join(DIR, `${name}${suffix}.${ext}`);
        assert.ok(fs.existsSync(file), file);
        const meta = await sharp(file).metadata();
        assert.equal(meta.width, width, `${name}${suffix}.${ext} width`);
        if (!suffix) assert.equal(meta.height, photo.height, `${name}.${ext} height`);
        assert.equal(meta.exif, undefined, `${name}${suffix}.${ext} carries no metadata`);
        assert.ok(fs.statSync(file).size < 300 * 1024, `${name}${suffix}.${ext} is under 300 KB`);
      }
    }
  }
  // Nothing in the folder that isn't listed.
  const listed = new Set(Object.keys(WORK_PHOTOS));
  for (const f of fs.readdirSync(DIR)) {
    assert.ok(listed.has(f.replace(/(-800)?\.(webp|jpg)$/, '')), `unlisted ${f}`);
  }
});

/** Every <img> in a page, with its attributes. */
function images(html: string) {
  return [...html.matchAll(/<img\s([^>]*)>/g)].map((m) => Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]])));
}

test('the homepage case studies run in order, three with photos, one text only; production catering sits under Regular staffing', () => {
  const html = renderView('index', { path: '/' });
  const section = html.slice(html.indexOf('id="our-work"'), html.indexOf('</section>', html.indexOf('id="our-work"')));
  const heads = [...section.matchAll(/<h3 class="cs-strip-head">([\s\S]*?)<\/h3>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
  assert.deepEqual(heads, [
    'Trade show · ExCeL London',
    'Halloween · London',
    'Private parties · London',
    'Private event · Mayfair',
  ]);
  // Moved beside Regular staffing (website brief, 23 Dec 2026), its scale from the content source.
  const services = html.slice(html.indexOf('class="gr-services-list"'), html.indexOf('</ul>', html.indexOf('class="gr-services-list"')));
  const proof = services.slice(services.indexOf('class="gr-service-proof"'));
  assert.ok(services.indexOf('Regular staffing') < services.indexOf('class="gr-service-proof"'));
  assert.match(proof, /Film and TV production catering, London/);
  assert.match(proof, /Recurring: 100\+ staff hours a week/);
  assert.doesNotMatch(proof, /You run the kitchen and the menu; we supply and brief the staff\./);
  const imgs = images(section);
  assert.deepEqual(imgs.map((i) => i.alt), [
    'VERGO team in black suits at a trade show at ExCeL London',
    'VERGO scare actor in a zombie prisoner costume and special-effects makeup',
    'VERGO waiter serving food at a private party',
  ]);
  for (const img of imgs) {
    assert.equal(img.loading, 'lazy');
    assert.equal(img.decoding, 'async');
    assert.ok(Number(img.width) > 0 && Number(img.height) > 0, 'sized');
    assert.match(img.srcset, /-800\.jpg \d+w, \/images\/work\/[\w-]+\.jpg \d+w/);
  }
  assert.deepEqual(imgs.map((i) => i.style), ['object-position: center 45%', 'object-position: center 25%', 'object-position: center 25%']);
  assert.equal((section.match(/<source type="image\/webp"/g) || []).length, 3);
  // The text-only entries carry no empty frame.
  assert.equal((section.match(/class="work-photo/g) || []).length, 3);
  assert.equal((section.match(/callsheet-strip--photo/g) || []).length, 3);
  assert.doesNotMatch(section, /production catering/i, "shown under Regular staffing instead");
});

test('/work shows the trade show crew under its hero', () => {
  const html = renderView('work', { path: '/work' });
  const imgs = images(html).filter((i) => (i.src || '').startsWith('/images/work/'));
  assert.deepEqual(imgs.map((i) => [i.src, i.alt]), [['/images/work/trade-show-crew-800.jpg', 'VERGO event staff at a trade show']]);
  assert.ok(html.indexOf('trade-show-crew') < html.indexOf('id="get-heading"'));
});

test('/hire shows three captioned photos between the hero and "Our staff"', () => {
  const html = renderView('hire', { path: '/hire' });
  const strip = html.slice(html.indexOf('class="shell hire-photos"'), html.indexOf('id="roles-heading"'));
  assert.ok(html.indexOf('<h1>') < html.indexOf('class="shell hire-photos"'));
  const imgs = images(strip);
  assert.deepEqual(imgs.map((i) => [i.src, i.alt, i.style]), [
    ['/images/work/stand-host-800.jpg', 'VERGO host welcoming a visitor to a trade show stand', 'object-position: center 35%'],
    ['/images/work/corporate-reception-800.jpg', 'Drinks and canapés set out at a corporate reception in London', 'object-position: center 50%'],
    ['/images/work/halloween-makeup-artist-800.jpg', 'Makeup artist adding zombie makeup to a VERGO scare actor in costume', 'object-position: center 30%'],
  ]);
  for (const img of imgs) {
    assert.equal(img.loading, 'lazy');
    assert.equal(img.decoding, 'async');
    assert.ok(Number(img.width) > 0 && Number(img.height) > 0, 'sized');
  }
  const captions = [...strip.matchAll(/<figcaption>([^<]*)<\/figcaption>/g)].map((m) => m[1]);
  assert.deepEqual(captions, ['Front of house, trade show', 'Drinks and canapés, corporate reception', 'Makeup and scare actors, Halloween']);
  assert.equal((strip.match(/<source type="image\/webp"/g) || []).length, 3);
});

test('/book shows the trade show host above the form, loaded at once, with no caption', () => {
  const html = renderView('book', { path: '/book' });
  const imgs = images(html).filter((i) => (i.src || '').startsWith('/images/work/'));
  assert.equal(imgs.length, 1);
  const [img] = imgs;
  assert.equal(img.src, '/images/work/trade-show-host-800.jpg');
  assert.equal(img.alt, 'VERGO host talking with a visitor at a trade show stand');
  assert.equal(img.style, 'object-position: center 30%');
  assert.equal(img.loading, 'eager');
  assert.equal(img.fetchpriority, 'high');
  assert.equal(img.decoding, 'async');
  const at = html.indexOf('trade-show-host');
  assert.ok(html.indexOf('class="lede"') < at && at < html.indexOf('class="book-plan-link"'));
  assert.ok(at < html.indexOf('id="bookForm"'));
  assert.match(html, /class="work-photo work-photo--banner"/);
  assert.doesNotMatch(html.slice(at, html.indexOf('</figure>', at)), /figcaption/);
});

test('the photos stay off the pages that do not show them', () => {
  const html = renderView('work', { path: '/work' });
  assert.doesNotMatch(html, /stand-host|corporate-reception|halloween-makeup|trade-show-host|halloween-reaper/);
});

test('the planner opens with no work photos and no review, only the four staff squares (owner, 30 Dec 2026)', () => {
  for (const [page, path] of [['index', '/'], ['plan', '/plan']] as const) {
    const html = renderView(page, { path });
    const hero = html.slice(html.indexOf('data-planner-hero'), html.indexOf('class="sheet-stage"'));
    assert.doesNotMatch(hero, /images\/work|<blockquote|planner-reel|planner-review/, page);
  }
});

test("the one-line review beside a decision is the opening of a review the homepage shows, never words of its own", () => {
  const html = renderView('index', { path: '/' });
  const page = renderView('our-work', { path: '/our-work' });
  const fig = page.slice(page.indexOf('class="lead-review"'), page.indexOf('</figure>', page.indexOf('class="lead-review"')));
  const quote = (fig.match(/<blockquote><p>“([^”]+)”<\/p><\/blockquote>/) || [])[1];
  assert.ok(quote && quote.length <= 120, 'a short line in the hero');
  const reviews = html.slice(html.indexOf('class="gr-reviews-list"'));
  // The same words open one of the reviews further down (HTML-escaped the same way).
  assert.match(reviews, new RegExp('<blockquote><p>' + quote.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});
