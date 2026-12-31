-- Company payment wallet (off unless switched on by the platform), and payments entered by hand (expenses). Additive.
ALTER TABLE "pay_settings" ADD COLUMN "wallet_enabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "pay_settings" ADD COLUMN "wallet_note" TEXT;
ALTER TABLE "pay_requests" ADD COLUMN "payee_email" TEXT;
CREATE TABLE "pay_wallet_entries" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_id" UUID NOT NULL,
  "type" TEXT NOT NULL,
  "amount" DECIMAL(16,2) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "reference" TEXT,
  "note" TEXT,
  "paid_on" DATE,
  "request_id" UUID,
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decided_by" UUID,
  "decided_at" TIMESTAMP(3),
  "decision_reason" TEXT,
  CONSTRAINT "pay_wallet_entries_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "pay_wallet_entries_org_id_status_idx" ON "pay_wallet_entries"("org_id", "status");
-- one debit per payment
CREATE UNIQUE INDEX "pay_wallet_entries_request_id_key" ON "pay_wallet_entries"("request_id");
-- the same bank transfer is never credited twice, to anyone
CREATE UNIQUE INDEX "pay_wallet_entries_reload_reference_key" ON "pay_wallet_entries"(upper("reference")) WHERE "type" = 'reload' AND "status" <> 'rejected';
