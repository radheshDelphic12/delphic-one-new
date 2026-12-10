-- Credit notes: optional GST and TDS. "amount" stays the net credit (base_amount + gst_amount - tds_amount).
ALTER TABLE "credit_notes" ADD COLUMN "base_amount" DECIMAL(14,2);
ALTER TABLE "credit_notes" ADD COLUMN "gst_rate" DECIMAL(5,2);
ALTER TABLE "credit_notes" ADD COLUMN "gst_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "credit_notes" ADD COLUMN "tds_rate" DECIMAL(5,2);
ALTER TABLE "credit_notes" ADD COLUMN "tds_amount" DECIMAL(14,2) NOT NULL DEFAULT 0;
