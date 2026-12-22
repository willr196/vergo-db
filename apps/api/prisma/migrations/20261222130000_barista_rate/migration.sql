-- Baristas at £22/hr (owner, 22 December 2026), a rate of their own on the card.
-- Only on a card that already has rows: an empty table serves the defaults.
-- Running it twice changes nothing.
INSERT INTO "Rate" ("id", "key", "label", "amountPence", "unit", "category", "visibility", "active", "sortOrder", "updatedBy", "updatedAt")
SELECT 'rate_barista', 'barista', 'Baristas', 2200, 'hour', 'specialist', 'public', true, 9, 'migration', CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM "Rate")
ON CONFLICT ("key") DO NOTHING;
