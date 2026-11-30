-- Book Keeping invoices and vendor purchases (bills with no project) can be left out of Financials. On by default: both are counted.
ALTER TABLE "group_invoices" ADD COLUMN "track_in_financials" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "vendor_purchases" ADD COLUMN "track_in_financials" BOOLEAN NOT NULL DEFAULT true;
