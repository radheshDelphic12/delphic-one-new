-- Payment queue: approvals by amount, bank file, UTR (additive only)
CREATE TABLE "pay_requests" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_id" UUID NOT NULL,
  "source_kind" TEXT NOT NULL,
  "source_key" TEXT NOT NULL,
  "payee_name" TEXT NOT NULL,
  "payee_bank_name" TEXT,
  "payee_account_number" TEXT,
  "payee_ifsc" TEXT,
  "amount" DECIMAL(16,2) NOT NULL,
  "currency" "Currency" NOT NULL DEFAULT 'INR',
  "narration" TEXT,
  "period_label" TEXT,
  "status" TEXT NOT NULL DEFAULT 'pending_approval',
  "approvals_required" INTEGER NOT NULL DEFAULT 1,
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "approved_at" TIMESTAMP(3),
  "batch_ref" TEXT,
  "exported_at" TIMESTAMP(3),
  "exported_by" UUID,
  "utr" TEXT,
  "paid_on" DATE,
  "paid_by" UUID,
  "paid_at" TIMESTAMP(3),
  "closed_reason" TEXT,
  CONSTRAINT "pay_requests_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "pay_requests_org_id_status_idx" ON "pay_requests"("org_id", "status");
CREATE INDEX "pay_requests_org_id_source_kind_source_key_idx" ON "pay_requests"("org_id", "source_kind", "source_key");

CREATE TABLE "pay_approvals" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "request_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "user_name" TEXT,
  "decision" TEXT NOT NULL,
  "comment" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pay_approvals_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "pay_approvals_request_id_user_id_key" ON "pay_approvals"("request_id", "user_id");
ALTER TABLE "pay_approvals" ADD CONSTRAINT "pay_approvals_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "pay_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "pay_tiers" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_id" UUID NOT NULL,
  "up_to" DECIMAL(16,2),
  "approvals_required" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pay_tiers_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "pay_tiers_org_id_idx" ON "pay_tiers"("org_id");

CREATE TABLE "pay_settings" (
  "org_id" UUID NOT NULL,
  "bank_name" TEXT NOT NULL DEFAULT 'Axis Bank',
  "account_name" TEXT,
  "account_number" TEXT,
  "ifsc" TEXT,
  "updated_by" UUID,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pay_settings_pkey" PRIMARY KEY ("org_id")
);
