-- Company closure + supply payments + commission history (additive only).
-- Safe: new tables + two nullable columns + indexes. No change to existing
-- tables, rows, constraints, or snapshots. No backfill, no cleanup.
-- Applied ONLY to isolated test databases. Must NOT be applied to the
-- operational database without explicit written authorization.

-- 1) Commission change history (audit of master-rate edits; never recalculates history)
CREATE TABLE "company_commission_history" (
  "id" TEXT NOT NULL,
  "companyId" TEXT,
  "companyName" TEXT NOT NULL,
  "previousCommission" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "newCommission" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "effectiveDate" TIMESTAMP(3) NOT NULL,
  "changedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "company_commission_history_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "company_commission_history_companyId_idx" ON "company_commission_history"("companyId");
CREATE INDEX "company_commission_history_effectiveDate_idx" ON "company_commission_history"("effectiveDate");
CREATE INDEX "company_commission_history_createdAt_idx" ON "company_commission_history"("createdAt");

-- 2) Company closures (period financial snapshot per company; immutable once written)
CREATE TABLE "company_closures" (
  "id" TEXT NOT NULL,
  "companyId" TEXT,
  "companyName" TEXT NOT NULL,
  "periodFrom" TIMESTAMP(3) NOT NULL,
  "periodTo" TIMESTAMP(3) NOT NULL,
  "orderIdsJson" TEXT NOT NULL DEFAULT '[]',
  "ordersCount" INTEGER NOT NULL DEFAULT 0,
  "proceedsTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "commissionTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "courierTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "officeNet" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "companyNet" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "couriersJson" TEXT NOT NULL DEFAULT '[]',
  "ordersJson" TEXT,
  "status" TEXT NOT NULL DEFAULT 'Open',
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "voidedBy" TEXT,
  "voidedAt" TIMESTAMP(3),
  "voidReason" TEXT,
  "notes" TEXT,
  CONSTRAINT "company_closures_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "company_closures_companyId_idx" ON "company_closures"("companyId");
CREATE INDEX "company_closures_status_idx" ON "company_closures"("status");
CREATE INDEX "company_closures_createdAt_idx" ON "company_closures"("createdAt");

-- 3) Supply payments (free cash movements against a closure; immutable, voidable with reason)
CREATE TABLE "supply_payments" (
  "id" TEXT NOT NULL,
  "closureId" TEXT NOT NULL,
  "companyId" TEXT,
  "companyName" TEXT NOT NULL,
  "direction" TEXT NOT NULL,
  "amount" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "paidAt" TIMESTAMP(3) NOT NULL,
  "reference" TEXT,
  "idempotencyKey" TEXT,
  "status" TEXT NOT NULL DEFAULT 'Completed',
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "voidedBy" TEXT,
  "voidedAt" TIMESTAMP(3),
  "voidReason" TEXT,
  "notes" TEXT,
  CONSTRAINT "supply_payments_pkey" PRIMARY KEY ("id")
);
-- Duplicate-payment prevention: same idempotency key cannot repeat per closure.
-- NULL keys never collide in Postgres, so keyless payments stay allowed.
CREATE UNIQUE INDEX "supply_payments_closure_key_unique" ON "supply_payments"("closureId", "idempotencyKey");
CREATE INDEX "supply_payments_closureId_idx" ON "supply_payments"("closureId");
CREATE INDEX "supply_payments_companyId_idx" ON "supply_payments"("companyId");
CREATE INDEX "supply_payments_status_idx" ON "supply_payments"("status");

-- 4) Per-order closure membership (compare-and-swap lock, same pattern as supplyId)
ALTER TABLE "orders" ADD COLUMN "closureId" TEXT;
CREATE INDEX "orders_closureId_idx" ON "orders"("closureId");

-- 5) Optional supply-to-closure link (explicit at supply time, never inferred)
ALTER TABLE "company_supplies" ADD COLUMN "closureId" TEXT;
CREATE INDEX "company_supplies_closureId_idx" ON "company_supplies"("closureId");
