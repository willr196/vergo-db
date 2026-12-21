-- Claude's read of each application's CV, so the pipeline can sort by
-- experience. See src/services/cvAssessment.ts.
CREATE TABLE IF NOT EXISTS "CvAssessment" (
    "applicationId" TEXT NOT NULL,
    "cvKey" TEXT NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    "score" INTEGER,
    "level" VARCHAR(20),
    "relevantYears" DOUBLE PRECISION,
    "ratings" JSONB,
    "facts" JSONB,
    "summary" TEXT,
    "error" TEXT,
    "model" VARCHAR(60),
    "startedAt" TIMESTAMP(3),
    "assessedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CvAssessment_pkey" PRIMARY KEY ("applicationId")
);

CREATE INDEX IF NOT EXISTS "CvAssessment_status_idx" ON "CvAssessment"("status");
CREATE INDEX IF NOT EXISTS "CvAssessment_score_idx" ON "CvAssessment"("score");

DO $$ BEGIN
  ALTER TABLE "CvAssessment" ADD CONSTRAINT "CvAssessment_applicationId_fkey"
    FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
