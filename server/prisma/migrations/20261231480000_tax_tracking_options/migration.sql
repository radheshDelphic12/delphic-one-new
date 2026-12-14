-- GST & TDS: tracking options and TDS counted as profit (additive).
CREATE TABLE "group_tax_settings" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_group_id" UUID NOT NULL,
  "gst_tracking" BOOLEAN NOT NULL DEFAULT true,
  "gst_from" TEXT,
  "tds_tracking" BOOLEAN NOT NULL DEFAULT true,
  "tds_from" TEXT,
  "updated_by" UUID,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "group_tax_settings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "group_tax_settings_org_group_id_key" ON "group_tax_settings"("org_group_id");

CREATE TABLE "tds_profit_marks" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_group_id" UUID NOT NULL,
  "source_type" TEXT NOT NULL,
  "source_id" UUID NOT NULL,
  "created_by" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tds_profit_marks_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "tds_profit_marks_org_group_id_source_type_source_id_key" ON "tds_profit_marks"("org_group_id", "source_type", "source_id");

CREATE TABLE "group_balance_snapshots" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_group_id" UUID NOT NULL,
  "month" TEXT NOT NULL,
  "components" JSONB NOT NULL,
  "system_balance" DECIMAL(16,2) NOT NULL,
  "reports_balance" DECIMAL(16,2),
  "taken_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "group_balance_snapshots_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "group_balance_snapshots_org_group_id_month_key" ON "group_balance_snapshots"("org_group_id", "month");
