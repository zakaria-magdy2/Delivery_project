-- Fix pre-existing drift: the SubStatus enum in the database was missing 'EXCHANGE'
-- even though the Prisma schema, validation, and UI all support it. Any EXCHANGE
-- write failed at the database level. Recreate the type (transaction-safe —
-- ALTER TYPE ... ADD VALUE cannot run inside a transaction block).
CREATE TYPE "SubStatus_new" AS ENUM ('FULL', 'PARTIAL', 'SHIPPING_ONLY', 'EXCHANGE');

ALTER TABLE "orders" ALTER COLUMN "subStatus" TYPE "SubStatus_new" USING "subStatus"::text::"SubStatus_new";
ALTER TABLE "archive_orders" ALTER COLUMN "subStatus" TYPE "SubStatus_new" USING "subStatus"::text::"SubStatus_new";

ALTER TYPE "SubStatus" RENAME TO "SubStatus_old";
ALTER TYPE "SubStatus_new" RENAME TO "SubStatus";
DROP TYPE "SubStatus_old";
