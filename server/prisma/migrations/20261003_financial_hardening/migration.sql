-- Financial hardening (audit fixes):
-- 1) NULL-safe unique scope for settlements (sheet + company)
-- 2) ReturnTransaction reason/status as DB enums + explicit FK to orders
-- 3) Drop dead reverseWaybill columns (no code writes them anymore)

-- 1) Replace UNIQUE(sheetNumber, companyId) — it does NOT block duplicates when
--    companyId IS NULL in PostgreSQL — with a NULL-safe expression index.
DROP INDEX IF EXISTS "settlements_sheetNumber_companyId_key";
CREATE UNIQUE INDEX "settlements_scope_key"
  ON "settlements"("sheetNumber", COALESCE("companyId", "companyName"));

-- 3) Drop dead R-order remnant columns
ALTER TABLE "orders" DROP COLUMN IF EXISTS "reverseWaybill";
ALTER TABLE "archive_orders" DROP COLUMN IF EXISTS "reverseWaybill";

-- 2) DB-level enums for return transactions (existing rows were always written
--    with valid values by the application layer)
CREATE TYPE "ReturnReason" AS ENUM (
  'FOLLOW_OVER_3_DAYS', 'SHIPPING_ONLY', 'PARTIAL', 'EXCHANGE', 'CR', 'CANCEL_SHIPMENT'
);
CREATE TYPE "ReturnStatus" AS ENUM ('Pending', 'Returned', 'Cancelled');

-- The old partial index compares status (= text literal) — it must be rebuilt
-- with an enum cast after the column type change.
DROP INDEX IF EXISTS "return_transactions_orderId_pending_key";

ALTER TABLE "return_transactions" ALTER COLUMN "status" DROP DEFAULT;

ALTER TABLE "return_transactions"
  ALTER COLUMN "reason" TYPE "ReturnReason" USING "reason"::"ReturnReason",
  ALTER COLUMN "status" TYPE "ReturnStatus" USING "status"::"ReturnStatus";

ALTER TABLE "return_transactions"
  ALTER COLUMN "status" SET DEFAULT 'Pending'::"ReturnStatus";

CREATE UNIQUE INDEX "return_transactions_orderId_pending_key"
  ON "return_transactions"("orderId") WHERE "status" = 'Pending'::"ReturnStatus";

-- 2) Explicit FK: a return always references its original order.
--     Deletion policy RESTRICT — an order with return history cannot be deleted
--     at the database level either (the service layer blocks Pending explicitly).
ALTER TABLE "return_transactions"
  ADD CONSTRAINT "return_transactions_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
