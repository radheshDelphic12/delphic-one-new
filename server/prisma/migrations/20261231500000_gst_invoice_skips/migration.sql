-- Group Dashboard > GST & TDS: one sales invoice the group does not want tracked in GST challans (marking and un-marking is one row).
CREATE TABLE "gst_invoice_skips" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_group_id" UUID NOT NULL,
  "source_type" TEXT NOT NULL,
  "source_id" UUID NOT NULL,
  "created_by" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "gst_invoice_skips_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "gst_invoice_skips_org_group_id_source_type_source_id_key" ON "gst_invoice_skips"("org_group_id", "source_type", "source_id");
