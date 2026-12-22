/**
 * The homepage's persuasion is only ever the terms: the ticks under How it works, "Before you
 * book" and the closing line come from config and Admin > Site content, never typed copy.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET ||= 'test-secret-0123456789-abcdefghij';
process.env.SESSION_SECRET ||= 'test-session-0123456789-abcdefghij';
process.env.DATABASE_URL ||= 'postgresql://user:pass@127.0.0.1:1/none';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { renderView } = require('../site/view') as typeof import('../site/view');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PRICING, SITE_TERMS } = require('../config/pricing') as typeof import('../config/pricing');

const strip = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const between = (html: string, from: string, to: string) => { const i = html.indexOf(from); assert.ok(i >= 0, `has ${from}`); return html.slice(i, html.indexOf(to, i)); };

test("the ticks under How it works give the no-show promise's pay sentence, and no hourly rate shows anywhere on the page", () => {
  const html = renderView('index', { path: '/' });
  const ticks = strip(between(html, 'class="gr-trust"', '</ul>'));
  // The owner took the rate off the homepage (21 Dec 2026): it's on /hire, and a plan gives an estimate.
  assert.doesNotMatch(strip(html.slice(html.indexOf('<main'), html.indexOf('</main>'))), /£[\d.]+\s*(\/|an |per )\s*h(ou)?r/);
  const paid = (SITE_TERMS.noShowPromise.match(/[^.]*\bpay\b[^.]*\./i) || [''])[0].trim();
  assert.ok(paid, 'the default promise has a pay sentence');
  // Never the bare sentence: next to the minimum it would read as a contradiction.
  assert.ok(ticks.includes(`If someone drops out, ${paid.replace(/^You\b/, 'you')}`), ticks);
  // The opening is the sentence and See my plan alone (owner, 22 Dec 2026); the ticks sit under How it works.
  const hero = between(html, 'data-planner-hero', 'data-ticket');
  assert.doesNotMatch(hero, /gr-trust|blockquote|<img|Google/);
  assert.ok(html.indexOf('class="gr-steps-list"') < html.indexOf('class="gr-trust"'));
});

test('the curtains are decoration: hidden from screen readers, outside the planner form, and never waited on', () => {
  for (const page of ['index', 'plan', 'book'] as const) {
    const html = renderView(page, { path: page === 'index' ? '/' : '/' + page });
    assert.equal(html.match(/data-curtains/g)?.length, 1, page);
    assert.match(html, /<div class="curtains" data-curtains aria-hidden="true">/);
    assert.match(html, /\/pages\/css\/curtains\.css/);
    if (page !== 'book') assert.ok(html.indexOf('data-curtains') > html.indexOf('data-planner-live'), 'after the planner section');
    assert.ok(!/curtains-arrive|data-gates/.test(html), 'only palette.js turns the arrival on, so no JavaScript means no curtains');
  }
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
