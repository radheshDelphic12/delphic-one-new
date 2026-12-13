-- An uploaded vendor invoice file can be linked to an invoice of Finance, and the team can correct what the vendor typed (additive).
ALTER TABLE "vendor_portal_invoices" ADD COLUMN "linked_invoice_id" UUID,
  ADD COLUMN "edited_by" UUID,
  ADD COLUMN "edited_at" TIMESTAMP(3);
CREATE INDEX "vendor_portal_invoices_linked_invoice_id_idx" ON "vendor_portal_invoices"("linked_invoice_id");
