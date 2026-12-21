import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enquirySource, sourceBucket, DIRECT, INTERNAL } from '../services/enquirySource';
import { waitingFor } from '../services/inboxWaiting';

const HOSTS = ['vergoltd.com', 'www.vergoltd.com'];

test('a visitor from Google search who sends the homepage planner', () => {
  assert.deepEqual(enquirySource({ page: '/', referrer: 'https://www.google.co.uk/' }, undefined, HOSTS), {
    cameFrom: 'Google search', fromPage: '/',
  });
});

test('an ad click id wins over the referrer, and campaign tags are kept', () => {
  const s = enquirySource({ page: '/hire/bar-staff?gclid=abc&utm_source=google&utm_medium=cpc&utm_campaign=xmas', referrer: 'https://www.google.com/' }, undefined, HOSTS);
  assert.equal(s?.cameFrom, 'Google Ads');
  assert.equal(s?.fromPage, '/hire/bar-staff');
  assert.equal(s?.campaign, 'google / cpc / xmas');
});

test('campaign tags name the source, and a paid medium says so', () => {
  assert.equal(enquirySource({ page: '/?utm_source=instagram&utm_medium=social' }, undefined, HOSTS)?.cameFrom, 'Instagram');
  assert.equal(enquirySource({ page: '/?utm_source=ig&utm_medium=paid_social' }, undefined, HOSTS)?.cameFrom, 'Instagram (paid)');
  assert.equal(enquirySource({ page: '/?utm_source=Venue-Newsletter' }, undefined, HOSTS)?.cameFrom, 'Venue-Newsletter');
});

test('social, AI and other sites by host; anything else by its name', () => {
  const from = (referrer: string) => enquirySource({ page: '/', referrer }, undefined, HOSTS)?.cameFrom;
  assert.equal(from('https://l.instagram.com/?u=x'), 'Instagram');
  assert.equal(from('https://m.facebook.com/'), 'Facebook');
  assert.equal(from('https://chatgpt.com/'), 'ChatGPT');
  assert.equal(from('https://t.co/abc'), 'X (Twitter)');
  assert.equal(from('https://www.hitched.co.uk/some/page?x=1'), 'hitched.co.uk');
  // Under google.com and yahoo.com, but not searches.
  assert.equal(from('https://mail.google.com/'), 'Email');
  assert.equal(from('https://mail.yahoo.com/'), 'Email');
  assert.equal(from('https://gemini.google.com/'), 'Gemini');
  assert.equal(from('https://uk.search.yahoo.com/'), 'Yahoo search');
});

test('no referrer is Direct; our own site is an internal hop with the page before', () => {
  assert.equal(enquirySource({ page: '/', referrer: '' }, undefined, HOSTS)?.cameFrom, DIRECT);
  assert.deepEqual(enquirySource({ page: '/', referrer: 'https://vergoltd.com/hire/' }, undefined, HOSTS), {
    cameFrom: INTERNAL, fromPage: '/', viaPage: '/hire',
  });
});

test('an older page with no sentFrom falls back to the Referer header for the page', () => {
  const s = enquirySource(undefined, 'https://vergoltd.com/book?utm_source=google&utm_medium=cpc', HOSTS);
  assert.equal(s?.fromPage, '/book');
  assert.equal(s?.cameFrom, 'Google (paid)');
  // Someone else's site as the Referer is not taken as our page.
  assert.deepEqual(enquirySource(undefined, 'https://evil.example/?utm_source=x', HOSTS), { cameFrom: DIRECT });
});

test('a request with neither sentFrom nor a Referer records nothing', () => {
  assert.equal(enquirySource(undefined, undefined, HOSTS), null);
});

test('junk is ignored, and nothing but the host of the referrer is kept', () => {
  assert.deepEqual(enquirySource({ page: 42, referrer: 'javascript:alert(1)' }, undefined, HOSTS), { cameFrom: DIRECT });
  const s = enquirySource({ page: '/?email=someone@example.com', referrer: 'https://www.google.com/search?q=private' }, undefined, HOSTS);
  assert.equal(JSON.stringify(s).includes('someone'), false);
  assert.equal(JSON.stringify(s).includes('private'), false);
});

test('sourceBucket reads details, and older enquiries count as not recorded', () => {
  assert.equal(sourceBucket({ cameFrom: 'Google search' }), 'Google search');
  assert.equal(sourceBucket({ venue: 'x' }), 'Not recorded');
  assert.equal(sourceBucket(null), 'Not recorded');
});

test('waitingFor: hours under two days, then days', () => {
  const now = new Date('2026-12-14T09:00:00Z');
  assert.equal(waitingFor(new Date('2026-12-13T08:00:00Z'), now), '25 hours');
  assert.equal(waitingFor(new Date('2026-12-14T08:00:00Z'), now), '1 hour');
  assert.equal(waitingFor(new Date('2026-12-10T09:00:00Z'), now), '4 days');
});
