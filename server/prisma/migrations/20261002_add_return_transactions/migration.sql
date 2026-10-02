-- Return transactions reference the original order (no duplicated R-orders)
CREATE TABLE "return_transactions" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "companyId" TEXT,
    "companyName" TEXT NOT NULL,
    "sheetNumber" TEXT,
    "courierId" TEXT,
    "courierName" TEXT,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "selectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "returnedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "returnedBy" TEXT,
    "cancelledBy" TEXT,
    "notes" TEXT,

    CONSTRAINT "return_transactions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "return_transactions_orderId_idx" ON "return_transactions"("orderId");
CREATE INDEX "return_transactions_status_idx" ON "return_transactions"("status");
CREATE INDEX "return_transactions_companyId_idx" ON "return_transactions"("companyId");
CREATE INDEX "return_transactions_createdAt_idx" ON "return_transactions"("createdAt");

-- At most one active (Pending) return transaction per order; history rows stay untouched
CREATE UNIQUE INDEX "return_transactions_orderId_pending_key" ON "return_transactions"("orderId") WHERE "status" = 'Pending';
