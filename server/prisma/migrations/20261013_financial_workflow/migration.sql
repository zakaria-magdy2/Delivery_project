-- Financial workflow redesign: operational sheet closure + company supply.
-- Safe: purely additive (two new tables + one nullable column + indexes).
-- No change to existing tables, rows, constraints, or snapshots. No backfill,
-- no cleanup, no reinterpretation of historical records.
-- Applied ONLY to isolated test databases. Must NOT be applied to the
-- operational database without explicit written authorization.

-- 1) Supply reference on orders (separate from historical settlementId, never repurposed)
ALTER TABLE "orders" ADD COLUMN "supplyId" TEXT;
CREATE INDEX "orders_supplyId_idx" ON "orders"("supplyId");

-- 2) Operational sheet closures (courier handover, never company supply)
CREATE TABLE "sheet_closures" (
  "id" TEXT NOT NULL,
  "sheetNumber" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "correctsId" TEXT,
  "courierId" TEXT,
  "courierName" TEXT NOT NULL,
  "sheetDate" TIMESTAMP(3),
  "ordersCount" INTEGER NOT NULL DEFAULT 0,
  "collectedTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "companyCommissionTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "courierPayoutsTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "officeNet" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "expectedCash" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "actualCash" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "difference" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "reviewCount" INTEGER NOT NULL DEFAULT 0,
  "reviewJson" TEXT NOT NULL DEFAULT '[]',
  "ordersJson" TEXT,
  "status" TEXT NOT NULL DEFAULT 'Closed',
  "closedBy" TEXT,
  "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "voidedBy" TEXT,
  "voidedAt" TIMESTAMP(3),
  "voidReason" TEXT,
  "notes" TEXT,
  CONSTRAINT "sheet_closures_pkey" PRIMARY KEY ("id")
);
-- Duplicate closure prevention at the database level (corrections use a new version)
CREATE UNIQUE INDEX "sheet_closures_sheetNumber_version_key" ON "sheet_closures"("sheetNumber", "version");
CREATE INDEX "sheet_closures_courierId_idx" ON "sheet_closures"("courierId");
CREATE INDEX "sheet_closures_closedAt_idx" ON "sheet_closures"("closedAt");
CREATE INDEX "sheet_closures_status_idx" ON "sheet_closures"("status");

-- 3) Company supplies (selected orders, possibly across sheets; commissions reference-only)
CREATE TABLE "company_supplies" (
  "id" TEXT NOT NULL,
  "companyId" TEXT,
  "companyName" TEXT NOT NULL,
  "supplyDate" TIMESTAMP(3) NOT NULL,
  "sheetNumbersJson" TEXT NOT NULL DEFAULT '[]',
  "orderIdsJson" TEXT NOT NULL DEFAULT '[]',
  "ordersCount" INTEGER NOT NULL DEFAULT 0,
  "proceedsTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "commissionAccruedTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "courierPayableTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "amountReceived" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "difference" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "paymentState" TEXT NOT NULL DEFAULT 'FULL',
  "discrepancyReason" TEXT,
  "ordersJson" TEXT,
  "status" TEXT NOT NULL DEFAULT 'Completed',
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "voidedBy" TEXT,
  "voidedAt" TIMESTAMP(3),
  "voidReason" TEXT,
  "notes" TEXT,
  CONSTRAINT "company_supplies_pkey" PRIMARY KEY ("id")
);
-- Duplicate supply prevention is per-order (supplyId compare-and-swap inside one
-- transaction in the service layer) - no table-level unique fits multi-supply companies.
CREATE INDEX "company_supplies_companyId_idx" ON "company_supplies"("companyId");
CREATE INDEX "company_supplies_supplyDate_idx" ON "company_supplies"("supplyDate");
CREATE INDEX "company_supplies_status_idx" ON "company_supplies"("status");
CREATE INDEX "company_supplies_createdAt_idx" ON "company_supplies"("createdAt");
