-- Company settlement records (one per sheet + company) and order settlement links
CREATE TABLE "settlements" (
    "id" TEXT NOT NULL,
    "sheetNumber" TEXT NOT NULL,
    "companyId" TEXT,
    "companyName" TEXT NOT NULL,
    "orderIdsJson" TEXT NOT NULL DEFAULT '[]',
    "ordersCount" INTEGER NOT NULL DEFAULT 0,
    "collectedTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "companyCommissionTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "courierPayoutsTotal" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "companyDue" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "officeNet" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "couriersJson" TEXT NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'Closed',
    "closedBy" TEXT,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "settlements_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "settlements_sheetNumber_companyId_key" ON "settlements"("sheetNumber", "companyId");
CREATE INDEX "settlements_companyId_idx" ON "settlements"("companyId");
CREATE INDEX "settlements_sheetNumber_idx" ON "settlements"("sheetNumber");
CREATE INDEX "settlements_closedAt_idx" ON "settlements"("closedAt");

ALTER TABLE "orders" ADD COLUMN "settlementId" TEXT;
CREATE INDEX "orders_settlementId_idx" ON "orders"("settlementId");
