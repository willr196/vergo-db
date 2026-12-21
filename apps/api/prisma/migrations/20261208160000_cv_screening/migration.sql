-- Inbox > Screening: Claude flags CVs to reject; a person confirms or keeps them.
-- See src/services/cvAssessment.ts and src/routes/cvAssessments.ts.
ALTER TABLE "CvAssessment" ADD COLUMN IF NOT EXISTS "flags" JSONB;
ALTER TABLE "CvAssessment" ADD COLUMN IF NOT EXISTS "suggestReject" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "CvAssessment" ADD COLUMN IF NOT EXISTS "reviewDecision" VARCHAR(16);
ALTER TABLE "CvAssessment" ADD COLUMN IF NOT EXISTS "reviewedAt" TIMESTAMP(3);
ALTER TABLE "CvAssessment" ADD COLUMN IF NOT EXISTS "reviewedBy" VARCHAR(100);

CREATE INDEX IF NOT EXISTS "CvAssessment_suggestReject_reviewedAt_idx" ON "CvAssessment"("suggestReject", "reviewedAt");
