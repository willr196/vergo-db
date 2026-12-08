-- Ops bookings posted to the app (Admin > Jobs). See src/ops/appJobs.ts.
ALTER TABLE "Job" ADD COLUMN IF NOT EXISTS "opsSynced" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "OpsRequirement" ADD COLUMN IF NOT EXISTS "appJobId" TEXT;

CREATE INDEX IF NOT EXISTS "OpsRequirement_appJobId_idx" ON "OpsRequirement"("appJobId");

DO $$ BEGIN
  ALTER TABLE "OpsRequirement" ADD CONSTRAINT "OpsRequirement_appJobId_fkey"
    FOREIGN KEY ("appJobId") REFERENCES "Job"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
