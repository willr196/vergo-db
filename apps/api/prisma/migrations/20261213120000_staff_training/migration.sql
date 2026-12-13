-- Staff training (December 2026): one row per attempt at a course in
-- config/training.ts. Running it twice changes nothing.

CREATE TABLE IF NOT EXISTS "TrainingResult" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "moduleKey" VARCHAR(60) NOT NULL,
    "version" INTEGER NOT NULL,
    "correct" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "score" INTEGER NOT NULL,
    "passed" BOOLEAN NOT NULL,
    "answers" JSONB NOT NULL,
    "via" VARCHAR(10) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrainingResult_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "TrainingResult_userId_moduleKey_idx" ON "TrainingResult"("userId", "moduleKey");
CREATE INDEX IF NOT EXISTS "TrainingResult_moduleKey_passed_idx" ON "TrainingResult"("moduleKey", "passed");

DO $$ BEGIN
  ALTER TABLE "TrainingResult" ADD CONSTRAINT "TrainingResult_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
