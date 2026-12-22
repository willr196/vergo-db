-- Event supervisors at £28/hr, and chefs at a flat £28/hr rather than "from" (owner, 22 December 2026).
-- Only on a card that already has rows: an empty table serves the defaults.
-- The chef label changes only where it still reads as the old default. Running it twice changes nothing.
INSERT INTO "Rate" ("id", "key", "label", "amountPence", "unit", "category", "visibility", "active", "sortOrder", "updatedBy", "updatedAt")
SELECT 'rate_event_supervisor', 'event_supervisor', 'Event supervisors', 2800, 'hour', 'specialist', 'public', true, 10, 'migration', CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM "Rate")
ON CONFLICT ("key") DO NOTHING;

UPDATE "Rate" SET "label" = 'Event chefs', "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'event_chef' AND "label" = 'Event chefs (from)';
