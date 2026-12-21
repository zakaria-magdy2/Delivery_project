-- Align exchange_returns.status with the Prisma native enum (project convention:
-- all Prisma enums are native PostgreSQL types, e.g. ReturnStatus).
-- Test-database only. Must NOT be applied to the operational database without
-- explicit written authorization.

CREATE TYPE "ExchangeReturnStatus" AS ENUM ('Pending', 'Returned', 'Cancelled');

ALTER TABLE "exchange_returns" ALTER COLUMN "status" DROP DEFAULT;

ALTER TABLE "exchange_returns"
  ALTER COLUMN "status" TYPE "ExchangeReturnStatus" USING "status"::"ExchangeReturnStatus";

ALTER TABLE "exchange_returns" ALTER COLUMN "status" SET DEFAULT 'Pending'::"ExchangeReturnStatus";
