-- Financial attribution (audit rebuild):
-- 1) deliveredBy* snapshot columns on orders (who actually delivered, frozen at OK/CR time)
-- 2) rulesVersion on settlements (v2 = final rules; legacy rows stay NULL = v1)
-- Backfill is best-effort from current assignment and only for orders already in a
-- finalized delivery outcome. It never touches settlement snapshots.

ALTER TABLE "orders" ADD COLUMN "deliveredByCourierId" TEXT;
ALTER TABLE "orders" ADD COLUMN "deliveredByCourierName" TEXT;
CREATE INDEX "orders_deliveredByCourierId_idx" ON "orders"("deliveredByCourierId");

UPDATE "orders"
SET "deliveredByCourierId" = "courierId",
    "deliveredByCourierName" = "courierName"
WHERE "status" IN ('OK', 'CR', 'COLLECTED')
  AND ("deliveredByCourierId" IS NULL AND "deliveredByCourierName" IS NULL);

ALTER TABLE "settlements" ADD COLUMN "rulesVersion" TEXT;
