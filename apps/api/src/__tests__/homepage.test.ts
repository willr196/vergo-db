/**
 * The homepage's persuasion is only ever the terms, said early: the hero's ticks, "Before you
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

test("the hero's ticks give the no-show promise's pay sentence, and no hourly rate shows anywhere on the page", () => {
  const html = renderView('index', { path: '/' });
  const ticks = strip(between(html, 'class="planner-trust"', '</ul>'));
  // The owner took the rate off the homepage (21 Dec 2026): it's on /hire, and a plan gives an estimate.
  assert.doesNotMatch(strip(html.slice(html.indexOf('<main'), html.indexOf('</main>'))), /£[\d.]+\s*(\/|an |per )\s*h(ou)?r/);
  const paid = (SITE_TERMS.noShowPromise.match(/[^.]*\bpay\b[^.]*\./i) || [''])[0].trim();
  assert.ok(paid, 'the default promise has a pay sentence');
  // Never the bare sentence: next to the minimum it would read as a contradiction.
  assert.ok(ticks.includes(`If someone drops out, ${paid.replace(/^You\b/, 'you')}`), ticks);
  // See my plan comes first; the ticks sit under it.
  assert.ok(html.indexOf('data-planner-go') < html.indexOf('class="planner-trust"'));
});

test('the gates are decoration: hidden from screen readers, outside the planner form, and never waited on', () => {
  for (const page of ['index', 'plan'] as const) {
    const html = renderView(page, { path: page === 'index' ? '/' : '/plan' });
    assert.equal(html.match(/data-gates/g)?.length, 1, page);
    assert.match(html, /<div class="gates" data-gates aria-hidden="true">/);
    assert.ok(html.indexOf('data-gates') > html.indexOf('data-planner-live'), 'after the planner section');
    assert.ok(!/gates-arrive/.test(html), 'only palette.js turns the arrival on, so no JavaScript means no gates');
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
