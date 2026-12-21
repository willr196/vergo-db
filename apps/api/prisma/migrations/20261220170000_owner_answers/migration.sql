-- The owner's answers, 20 December 2026: the New Year's Eve surcharge starts at
-- 10pm (was 7pm) and is shown rather than quoted, and the Google rating line
-- goes on with 3 reviews at 5.0. Only where a row still holds the old default,
-- so anything edited in Admin > Site content stands. Running it twice changes
-- nothing.

UPDATE "SiteSetting" SET "value" = jsonb_set("value"::jsonb, '{newYearsEveFromHour}', '22'), "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'terms' AND "value"::jsonb ->> 'newYearsEveFromHour' = '19';

UPDATE "SiteSetting" SET "value" = "value"::jsonb || '{"googleRating": "5.0", "googleReviewCount": "3"}'::jsonb, "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'brand' AND COALESCE("value"::jsonb ->> 'googleRating', '') = '' AND COALESCE("value"::jsonb ->> 'googleReviewCount', '') = '';

UPDATE "Faq" SET
  "question" = 'What does New Year''s Eve cost?',
  "answer" = 'The usual hourly rates, with {{NYE_UPLIFT_PCT}}% more from {{NYE_FROM}} until the team finishes. That replaces the after-midnight rate, so you never pay both.',
  "updatedAt" = CURRENT_TIMESTAMP
WHERE "pageKey" = 'special-events/new-years-eve'
  AND "question" = 'Why is New Year''s Eve quoted rather than priced?'
  AND "answer" = 'It''s the busiest night of the year for event staff. We quote on the date, the hours and the team you need.';
