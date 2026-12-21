-- Exchange returns (r items) + commission history reason + drop obsolete sheet_closures.
-- Test-database only. Must NOT be applied to the operational database without
-- explicit written authorization.
--
-- 1) sheet_closures is obsolete: the sheet-closure accounting workflow was replaced
--    by company closures + the operational handover panel. The table only ever held
--    test rows (the migration was never applied to production). Drop it so the
--    schema matches the code after the §9 removal.
DROP TABLE IF EXISTS "sheet_closures";

-- 2) Commission history reason (§4: every rate change records why)
ALTER TABLE "company_commission_history" ADD COLUMN "reason" TEXT;

-- 3) Exchange return items: goods returning to the company after an exchange
--    delivery. NOT orders: never commissionable, never closeable, never suppliable.
--    Link is an explicit foreign key (originalOrderId), never string matching.
--    One record per original order (unique) prevents duplicate r items.
CREATE TABLE "exchange_returns" (
    "id" TEXT NOT NULL,
    "originalOrderId" TEXT NOT NULL,
    "rBillNumber" TEXT NOT NULL,
    "originalAmount" DOUBLE PRECISION NOT NULL,
    "cashCollected" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "returnAmount" DOUBLE PRECISION NOT NULL,
    "replacementPrice" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "returnedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "returnedBy" TEXT,
    "cancelledBy" TEXT,
    "notes" TEXT,

    CONSTRAINT "exchange_returns_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "exchange_returns_originalOrderId_fkey" FOREIGN KEY ("originalOrderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "exchange_returns_originalOrderId_key" ON "exchange_returns"("originalOrderId");
CREATE UNIQUE INDEX "exchange_returns_rBillNumber_key" ON "exchange_returns"("rBillNumber");
CREATE INDEX "exchange_returns_status_idx" ON "exchange_returns"("status");
CREATE INDEX "exchange_returns_createdAt_idx" ON "exchange_returns"("createdAt");
