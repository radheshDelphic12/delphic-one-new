-- Year-end leave decisions: carry forward / pay in salary / lapse, per employee, leave type and year (additive).
CREATE TABLE "leave_year_end_decisions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "org_membership_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "unused_days" DECIMAL(5,1) NOT NULL,
    "carry_days" DECIMAL(5,1) NOT NULL DEFAULT 0,
    "pay_days" DECIMAL(5,1) NOT NULL DEFAULT 0,
    "pay_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "pay_month" INTEGER,
    "pay_year" INTEGER,
    "salary_adjustment_id" UUID,
    "note" TEXT,
    "decided_by" UUID,
    "decided_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_year_end_decisions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "leave_year_end_decisions_org_membership_id_leave_type_id_year_key" ON "leave_year_end_decisions"("org_membership_id", "leave_type_id", "year");
CREATE INDEX "leave_year_end_decisions_org_id_year_idx" ON "leave_year_end_decisions"("org_id", "year");
