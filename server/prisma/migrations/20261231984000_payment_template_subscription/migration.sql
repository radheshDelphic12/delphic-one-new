-- The bank's own payout template for the bank file, and the monthly subscription price of a company. Additive.
ALTER TABLE "pay_settings" ADD COLUMN "template_file" BYTEA;
ALTER TABLE "pay_settings" ADD COLUMN "template_name" TEXT;
ALTER TABLE "pay_settings" ADD COLUMN "template_header_row" INTEGER;
ALTER TABLE "pay_settings" ADD COLUMN "template_map" JSONB;
ALTER TABLE "pay_settings" ADD COLUMN "sub_basis" TEXT;
ALTER TABLE "pay_settings" ADD COLUMN "sub_rate" DECIMAL(12,2);
-- a company is charged once for a month
CREATE UNIQUE INDEX "pay_wallet_entries_fee_month_key" ON "pay_wallet_entries"("org_id", "reference") WHERE "type" = 'fee';
