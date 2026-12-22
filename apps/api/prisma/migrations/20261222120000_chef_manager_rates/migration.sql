-- The owner's price list, 22 December 2026: chefs from £28/hr (was £24) and
-- event managers £32/hr (was £27), so both sit above a £26 Premium waiter.
-- Only where a row still holds the old default, so anything edited in the admin
-- stands. Bookings already made keep the rate copied onto them. Running it twice
-- changes nothing.

UPDATE "Rate" SET "amountPence" = 2800, "updatedBy" = 'migration', "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'event_chef' AND "amountPence" = 2400;

UPDATE "Rate" SET "amountPence" = 3200, "updatedBy" = 'migration', "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'event_manager' AND "amountPence" = 2700;
