-- Challans: interest and late fee paid with the tax, and the invoices / salary TDS the challan pays. Additive.
ALTER TABLE "tax_challans" ADD COLUMN "interest_amount" DECIMAL(16,2) NOT NULL DEFAULT 0;
ALTER TABLE "tax_challans" ADD COLUMN "fee_amount" DECIMAL(16,2) NOT NULL DEFAULT 0;
ALTER TABLE "tax_challans" ADD COLUMN "mappings" JSONB NOT NULL DEFAULT '[]';
