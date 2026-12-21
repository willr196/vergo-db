-- The owner's price list, 21 December 2026: Standard to £21/hr (was £19), Premium
-- (cocktails, silver service, weddings) to £26 (was £24), and event managers at
-- £27, which were quoted per booking. The client app's standard staff follow
-- Standard. Only where a row still holds the old default, so anything edited in
-- the admin stands. Bookings already made keep the rate copied onto them.
-- Running it twice changes nothing.

UPDATE "Rate" SET "amountPence" = 2100, "updatedBy" = 'migration', "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'standard' AND "amountPence" = 1900;

UPDATE "Rate" SET "amountPence" = 2600, "updatedBy" = 'migration', "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'premium' AND "amountPence" = 2400;

-- Only on a card that already has rows: an empty table serves the defaults.
INSERT INTO "Rate" ("id", "key", "label", "amountPence", "unit", "category", "visibility", "active", "sortOrder", "updatedBy", "updatedAt")
SELECT 'rate_event_manager', 'event_manager', 'Event managers', 2700, 'hour', 'specialist', 'public', true, 8, 'migration', CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM "Rate")
ON CONFLICT ("key") DO NOTHING;

-- "Chefs from £24/hr; event managers £27/hr;" now leads this line wherever it shows.
UPDATE "SiteSetting" SET "value" = jsonb_set("value"::jsonb, '{seniorRolesQuoted}', '"Cleaners and security quoted per booking."'), "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'terms' AND "value"::jsonb ->> 'seniorRolesQuoted' = 'Managers, cleaners and security quoted per booking.';

UPDATE "PricingTier" SET "hourlyRate" = 21.00, "updatedAt" = CURRENT_TIMESTAMP
WHERE "staffTier" = 'STANDARD' AND "hourlyRate" = 19.00;

-- The banner from 1 January, when New Year's Eve's ends. No header label: it's a
-- banner only, as Weddings is in the menu all year. Only on a site whose promos
-- are in the database already; an empty table serves the defaults.
INSERT INTO "SeasonalPromo" ("id", "key", "navLabel", "bannerText", "href", "homeHeading", "homeLines", "homeCtaLabel", "homeCtaHref", "startsAt", "endsAt", "published", "updatedAt")
SELECT 'promo_weddings_summer_2027', 'weddings-summer-2027', '', 'Weddings and summer 2027: now booking', '/hire/weddings',
  'Weddings and summer 2027', '[]'::jsonb, 'Wedding staff', '/hire/weddings', '2027-01-01 00:00:00.000', '2027-08-31 22:59:59.999', true, CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM "SeasonalPromo")
ON CONFLICT ("key") DO NOTHING;
