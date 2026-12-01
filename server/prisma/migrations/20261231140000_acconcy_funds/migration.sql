-- Acconcy: funds it manages, their investors (commitments) and capital calls / distributions; an investment can come from a fund.
-- Additive only: new tables and one nullable column.
CREATE TABLE "ax_funds" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "code" TEXT,
    "name" TEXT NOT NULL,
    "vintage_year" INTEGER,
    "target_size" DECIMAL(16,2),
    "management_fee_pct" DECIMAL(6,3),
    "carry_pct" DECIMAL(6,3),
    "hurdle_pct" DECIMAL(6,3),
    "status" TEXT NOT NULL DEFAULT 'raising',
    "description" TEXT,
    "notes" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "ax_funds_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ax_funds_org_id_idx" ON "ax_funds"("org_id");
ALTER TABLE "ax_funds" ADD CONSTRAINT "ax_funds_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ax_fund_investors" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "fund_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "investor_type" TEXT NOT NULL DEFAULT 'individual',
    "email" TEXT,
    "phone" TEXT,
    "commitment" DECIMAL(16,2) NOT NULL,
    "committed_on" DATE,
    "notes" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "ax_fund_investors_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ax_fund_investors_fund_id_idx" ON "ax_fund_investors"("fund_id");
ALTER TABLE "ax_fund_investors" ADD CONSTRAINT "ax_fund_investors_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ax_fund_investors" ADD CONSTRAINT "ax_fund_investors_fund_id_fkey" FOREIGN KEY ("fund_id") REFERENCES "ax_funds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ax_fund_transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "fund_id" UUID NOT NULL,
    "investor_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "event_id" UUID NOT NULL,
    "txn_date" DATE NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "notes" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "ax_fund_transactions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ax_fund_transactions_fund_id_idx" ON "ax_fund_transactions"("fund_id");
CREATE INDEX "ax_fund_transactions_event_id_idx" ON "ax_fund_transactions"("event_id");
ALTER TABLE "ax_fund_transactions" ADD CONSTRAINT "ax_fund_transactions_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ax_fund_transactions" ADD CONSTRAINT "ax_fund_transactions_fund_id_fkey" FOREIGN KEY ("fund_id") REFERENCES "ax_funds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ax_fund_transactions" ADD CONSTRAINT "ax_fund_transactions_investor_id_fkey" FOREIGN KEY ("investor_id") REFERENCES "ax_fund_investors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ax_investments" ADD COLUMN "fund_id" UUID;
ALTER TABLE "ax_investments" ADD CONSTRAINT "ax_investments_fund_id_fkey" FOREIGN KEY ("fund_id") REFERENCES "ax_funds"("id") ON DELETE SET NULL ON UPDATE CASCADE;
