-- Appointment date (pay starts from it) and probation end on the employee; current employees get appointment date = joining date.
ALTER TABLE "org_memberships" ADD COLUMN "appointment_date" DATE;
ALTER TABLE "org_memberships" ADD COLUMN "probation_end_date" DATE;
UPDATE "org_memberships" SET "appointment_date" = "joined_at" WHERE "appointment_date" IS NULL;

-- A leave type can be closed to people on probation.
ALTER TABLE "leave_types" ADD COLUMN "allowed_in_probation" BOOLEAN NOT NULL DEFAULT true;

-- History of leave allotments set by admin / HR.
CREATE TABLE "leave_balance_changes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "org_membership_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "previous" DECIMAL(5,1),
    "allocated" DECIMAL(5,1),
    "note" TEXT,
    "changed_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "leave_balance_changes_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "leave_balance_changes_org_id_year_idx" ON "leave_balance_changes"("org_id", "year");
CREATE INDEX "leave_balance_changes_org_membership_id_year_idx" ON "leave_balance_changes"("org_membership_id", "year");

-- Comp off for a holiday on a weekend, granted only when admin approves.
CREATE TABLE "comp_off_grants" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "org_membership_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "holiday_name" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "note" TEXT,
    "decided_by" UUID,
    "decided_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "comp_off_grants_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "comp_off_grants_org_membership_id_date_key" ON "comp_off_grants"("org_membership_id", "date");
CREATE INDEX "comp_off_grants_org_id_date_idx" ON "comp_off_grants"("org_id", "date");
