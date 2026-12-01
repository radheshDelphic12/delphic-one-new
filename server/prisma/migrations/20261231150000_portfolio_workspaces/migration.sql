-- Portfolio workspaces: a company Acconcy invests in gets its own workspace (module "portfolio") with its revenue / expenses by period
-- and month locks; the Acconcy company row points at it. Additive only: two new tables and one nullable column.
ALTER TABLE "ax_investees" ADD COLUMN "portfolio_org_id" UUID;
CREATE UNIQUE INDEX "ax_investees_portfolio_org_id_key" ON "ax_investees"("portfolio_org_id");

CREATE TABLE "pf_entries" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "period" TEXT NOT NULL,
    "period_start" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "category" TEXT,
    "amount" DECIMAL(16,2) NOT NULL,
    "notes" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "pf_entries_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "pf_entries_org_id_period_start_idx" ON "pf_entries"("org_id", "period_start");
ALTER TABLE "pf_entries" ADD CONSTRAINT "pf_entries_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "pf_month_locks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "month" TEXT NOT NULL,
    "locked_by" UUID,
    "locked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pf_month_locks_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "pf_month_locks_org_id_month_key" ON "pf_month_locks"("org_id", "month");
ALTER TABLE "pf_month_locks" ADD CONSTRAINT "pf_month_locks_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
