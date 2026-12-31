-- People > Subscriptions: the AI / tool subscriptions the company has (Claude, Cursor, ...), who uses each, the dates and whether an employee who paid was reimbursed. Additive only.
CREATE TABLE "subscription_categories" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "subscription_categories_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "subscription_categories_org_id_name_key" ON "subscription_categories"("org_id", "name");

CREATE TABLE "tool_subscriptions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_id" UUID NOT NULL,
  "category_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "account_ref" TEXT,
  "slots" INTEGER NOT NULL DEFAULT 1,
  "used_by_ids" UUID[] DEFAULT ARRAY[]::UUID[],
  "paid_by" TEXT NOT NULL DEFAULT 'company',
  "purchased_by_id" UUID,
  "start_date" DATE NOT NULL,
  "end_date" DATE,
  "cost" DECIMAL(14,2),
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "reimbursement_status" TEXT NOT NULL DEFAULT 'not_needed',
  "reimbursed_on" DATE,
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tool_subscriptions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "tool_subscriptions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "subscription_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "tool_subscriptions_org_id_idx" ON "tool_subscriptions"("org_id");
CREATE INDEX "tool_subscriptions_category_id_idx" ON "tool_subscriptions"("category_id");
