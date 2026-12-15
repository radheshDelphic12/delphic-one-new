-- Group Dashboard > GST & TDS: skipping is no longer only for sales-invoice GST. The same table now also skips vendor GST (input credit) and
-- salary / vendor TDS rows, one tax at a time (a vendor bill carries both GST and TDS).
ALTER TABLE "gst_invoice_skips" RENAME TO "tax_skips";
ALTER TABLE "tax_skips" RENAME CONSTRAINT "gst_invoice_skips_pkey" TO "tax_skips_pkey";
ALTER TABLE "tax_skips" ADD COLUMN "tax" TEXT NOT NULL DEFAULT 'gst';
DROP INDEX "gst_invoice_skips_org_group_id_source_type_source_id_key";
CREATE UNIQUE INDEX "tax_skips_org_group_id_tax_source_type_source_id_key" ON "tax_skips"("org_group_id", "tax", "source_type", "source_id");
