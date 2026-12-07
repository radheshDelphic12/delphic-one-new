-- Benchmark hours of one project month, when changed from the project's own (additive).
CREATE TABLE "project_month_benchmarks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "period_month" INTEGER NOT NULL,
    "period_year" INTEGER NOT NULL,
    "hours" INTEGER NOT NULL,
    "set_by" UUID NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_month_benchmarks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "project_month_benchmarks_account_id_period_month_period_year_key" ON "project_month_benchmarks"("account_id", "period_month", "period_year");

ALTER TABLE "project_month_benchmarks" ADD CONSTRAINT "project_month_benchmarks_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
