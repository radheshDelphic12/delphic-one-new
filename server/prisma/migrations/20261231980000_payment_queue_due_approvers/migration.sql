-- Payment queue: due date, named payment approvers, and a final management approval above an amount. Additive.
ALTER TABLE "pay_requests" ADD COLUMN "due_date" DATE;
ALTER TABLE "pay_approvals" ADD COLUMN "stage" TEXT NOT NULL DEFAULT 'approver';
ALTER TABLE "pay_settings" ADD COLUMN "management_above" DECIMAL(16,2);
CREATE TABLE "pay_approvers" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "stage" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pay_approvers_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "pay_approvers_org_id_user_id_stage_key" ON "pay_approvers"("org_id", "user_id", "stage");
