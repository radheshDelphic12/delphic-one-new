-- Public holidays marked on one project, and whether the project bills them (additive).
-- NULL = not set: holidays are simply not working days, as before.
ALTER TABLE "accounts" ADD COLUMN "public_holidays_billable" BOOLEAN;

CREATE TABLE "project_holidays" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "label" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_holidays_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "project_holidays_account_id_date_key" ON "project_holidays"("account_id", "date");
CREATE INDEX "project_holidays_org_id_idx" ON "project_holidays"("org_id");

ALTER TABLE "project_holidays" ADD CONSTRAINT "project_holidays_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
