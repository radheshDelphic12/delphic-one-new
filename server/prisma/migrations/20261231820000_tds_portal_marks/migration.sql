-- GST & TDS > TDS receivable: tick on an invoice that its TDS refund shows on the income tax portal.
CREATE TABLE "tds_portal_marks" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_group_id" UUID NOT NULL,
  "invoice_kind" TEXT NOT NULL,
  "invoice_id" UUID NOT NULL,
  "checked_on" DATE NOT NULL,
  "checked_by" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tds_portal_marks_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "tds_portal_marks_org_group_id_invoice_kind_invoice_id_key" ON "tds_portal_marks"("org_group_id", "invoice_kind", "invoice_id");
