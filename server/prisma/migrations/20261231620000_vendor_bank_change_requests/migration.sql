-- Vendor portal: a vendor's people send their bank details; the company approves them before they reach the vendor account. Additive.
CREATE TABLE "vendor_bank_change_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "vendor_account_id" UUID NOT NULL,
    "requested_by" UUID,
    "holder" TEXT,
    "bank_name" TEXT,
    "account_number" TEXT,
    "ifsc" TEXT,
    "branch" TEXT,
    "swift" TEXT,
    "upi_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "decision_note" TEXT,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "vendor_bank_change_requests_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "vendor_bank_change_requests_org_id_vendor_account_id_status_idx" ON "vendor_bank_change_requests"("org_id", "vendor_account_id", "status");
CREATE UNIQUE INDEX "vendor_bank_change_requests_one_pending" ON "vendor_bank_change_requests"("vendor_account_id") WHERE "status" = 'pending';
