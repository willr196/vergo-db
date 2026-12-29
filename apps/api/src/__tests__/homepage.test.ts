/**
 * The homepage's persuasion is only ever the terms: the ticks under How it works, "Before you
 * book" and the closing line come from config and Admin > Site content, never typed copy.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.JWT_SECRET ||= 'test-secret-0123456789-abcdefghij';
process.env.SESSION_SECRET ||= 'test-session-0123456789-abcdefghij';
process.env.DATABASE_URL ||= 'postgresql://user:pass@127.0.0.1:1/none';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { renderView } = require('../site/view') as typeof import('../site/view');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PRICING, SITE_TERMS } = require('../config/pricing') as typeof import('../config/pricing');

const strip = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const between = (html: string, from: string, to: string) => { const i = html.indexOf(from); assert.ok(i >= 0, `has ${from}`); return html.slice(i, html.indexOf(to, i)); };

test("the ticks under How it works give the no-show promise's replacement and pay sentences, and no hourly rate shows anywhere on the page", () => {
  const html = renderView('index', { path: '/' });
  const ticks = strip(between(html, 'class="gr-trust"', '</ul>'));
  // The owner took the rate off the homepage (21 Dec 2026): it's on /hire, and a plan gives an estimate.
  assert.doesNotMatch(strip(html.slice(html.indexOf('<main'), html.indexOf('</main>'))), /£[\d.]+\s*(\/|an |per )\s*h(ou)?r/);
  const paid = (SITE_TERMS.noShowPromise.match(/[^.]*\bpay\b[^.]*\./i) || [''])[0].trim();
  assert.ok(paid, 'the default promise has a pay sentence');
  // Never the bare sentence: next to the minimum it would read as a contradiction.
  // Built from the promise (Admin > Site content), so it stays in step with the terms page.
  const replacement = (SITE_TERMS.noShowPromise.match(/\breplacement\b[^.]*\./i) || [''])[0].trim();
  assert.ok(replacement, 'the default promise has a replacement clause');
  assert.ok(ticks.includes(`If someone drops out, we arrange a ${replacement} ${paid}`), ticks);
  assert.ok(ticks.includes('If someone drops out, we arrange a replacement wherever we can. You only pay for hours actually worked.'), ticks);
  // The opening is the headline and the booking ribbon alone (owner, 28 Dec 2026); the ticks sit under How it works.
  const hero = between(html, 'data-planner-hero', 'class="sheet-stage"');
  assert.doesNotMatch(hero, /gr-trust|blockquote|<img|Google/);
  assert.ok(html.indexOf('class="gr-steps-list"') < html.indexOf('class="gr-trust"'));
});

test('the curtains are decoration: hidden from screen readers, outside the planner form, and never waited on', () => {
  for (const page of ['index', 'plan'] as const) {
    const html = renderView(page, { path: page === 'index' ? '/' : '/' + page });
    assert.equal(html.match(/data-curtains/g)?.length, 1, page);
    assert.match(html, /<div class="curtains" data-curtains aria-hidden="true">/);
    assert.match(html, /\/pages\/css\/curtains\.css/);
    assert.ok(html.indexOf('data-curtains') > html.indexOf('data-planner-live'), 'after the planner section');
    assert.ok(!/curtains-arrive|data-gates/.test(html), 'only palette.js turns the arrival on, so no JavaScript means no curtains');
  }
});

test('/book shows its form straight away: no curtains, no arrival', () => {
  const html = renderView('book', { path: '/book' });
  assert.ok(!/data-curtains|curtains\.css|curtains-arrive/.test(html), 'no curtains on /book');
  assert.match(html, /id="bookForm"/);
  const palette = fs.readFileSync(path.join(__dirname, '../../../public/pages/js/palette.js'), 'utf8');
  assert.ok(!/\/book/.test(palette.replace(/\/\/.*$/gm, '')), 'palette.js turns the arrival on for the homepage only');
  const book = fs.readFileSync(path.join(__dirname, '../../../public/pages/js/book.js'), 'utf8');
  assert.ok(!/curtain/i.test(book), 'book.js has no curtain code');
});

test('Before you book answers drop-outs, cancelling and cost from the terms, then the close confirms in writing', () => {
  const html = renderView('index', { path: '/' });
  const faq = strip(between(html, 'class="gr-faq-list"', '</section>'));
  assert.ok(faq.includes(`What if someone drops out? ${SITE_TERMS.noShowPromise}${SITE_TERMS.noShowExtra}`), faq);
  assert.ok(faq.includes(`Can I cancel? ${SITE_TERMS.cancellation}`), faq);
  assert.ok(faq.includes(`What does it cost? It depends on the team and the hours, with a ${PRICING.minimumChargeHours}-hour minimum.`), faq);
  assert.match(between(html, 'class="gr-faq-list"', '</section>'), /<a href="\/hire">/);
  const close = strip(between(html, '<p class="gr-closing-assure"', '</p>') + '</p>');
  assert.equal(close, SITE_TERMS.confirmationPromise);
  // Order: the questions come straight before the closing call.
  assert.ok(html.indexOf('gr-founder') < html.indexOf('gr-faq') && html.indexOf('gr-faq') < html.indexOf('gr-closing'));
});

test('the first screen is the booking ribbon, See my plan and two plain-link shortcuts; then three rows and one quiet line (website brief, 23 Dec 2026)', () => {
  const html = renderView('index', { path: '/' });
  const hero = between(html, 'data-planner-hero', 'class="sheet-stage"');
  assert.match(hero, /<h1[^>]*>Event and hospitality staff in London and Birmingham<\/h1>/);
  assert.match(hero, /<p class="planner-shortcuts"><a href="\/book">Already have a brief\?<\/a> <span aria-hidden="true">·<\/span> <a href="\/message\?context=Regular%20staff">Need regular staff\?<\/a><\/p>/);
  const services = between(html, 'class="gr-services-list"', '</section>');
  const words = [...services.matchAll(/<span class="gr-service-word">([^<]*)</g)].map((m) => m[1]);
  assert.deepEqual(words, ['Staff', 'Events', 'Regular staffing']);
  assert.match(services, /<a class="gr-service" href="\/hire">/);
  assert.match(services, /href="\/hire\/weddings">Weddings<\/a>[\s\S]*href="\/hire\/corporate-events">Corporate events<\/a>/);
  assert.match(services, /<a class="gr-service" href="\/hire\/regular-staff">/);
  assert.match(services, /Planning something different\? <a href="\/message\?context=Something%20different" data-preset-event="custom">/);
  assert.doesNotMatch(strip(services), /Experiences|Hospitality\.|find the people/);
  // One regular-staff route on the page, not three.
  assert.equal((html.match(/context=Regular%20staff/g) || []).length, 1, 'the shortcut; the row goes to the service page');
});

test('/message?context=Regular staff is a short regular brief: no guests, date, upload or account, and no weekly price', () => {
  const html = renderView('message', { path: '/message' }, { messageContext: 'Regular staff' });
  const main = between(html, '<main', '</main>');
  assert.match(main, /<h1>Regular staff<\/h1>/);
  for (const name of ['regularRole', 'regularSite', 'regularHours', 'regularHow', 'regularShifts', 'regularStart', 'regularReach', 'reply']) {
    assert.match(main, new RegExp(`name="${name}"`), name);
  }
  assert.match(main, /paste your rota as plain text/);
  assert.doesNotMatch(main, /type="file"|type="date"|guests|password|sign in|create an account/i);
  assert.doesNotMatch(strip(main), /£|discount|per week:/i);
  assert.match(strip(main), /We'll check availability and the commercial terms/);
  // The plain message page is unchanged without the context.
  const plain = between(renderView('message', { path: '/message' }), '<main', '</main>');
  assert.match(plain, /<h1>Message us<\/h1>/);
  assert.doesNotMatch(plain, /data-regular/);
});
