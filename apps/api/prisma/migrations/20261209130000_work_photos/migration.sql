-- Photos on the homepage's "Recently on the Call Sheet" (December 2026).
--
-- A case study can name a photo from public/images/work (site/workPhotos.ts),
-- with its alt text and focus. Two new entries lead, three of the five with
-- photos. Rows are only added if missing and a photo only set where none is,
-- so running it twice changes nothing.

ALTER TABLE "RecentWork" ADD COLUMN IF NOT EXISTS "imageSrc" VARCHAR(80);
ALTER TABLE "RecentWork" ADD COLUMN IF NOT EXISTS "imageAlt" VARCHAR(300);
ALTER TABLE "RecentWork" ADD COLUMN IF NOT EXISTS "imagePosition" VARCHAR(40);

-- Only on a list that already has entries: an empty table serves the
-- built-in list (site/defaults-proof.json), which carries these.
INSERT INTO "RecentWork" ("id", "title", "detail", "imageSrc", "imageAlt", "imagePosition", "order", "published", "createdAt", "updatedAt")
SELECT v."id", v."title", v."detail", v."imageSrc", v."imageAlt", v."imagePosition", v."order", true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (VALUES
  ('rw_trade_show_excel', 'Trade show, ExCeL London', 'Stand hosts and front of house for international exhibitors.', 'trade-show-team', 'VERGO team in black suits at a trade show at ExCeL London', 'center 45%', 1),
  ('rw_halloween_london', 'Halloween, London', 'We’ve done Halloween events before.', 'halloween-zombie', 'VERGO scare actor in a zombie prisoner costume and special-effects makeup', 'center 25%', 2)
) AS v ("id", "title", "detail", "imageSrc", "imageAlt", "imagePosition", "order")
WHERE EXISTS (SELECT 1 FROM "RecentWork")
  AND NOT EXISTS (SELECT 1 FROM "RecentWork" r WHERE r."title" = v."title");

UPDATE "RecentWork" SET "imageSrc" = 'private-party-waiter', "imageAlt" = 'VERGO waiter serving food at a private party', "imagePosition" = 'center 25%', "updatedAt" = CURRENT_TIMESTAMP
WHERE "title" = 'Private parties, London' AND "imageSrc" IS NULL;

-- The order: the two new entries, private parties, production catering, Mayfair.
UPDATE "RecentWork" SET "order" = 3 WHERE "title" = 'Private parties, London';
UPDATE "RecentWork" SET "order" = 4 WHERE "title" = 'Film and TV production catering, London';
UPDATE "RecentWork" SET "order" = 5 WHERE "title" = 'Private event, Mayfair';
