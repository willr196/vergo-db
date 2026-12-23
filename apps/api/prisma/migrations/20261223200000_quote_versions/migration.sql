-- Run O piece 4: quote versions on an Ops booking. Each issued version is a
-- row: what the client was shown (clientView) and VERGO's private costing are
-- frozen when it is issued, and approval is recorded against that version.
-- New table only; nothing existing changes. Running it twice changes nothing.

DO $$ BEGIN
  CREATE TYPE "OpsQuoteStatus" AS ENUM ('ISSUED', 'ACCEPTED', 'SUPERSEDED', 'WITHDRAWN');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "OpsQuote" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "opsBookingId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "OpsQuoteStatus" NOT NULL DEFAULT 'ISSUED',
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "issuedBy" VARCHAR(100) NOT NULL,
    "issuedTo" VARCHAR(200) NOT NULL,
    "expiresOn" DATE NOT NULL,
    "changeReason" VARCHAR(500),
    "totalPence" INTEGER NOT NULL,
    "depositPence" INTEGER NOT NULL,
    "clientView" JSONB NOT NULL,
    "costing" JSONB NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedByName" VARCHAR(120),
    "acceptedMethod" VARCHAR(60),
    "acceptedEvidence" VARCHAR(500),
    "acceptedRecordedBy" VARCHAR(100),
    "closedAt" TIMESTAMP(3),
    "closedReason" VARCHAR(500),
    CONSTRAINT "OpsQuote_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "OpsQuote_opsBookingId_version_key" ON "OpsQuote"("opsBookingId", "version");
CREATE INDEX IF NOT EXISTS "OpsQuote_status_expiresOn_idx" ON "OpsQuote"("status", "expiresOn");

DO $$ BEGIN
  ALTER TABLE "OpsQuote" ADD CONSTRAINT "OpsQuote_opsBookingId_fkey" FOREIGN KEY ("opsBookingId") REFERENCES "OpsBooking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
