-- Payments: add due payments to the queue by itself (off by default), the salary due day, and the receipt of a reported wallet transfer.
ALTER TABLE "pay_settings" ADD COLUMN "auto_due" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "pay_settings" ADD COLUMN "salary_due_day" INTEGER NOT NULL DEFAULT 7;
ALTER TABLE "pay_wallet_entries" ADD COLUMN "receipt_file" BYTEA;
ALTER TABLE "pay_wallet_entries" ADD COLUMN "receipt_name" TEXT;
ALTER TABLE "pay_wallet_entries" ADD COLUMN "receipt_type" TEXT;
-- Platform administrators are told when a company reports a wallet transfer.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'wallet_reload_reported';
ALTER TYPE "NotificationEntityType" ADD VALUE IF NOT EXISTS 'platform_wallet';
