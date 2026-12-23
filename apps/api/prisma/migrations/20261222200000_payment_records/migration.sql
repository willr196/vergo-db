-- Run O, payments in and out (owner, 22 December 2026). Two separate records:
-- ClientPayment is money actually received from a client for an Ops booking
-- (deposit, part payment or balance); StaffPayment is money VERGO actually paid
-- a worker, allocated to their worked shifts. Mistakes are corrected by a
-- REVERSAL row pointing at the entry, never by editing it. requestKey makes a
-- double click or a resend record one entry. Each has its own admin
-- permission, on for existing admins. Nothing existing is changed or inferred:
-- bookings and shifts already marked paid keep that mark, with no amount.
-- Running it twice changes nothing.

DO $$ BEGIN
  CREATE TYPE "PaymentEntryKind" AS ENUM ('PAYMENT', 'REVERSAL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "AdminUser" ADD COLUMN IF NOT EXISTS "canRecordClientPayments" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "AdminUser" ADD COLUMN IF NOT EXISTS "canRecordStaffPay" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "OpsBooking" ADD COLUMN IF NOT EXISTS "invoiceTotalPence" INTEGER;

CREATE TABLE IF NOT EXISTS "ClientPayment" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "opsBookingId" TEXT NOT NULL,
    "kind" "PaymentEntryKind" NOT NULL DEFAULT 'PAYMENT',
    "purpose" VARCHAR(20),
    "amountPence" INTEGER NOT NULL,
    "receivedOn" DATE NOT NULL,
    "method" VARCHAR(40) NOT NULL,
    "reference" VARCHAR(120),
    "recordedBy" VARCHAR(100) NOT NULL,
    "reversesId" TEXT,
    "reason" VARCHAR(500),
    "requestKey" VARCHAR(80) NOT NULL,
    CONSTRAINT "ClientPayment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ClientPayment_amount_positive" CHECK ("amountPence" > 0)
);

CREATE TABLE IF NOT EXISTS "StaffPayment" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "staffId" TEXT NOT NULL,
    "kind" "PaymentEntryKind" NOT NULL DEFAULT 'PAYMENT',
    "amountPence" INTEGER NOT NULL,
    "paidOn" DATE NOT NULL,
    "method" VARCHAR(40) NOT NULL,
    "reference" VARCHAR(120),
    "recordedBy" VARCHAR(100) NOT NULL,
    "periodStart" DATE,
    "periodEnd" DATE,
    "reversesId" TEXT,
    "reason" VARCHAR(500),
    "requestKey" VARCHAR(80) NOT NULL,
    CONSTRAINT "StaffPayment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StaffPayment_amount_positive" CHECK ("amountPence" > 0)
);

CREATE TABLE IF NOT EXISTS "StaffPaymentAllocation" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "amountPence" INTEGER NOT NULL,
    CONSTRAINT "StaffPaymentAllocation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StaffPaymentAllocation_amount_positive" CHECK ("amountPence" > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "ClientPayment_reversesId_key" ON "ClientPayment"("reversesId");
CREATE UNIQUE INDEX IF NOT EXISTS "ClientPayment_requestKey_key" ON "ClientPayment"("requestKey");
CREATE INDEX IF NOT EXISTS "ClientPayment_opsBookingId_idx" ON "ClientPayment"("opsBookingId");
CREATE UNIQUE INDEX IF NOT EXISTS "StaffPayment_reversesId_key" ON "StaffPayment"("reversesId");
CREATE UNIQUE INDEX IF NOT EXISTS "StaffPayment_requestKey_key" ON "StaffPayment"("requestKey");
CREATE INDEX IF NOT EXISTS "StaffPayment_staffId_idx" ON "StaffPayment"("staffId");
CREATE INDEX IF NOT EXISTS "StaffPaymentAllocation_shiftId_idx" ON "StaffPaymentAllocation"("shiftId");
CREATE INDEX IF NOT EXISTS "StaffPaymentAllocation_paymentId_idx" ON "StaffPaymentAllocation"("paymentId");

DO $$ BEGIN
  ALTER TABLE "ClientPayment" ADD CONSTRAINT "ClientPayment_reversesId_fkey" FOREIGN KEY ("reversesId") REFERENCES "ClientPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "ClientPayment" ADD CONSTRAINT "ClientPayment_opsBookingId_fkey" FOREIGN KEY ("opsBookingId") REFERENCES "OpsBooking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "StaffPayment" ADD CONSTRAINT "StaffPayment_reversesId_fkey" FOREIGN KEY ("reversesId") REFERENCES "StaffPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "StaffPayment" ADD CONSTRAINT "StaffPayment_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "StaffPaymentAllocation" ADD CONSTRAINT "StaffPaymentAllocation_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "StaffPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "StaffPaymentAllocation" ADD CONSTRAINT "StaffPaymentAllocation_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
