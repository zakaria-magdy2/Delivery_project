-- Distinguish the two return meanings with an explicit kind (no single amount
-- field for both concepts):
-- - PARTIAL_REMAINDER: undelivered remainder of the original order
--   (returnAmount + cashCollected = originalAmount).
-- - EXCHANGE_ITEM: goods value of the original physical item returning after
--   a full exchange (independent of cash collected, no split equation).
-- Test-database only. Must NOT be applied to the operational database without
-- explicit written authorization.
--
-- Backfill rule (documented, deterministic): rows created before kind existed
-- used replacementPrice only for full exchanges, so rows WITH a replacement
-- price become EXCHANGE_ITEM and rows WITHOUT become PARTIAL_REMAINDER.
-- On a fresh database this UPDATE touches zero rows.

CREATE TYPE "ExchangeReturnKind" AS ENUM ('PARTIAL_REMAINDER', 'EXCHANGE_ITEM');

ALTER TABLE "exchange_returns" ADD COLUMN "kind" TEXT;

UPDATE "exchange_returns"
  SET "kind" = CASE WHEN "replacementPrice" IS NOT NULL THEN 'EXCHANGE_ITEM' ELSE 'PARTIAL_REMAINDER' END;

ALTER TABLE "exchange_returns"
  ALTER COLUMN "kind" TYPE "ExchangeReturnKind" USING "kind"::"ExchangeReturnKind";

ALTER TABLE "exchange_returns" ALTER COLUMN "kind" SET NOT NULL;
