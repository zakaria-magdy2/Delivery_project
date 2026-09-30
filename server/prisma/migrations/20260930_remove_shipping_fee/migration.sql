-- Remove shippingFee (replaced by company commission model)
ALTER TABLE "orders" DROP COLUMN "shippingFee";
ALTER TABLE "archive_orders" DROP COLUMN "shippingFee";
