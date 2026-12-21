-- The Halloween card on the homepage says what we sent, as the Our
-- work page already does (site/workPages.ts). Only where the row still holds
-- the old default, so an entry edited in Admin > Site content stands. Running
-- it twice changes nothing.

UPDATE "RecentWork" SET "detail" = 'Scare actors in costume and special-effects makeup.', "updatedAt" = CURRENT_TIMESTAMP
WHERE "title" = 'Halloween, London' AND "detail" IN ('We’ve done Halloween events before.', 'We''ve done Halloween events before.');
