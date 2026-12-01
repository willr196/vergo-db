-- Document requests (27 November 2026): what the office asked a worker to send
-- from their staff profile, and the files they send back through their secure
-- document link. New tables only; running it twice changes nothing.

DO $$ BEGIN
  CREATE TYPE "DocumentRequestStatus" AS ENUM ('REQUESTED', 'SUBMITTED', 'RECEIVED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "DocumentRequest" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "label" VARCHAR(1000) NOT NULL,
    "status" "DocumentRequestStatus" NOT NULL DEFAULT 'REQUESTED',
    "requestedBy" VARCHAR(100) NOT NULL,
    "lastSentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sendCount" INTEGER NOT NULL DEFAULT 1,
    "submittedAt" TIMESTAMP(3),
    "responseNote" VARCHAR(1000),
    "closedAt" TIMESTAMP(3),
    "closedBy" VARCHAR(100),
    CONSTRAINT "DocumentRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "DocumentRequestFile" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "requestId" TEXT NOT NULL,
    "key" VARCHAR(500) NOT NULL,
    "fileName" VARCHAR(255) NOT NULL,
    "contentType" VARCHAR(100) NOT NULL,
    "size" INTEGER NOT NULL,
    CONSTRAINT "DocumentRequestFile_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "DocumentRequest_userId_status_idx" ON "DocumentRequest"("userId", "status");
CREATE INDEX IF NOT EXISTS "DocumentRequest_status_idx" ON "DocumentRequest"("status");
CREATE INDEX IF NOT EXISTS "DocumentRequestFile_requestId_idx" ON "DocumentRequestFile"("requestId");

DO $$ BEGIN
  ALTER TABLE "DocumentRequest" ADD CONSTRAINT "DocumentRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "DocumentRequestFile" ADD CONSTRAINT "DocumentRequestFile_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "DocumentRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
