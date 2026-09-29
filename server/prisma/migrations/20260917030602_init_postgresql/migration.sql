-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "passwordHash" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'user',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "companies" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "phone" TEXT,
    "commission" DOUBLE PRECISION DEFAULT 0,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "couriers" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "zone" TEXT NOT NULL,
    "commission" DOUBLE PRECISION NOT NULL DEFAULT 20,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "couriers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" TEXT NOT NULL,
    "waybill" TEXT NOT NULL,
    "companyCommission" DOUBLE PRECISION,
    "addedAt" TIMESTAMP(3),
    "returnedAt" TIMESTAMP(3),
    "returnedBy" TEXT,
    "companyId" TEXT,
    "companyName" TEXT NOT NULL,
    "merchantCode" TEXT,
    "customerName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "zone" TEXT NOT NULL,
    "senderName" TEXT NOT NULL,
    "packageType" TEXT NOT NULL,
    "allowOpen" BOOLEAN NOT NULL DEFAULT true,
    "codAmount" DOUBLE PRECISION NOT NULL,
    "shippingFee" DOUBLE PRECISION NOT NULL,
    "collectedAmount" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'BL',
    "subStatus" TEXT,
    "sheetNumber" TEXT,
    "courierId" TEXT,
    "courierName" TEXT,
    "courierCommission" DOUBLE PRECISION,
    "shippingDate" TIMESTAMP(3) NOT NULL,
    "holdReason" TEXT,
    "postponedUntil" TIMESTAMP(3),
    "previousStatus" TEXT,
    "returnedDate" TIMESTAMP(3),
    "reverseWaybill" TEXT,
    "partialDetails" TEXT,
    "deliveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "userId" TEXT,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timeline_events" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "time" TIMESTAMP(3) NOT NULL,
    "userId" TEXT,
    "userName" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "timeline_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sheets" (
    "id" TEXT NOT NULL,
    "sheetNumber" TEXT NOT NULL,
    "courierId" TEXT NOT NULL,
    "courierName" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "zone" TEXT NOT NULL,
    "orderIdsJson" TEXT NOT NULL DEFAULT '[]',
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "companyId" TEXT,

    CONSTRAINT "sheets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "archive_orders" (
    "id" TEXT NOT NULL,
    "waybill" TEXT NOT NULL,
    "companyId" TEXT,
    "companyName" TEXT NOT NULL,
    "merchantCode" TEXT,
    "customerName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "zone" TEXT NOT NULL,
    "senderName" TEXT NOT NULL,
    "packageType" TEXT NOT NULL,
    "allowOpen" BOOLEAN NOT NULL,
    "codAmount" DOUBLE PRECISION NOT NULL,
    "shippingFee" DOUBLE PRECISION NOT NULL,
    "collectedAmount" DOUBLE PRECISION,
    "status" TEXT NOT NULL,
    "subStatus" TEXT,
    "sheetNumber" TEXT,
    "courierId" TEXT,
    "courierName" TEXT,
    "courierCommission" DOUBLE PRECISION,
    "shippingDate" TIMESTAMP(3) NOT NULL,
    "holdReason" TEXT,
    "postponedUntil" TIMESTAMP(3),
    "previousStatus" TEXT,
    "returnedDate" TIMESTAMP(3),
    "returnedAt" TIMESTAMP(3),
    "returnedBy" TEXT,
    "reverseWaybill" TEXT,
    "partialDetails" TEXT,
    "deliveredAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "timelineJson" TEXT NOT NULL,

    CONSTRAINT "archive_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_logs" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "payloadJson" TEXT NOT NULL,
    "synced" BOOLEAN NOT NULL DEFAULT false,
    "syncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settings" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "description" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_name_key" ON "users"("name");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "companies_name_key" ON "companies"("name");

-- CreateIndex
CREATE UNIQUE INDEX "companies_code_key" ON "companies"("code");

-- CreateIndex
CREATE INDEX "companies_name_idx" ON "companies"("name");

-- CreateIndex
CREATE INDEX "couriers_name_idx" ON "couriers"("name");

-- CreateIndex
CREATE INDEX "couriers_phone_idx" ON "couriers"("phone");

-- CreateIndex
CREATE INDEX "couriers_isActive_idx" ON "couriers"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "orders_waybill_key" ON "orders"("waybill");

-- CreateIndex
CREATE INDEX "orders_status_idx" ON "orders"("status");

-- CreateIndex
CREATE INDEX "orders_companyId_idx" ON "orders"("companyId");

-- CreateIndex
CREATE INDEX "orders_courierId_idx" ON "orders"("courierId");

-- CreateIndex
CREATE INDEX "orders_sheetNumber_idx" ON "orders"("sheetNumber");

-- CreateIndex
CREATE INDEX "orders_shippingDate_idx" ON "orders"("shippingDate");

-- CreateIndex
CREATE INDEX "orders_waybill_idx" ON "orders"("waybill");

-- CreateIndex
CREATE INDEX "orders_customerName_idx" ON "orders"("customerName");

-- CreateIndex
CREATE INDEX "orders_phone_idx" ON "orders"("phone");

-- CreateIndex
CREATE INDEX "orders_companyName_idx" ON "orders"("companyName");

-- CreateIndex
CREATE INDEX "orders_addedAt_idx" ON "orders"("addedAt");

-- CreateIndex
CREATE INDEX "orders_deliveredAt_idx" ON "orders"("deliveredAt");

-- CreateIndex
CREATE INDEX "orders_returnedAt_idx" ON "orders"("returnedAt");

-- CreateIndex
CREATE INDEX "orders_status_shippingDate_idx" ON "orders"("status", "shippingDate");

-- CreateIndex
CREATE INDEX "orders_status_addedAt_idx" ON "orders"("status", "addedAt");

-- CreateIndex
CREATE INDEX "orders_companyId_status_idx" ON "orders"("companyId", "status");

-- CreateIndex
CREATE INDEX "timeline_events_orderId_idx" ON "timeline_events"("orderId");

-- CreateIndex
CREATE INDEX "timeline_events_time_idx" ON "timeline_events"("time");

-- CreateIndex
CREATE UNIQUE INDEX "sheets_sheetNumber_key" ON "sheets"("sheetNumber");

-- CreateIndex
CREATE INDEX "sheets_sheetNumber_idx" ON "sheets"("sheetNumber");

-- CreateIndex
CREATE INDEX "sheets_courierId_idx" ON "sheets"("courierId");

-- CreateIndex
CREATE INDEX "sheets_date_idx" ON "sheets"("date");

-- CreateIndex
CREATE INDEX "sheets_courierId_date_idx" ON "sheets"("courierId", "date");

-- CreateIndex
CREATE INDEX "archive_orders_waybill_idx" ON "archive_orders"("waybill");

-- CreateIndex
CREATE INDEX "archive_orders_archivedAt_idx" ON "archive_orders"("archivedAt");

-- CreateIndex
CREATE INDEX "archive_orders_returnedDate_idx" ON "archive_orders"("returnedDate");

-- CreateIndex
CREATE INDEX "archive_orders_companyId_idx" ON "archive_orders"("companyId");

-- CreateIndex
CREATE INDEX "archive_orders_courierId_idx" ON "archive_orders"("courierId");

-- CreateIndex
CREATE INDEX "archive_orders_customerName_idx" ON "archive_orders"("customerName");

-- CreateIndex
CREATE INDEX "sync_logs_entityType_entityId_idx" ON "sync_logs"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "sync_logs_synced_idx" ON "sync_logs"("synced");

-- CreateIndex
CREATE INDEX "sync_logs_createdAt_idx" ON "sync_logs"("createdAt");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_courierId_fkey" FOREIGN KEY ("courierId") REFERENCES "couriers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_sheetNumber_fkey" FOREIGN KEY ("sheetNumber") REFERENCES "sheets"("sheetNumber") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timeline_events" ADD CONSTRAINT "timeline_events_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timeline_events" ADD CONSTRAINT "timeline_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sheets" ADD CONSTRAINT "sheets_courierId_fkey" FOREIGN KEY ("courierId") REFERENCES "couriers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sheets" ADD CONSTRAINT "sheets_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sheets" ADD CONSTRAINT "sheets_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
