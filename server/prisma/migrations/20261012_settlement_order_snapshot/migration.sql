-- Per-order finance snapshot on new settlements + delivery-date backfill.
-- Safe: additive nullable column, no backfill of snapshots (old rows stay NULL),
-- and deliveredAt is filled ONLY from explicit OK/CR transition events, never invented.

ALTER TABLE "settlements" ADD COLUMN "ordersJson" TEXT;

-- Backfill deliveredAt for rows already in a delivery outcome, from the latest
-- explicit OK/CR transition event in their own timeline. Rows without such an
-- event keep NULL and surface in the missing-delivery-date review bucket.
UPDATE "orders" AS o
SET "deliveredAt" = sub.t
FROM (
  SELECT DISTINCT ON (t."orderId") t."orderId", t."time" AS t
  FROM "timeline_events" AS t
  WHERE t."title" LIKE 'تحديث الحالة إلى OK%'
     OR t."title" LIKE 'تحديث الحالة إلى CR%'
  ORDER BY t."orderId", t."time" DESC
) AS sub
WHERE o."id" = sub."orderId"
  AND o."deliveredAt" IS NULL;
