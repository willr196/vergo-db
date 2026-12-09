-- The December 2026 site audit.
--
-- A case study can carry one short line on its scale, shown under its detail
-- only when set. The content below is changed only where a row still holds the
-- old default, so anything edited in Admin > Site content stands. Running it
-- twice changes nothing.

ALTER TABLE "RecentWork" ADD COLUMN IF NOT EXISTS "scale" VARCHAR(120);

UPDATE "RecentWork" SET "scale" = 'Recurring: 100+ staff hours a week', "updatedAt" = CURRENT_TIMESTAMP
WHERE "title" = 'Film and TV production catering, London' AND "scale" IS NULL;

-- The New Year's Eve banner no longer says "now booking".
UPDATE "SeasonalPromo" SET "bannerText" = 'New Year’s Eve: ask about availability', "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'new-years-eve' AND "bannerText" IN ('New Year’s Eve staff: now booking', 'New Year''s Eve staff: now booking');

-- "then 14 days" said what is due within 14 days.
UPDATE "SiteSetting" SET "value" = jsonb_set("value"::jsonb, '{paymentTerms}', '"First booking upfront, then invoices due within 14 days."'), "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'terms' AND "value"::jsonb ->> 'paymentTerms' = 'First booking paid upfront, then 14 days.';

-- Cleaners and security read "Quoted per booking" on /hire's cards and in the rates alike.
UPDATE "SiteSetting" SET "value" = jsonb_set("value"::jsonb, '{seniorRolesQuoted}', '"Managers, cleaners and security quoted per booking."'), "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'terms' AND "value"::jsonb ->> 'seniorRolesQuoted' = 'Managers, cleaners and security quoted separately.';

-- The homepage now shows only reviews ticked "Show on the homepage"; it used to
-- fill up to three with the /hire ones. Lorraine's review, shown that way, is
-- ticked so it stays. The head chef's thanks for one of our staff reads as a
-- reference rather than a client's review, so it stays off until it has a
-- proper attribution. Dan's Google review shows its five stars.
UPDATE "Testimonial" SET "showOnHome" = true, "updatedAt" = CURRENT_TIMESTAMP
WHERE "name" = 'Lorraine' AND "context" = 'private party, London' AND "showOnHire" = true AND "showOnHome" = false;

UPDATE "Testimonial" SET "showOnHome" = false, "updatedAt" = CURRENT_TIMESTAMP
WHERE "name" = 'Jake' AND "context" = 'head chef' AND "showOnHome" = true;

UPDATE "Testimonial" SET "stars" = 5, "updatedAt" = CURRENT_TIMESTAMP
WHERE "name" = 'Dan Barraclough' AND "source" = 'google' AND "stars" IS NULL;
