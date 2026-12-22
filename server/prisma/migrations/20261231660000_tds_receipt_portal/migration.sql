-- A TDS refund can be marked as shown on the income tax portal (ticked by hand once checked there).
ALTER TABLE "tds_receipts" ADD COLUMN "portal_reflected" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "tds_receipts" ADD COLUMN "portal_checked_on" DATE;
