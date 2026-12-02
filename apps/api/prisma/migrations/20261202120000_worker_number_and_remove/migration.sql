-- Worker numbers and removing from Ops (2 December 2026).
-- Every Ops worker gets a WorkerProfile (some had only a staff tier), then a
-- permanent number in the order they joined: VW-0001 is the earliest account.
-- Running it twice changes nothing.

-- 1. A profile for each Ops worker that lacks one (same rule as WORKER_WHERE).
INSERT INTO "WorkerProfile" ("id", "createdAt", "updatedAt", "userId")
SELECT 'wp' || substr(md5(u."id" || clock_timestamp()::text), 1, 23), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, u."id"
FROM "User" u
WHERE u."userType" = 'JOB_SEEKER'
  AND u."staffTier" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "WorkerProfile" p WHERE p."userId" = u."id");

-- 2. Removed from Ops.
ALTER TABLE "WorkerProfile" ADD COLUMN IF NOT EXISTS "removedAt" TIMESTAMP(3);
ALTER TABLE "WorkerProfile" ADD COLUMN IF NOT EXISTS "removedBy" VARCHAR(100);
CREATE INDEX IF NOT EXISTS "WorkerProfile_removedAt_idx" ON "WorkerProfile"("removedAt");

-- 3. The number: numbered by when the account was made, then the sequence
-- carries on from the highest, as SERIAL would.
CREATE SEQUENCE IF NOT EXISTS "WorkerProfile_workerNo_seq" AS INTEGER;
ALTER TABLE "WorkerProfile" ADD COLUMN IF NOT EXISTS "workerNo" INTEGER;

UPDATE "WorkerProfile" p
SET "workerNo" = n.rn
FROM (
  SELECT wp."id", row_number() OVER (ORDER BY u."createdAt", u."id") AS rn
  FROM "WorkerProfile" wp JOIN "User" u ON u."id" = wp."userId"
) n
WHERE p."id" = n."id"
  AND NOT EXISTS (SELECT 1 FROM "WorkerProfile" x WHERE x."workerNo" IS NOT NULL);

SELECT setval('"WorkerProfile_workerNo_seq"', GREATEST((SELECT MAX("workerNo") FROM "WorkerProfile"), 0) + 1, false);

ALTER TABLE "WorkerProfile" ALTER COLUMN "workerNo" SET DEFAULT nextval('"WorkerProfile_workerNo_seq"');
UPDATE "WorkerProfile" SET "workerNo" = nextval('"WorkerProfile_workerNo_seq"') WHERE "workerNo" IS NULL;
ALTER TABLE "WorkerProfile" ALTER COLUMN "workerNo" SET NOT NULL;
ALTER SEQUENCE "WorkerProfile_workerNo_seq" OWNED BY "WorkerProfile"."workerNo";
CREATE UNIQUE INDEX IF NOT EXISTS "WorkerProfile_workerNo_key" ON "WorkerProfile"("workerNo");
