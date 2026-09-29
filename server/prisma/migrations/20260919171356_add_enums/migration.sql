/*
  Warnings:

  - The `subStatus` column on the `archive_orders` table would be dropped and recreated. This will lead to data loss if there is data in the column.
  - The `status` column on the `orders` table would be dropped and recreated. This will lead to data loss if there is data in the column.
  - The `subStatus` column on the `orders` table would be dropped and recreated. This will lead to data loss if there is data in the column.
  - The `role` column on the `users` table would be dropped and recreated. This will lead to data loss if there is data in the column.
  - Changed the type of `status` on the `archive_orders` table. No cast exists, the column would be dropped and recreated, which cannot be done if there is data, since the column is required.

*/
-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('user', 'admin', 'manager');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('BL', 'OD', 'OK', 'CANCELLED', 'CR', 'COLLECTED', 'RETURNED_TO_SENDER', 'POSTPONED', 'FOLLOW');

-- CreateEnum
CREATE TYPE "SubStatus" AS ENUM ('FULL', 'PARTIAL', 'SHIPPING_ONLY');

-- AlterTable
ALTER TABLE "archive_orders" DROP COLUMN "status",
ADD COLUMN     "status" "OrderStatus" NOT NULL,
DROP COLUMN "subStatus",
ADD COLUMN     "subStatus" "SubStatus";

-- AlterTable
ALTER TABLE "orders" DROP COLUMN "status",
ADD COLUMN     "status" "OrderStatus" NOT NULL DEFAULT 'BL',
DROP COLUMN "subStatus",
ADD COLUMN     "subStatus" "SubStatus";

-- AlterTable
ALTER TABLE "users" DROP COLUMN "role",
ADD COLUMN     "role" "UserRole" NOT NULL DEFAULT 'user';

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "userName" TEXT,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "details" JSONB,
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "audit_logs_userId_idx" ON "audit_logs"("userId");

-- CreateIndex
CREATE INDEX "audit_logs_entityType_entityId_idx" ON "audit_logs"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "audit_logs_createdAt_idx" ON "audit_logs"("createdAt");

-- CreateIndex
CREATE INDEX "orders_status_idx" ON "orders"("status");

-- CreateIndex
CREATE INDEX "orders_status_shippingDate_idx" ON "orders"("status", "shippingDate");

-- CreateIndex
CREATE INDEX "orders_status_addedAt_idx" ON "orders"("status", "addedAt");

-- CreateIndex
CREATE INDEX "orders_companyId_status_idx" ON "orders"("companyId", "status");

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
