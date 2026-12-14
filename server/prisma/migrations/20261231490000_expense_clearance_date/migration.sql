-- Expense claims: clearance date (additive). Set on approval from the clearance policy; claims already approved and not yet paid get the default 30 days from their approval.
ALTER TABLE "expense_claims" ADD COLUMN "clearance_date" DATE, ADD COLUMN "clearance_days" INTEGER;
ALTER TABLE "finance_categories" ADD COLUMN "clearance_days" INTEGER;

CREATE TABLE "expense_clearance_policy" (
  "org_id" UUID NOT NULL,
  "default_days" INTEGER NOT NULL DEFAULT 30,
  "updated_by" UUID,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "expense_clearance_policy_pkey" PRIMARY KEY ("org_id"),
  CONSTRAINT "expense_clearance_policy_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

UPDATE "expense_claims"
   SET "clearance_days" = 30, "clearance_date" = (("decided_at" AT TIME ZONE 'Asia/Kolkata')::date + 30)
 WHERE "status" = 'approved' AND "decided_at" IS NOT NULL AND "clearance_date" IS NULL;
