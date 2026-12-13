-- Group Dashboard > Group Expenses: the group's own spending in categories the group admin keeps (additive).
CREATE TABLE "group_expense_categories" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_group_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_by" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "group_expense_categories_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "group_expense_categories_org_group_id_name_key" ON "group_expense_categories"("org_group_id", "name");

CREATE TABLE "group_expenses" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_group_id" UUID NOT NULL,
  "category_id" UUID NOT NULL,
  "expense_date" DATE NOT NULL,
  "title" TEXT NOT NULL,
  "amount" DECIMAL(16,2) NOT NULL,
  "currency" "Currency" NOT NULL DEFAULT 'INR',
  "vendor_name" TEXT,
  "company_id" UUID,
  "notes" TEXT,
  "created_by" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_by" UUID,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deleted_at" TIMESTAMP(3),
  "deleted_by" UUID,
  CONSTRAINT "group_expenses_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "group_expenses_org_group_id_expense_date_idx" ON "group_expenses"("org_group_id", "expense_date");
CREATE INDEX "group_expenses_category_id_idx" ON "group_expenses"("category_id");
ALTER TABLE "group_expenses" ADD CONSTRAINT "group_expenses_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "group_expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
