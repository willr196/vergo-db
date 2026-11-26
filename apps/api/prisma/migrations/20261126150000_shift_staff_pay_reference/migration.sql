-- Staff pay tracking (26 November 2026): the reference a shift's pay went out
-- under, recorded when it is marked paid from a staff profile or the pay run.
-- A shift is still one Booking row; paid is the existing staffPaidAt.
-- Nullable and empty to start; running it twice changes nothing.
ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "staffPayReference" VARCHAR(120);
