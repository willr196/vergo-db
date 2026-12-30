-- Owner, 30 December 2026. All of it can be changed back in Admin > Site content.
-- New Year's Eve comes off the banner, the header and the homepage.
UPDATE "SeasonalPromo" SET "published" = false, "updatedAt" = CURRENT_TIMESTAMP WHERE "key" = 'new-years-eve' AND "published";
-- The production kitchen entry in Recent work loses its last clause.
UPDATE "RecentWork" SET "detail" = replace("detail", ', with the same faces where we can so the team knows the daily schedule', ''), "updatedAt" = CURRENT_TIMESTAMP
WHERE "detail" LIKE '%, with the same faces where we can so the team knows the daily schedule%';
-- The New Year's Eve and weddings pages are gone: nothing shown may link to them.
UPDATE "Faq" SET "published" = false, "updatedAt" = CURRENT_TIMESTAMP
WHERE "published" AND ("pageKey" = 'special-events/new-years-eve' OR "answer" LIKE '%/special-events/new-years-eve%');
UPDATE "SeasonalPromo" SET "href" = '/book', "updatedAt" = CURRENT_TIMESTAMP WHERE "href" = '/hire/weddings';
UPDATE "SeasonalPromo" SET "homeCtaHref" = '/book', "updatedAt" = CURRENT_TIMESTAMP WHERE "homeCtaHref" = '/hire/weddings';

-- Kitchen porters at £19/hr, a rate of their own, and event supervisors at £26/hr.
-- Only on a card that already has rows: an empty table serves the defaults.
INSERT INTO "Rate" ("id", "key", "label", "amountPence", "unit", "category", "visibility", "active", "sortOrder", "updatedBy", "updatedAt")
SELECT 'rate_kitchen_porter', 'kitchen_porter', 'Kitchen porters', 1900, 'hour', 'specialist', 'public', true, 11, 'migration', CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM "Rate")
ON CONFLICT ("key") DO NOTHING;
UPDATE "Rate" SET "amountPence" = 2600, "updatedBy" = 'migration', "updatedAt" = CURRENT_TIMESTAMP WHERE "key" = 'event_supervisor' AND "amountPence" = 2800;
UPDATE "Rate" SET "label" = 'Standard (waiting, bar, runners, hosts)', "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'standard' AND "label" = 'Standard (waiting, bar, kitchen porters, runners, hosts)';
