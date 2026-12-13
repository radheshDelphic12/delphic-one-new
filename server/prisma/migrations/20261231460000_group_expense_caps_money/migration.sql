-- Group expenses: caps, daily targets, and the group money check (additive).
ALTER TABLE "group_expense_categories" ADD COLUMN "cap_pct" DECIMAL(6,2);

CREATE TABLE "group_expense_settings" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_group_id" UUID NOT NULL,
  "cap_pct" DECIMAL(6,2),
  "cap_basis" TEXT NOT NULL DEFAULT 'revenue',
  "daily_profit_target" DECIMAL(16,2),
  "daily_expense_limit" DECIMAL(16,2),
  "opening_month" TEXT,
  "opening_balance" DECIMAL(16,2) NOT NULL DEFAULT 0,
  "updated_by" UUID,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "group_expense_settings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "group_expense_settings_org_group_id_key" ON "group_expense_settings"("org_group_id");

CREATE TABLE "group_fund_locations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_group_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "amount" DECIMAL(16,2) NOT NULL,
  "as_of" DATE NOT NULL,
  "notes" TEXT,
  "created_by" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_by" UUID,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deleted_at" TIMESTAMP(3),
  CONSTRAINT "group_fund_locations_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "group_fund_locations_org_group_id_idx" ON "group_fund_locations"("org_group_id");
