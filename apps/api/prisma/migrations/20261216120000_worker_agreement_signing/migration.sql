-- Worker agreement signing (December 2026): the address given when signing,
-- the optional 48-hour opt-out, and the S3 key of the signed copy.
-- Only adds columns; running it twice changes nothing.

ALTER TABLE "WorkerDocument" ADD COLUMN IF NOT EXISTS "signerAddress" VARCHAR(300);
ALTER TABLE "WorkerDocument" ADD COLUMN IF NOT EXISTS "workingTimeOptOut" BOOLEAN;
ALTER TABLE "WorkerDocument" ADD COLUMN IF NOT EXISTS "signedCopyKey" VARCHAR(300);
