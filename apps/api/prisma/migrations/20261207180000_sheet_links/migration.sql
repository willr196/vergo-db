-- Google Sheets read into the admin (Ops > Sheets). See src/ops/sheetLinks.ts.
CREATE TABLE IF NOT EXISTS "SheetLink" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "spreadsheetId" VARCHAR(120) NOT NULL,
    "sheetGid" INTEGER NOT NULL,
    "tabTitle" VARCHAR(200),
    "fileTitle" VARCHAR(300),
    "tabs" JSONB,
    "headerRow" INTEGER,
    "purpose" VARCHAR(30) NOT NULL DEFAULT 'reference',
    "mapping" JSONB,
    "autoSync" BOOLEAN NOT NULL DEFAULT true,
    "headers" JSONB,
    "rows" JSONB,
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "lastSyncedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdBy" VARCHAR(100) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SheetLink_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SheetLink_spreadsheetId_sheetGid_key" ON "SheetLink"("spreadsheetId", "sheetGid");
