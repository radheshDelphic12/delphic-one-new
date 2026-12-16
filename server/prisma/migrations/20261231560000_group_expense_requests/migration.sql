-- Office (group) expense requests: allowed people file them with documents; a group superadmin approves (creates the group expense) or rejects.
CREATE TABLE "group_expense_requests" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_group_id" UUID NOT NULL,
  "requested_by" UUID NOT NULL,
  "category_id" UUID NOT NULL,
  "expense_date" DATE NOT NULL,
  "title" TEXT NOT NULL,
  "amount" DECIMAL(16,2) NOT NULL,
  "currency" "Currency" NOT NULL DEFAULT 'INR',
  "vendor_name" TEXT,
  "company_id" UUID,
  "notes" TEXT,
  "files" JSONB NOT NULL DEFAULT '[]',
  "status" TEXT NOT NULL DEFAULT 'pending',
  "decided_by" UUID,
  "decided_at" TIMESTAMP(3),
  "decision_reason" TEXT,
  "expense_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "group_expense_requests_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "group_expense_requests_org_group_id_status_idx" ON "group_expense_requests"("org_group_id", "status");
CREATE INDEX "group_expense_requests_requested_by_idx" ON "group_expense_requests"("requested_by");
CREATE INDEX "group_expense_requests_expense_id_idx" ON "group_expense_requests"("expense_id");

CREATE TABLE "group_expense_requesters" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_group_id" UUID NOT NULL,
  "email" TEXT NOT NULL,
  "created_by" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "group_expense_requesters_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "group_expense_requesters_org_group_id_email_key" ON "group_expense_requesters"("org_group_id", "email");
