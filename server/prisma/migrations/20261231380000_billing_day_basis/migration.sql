-- Project billing: spread a monthly rate over working days (default) or every calendar day (additive).
ALTER TABLE "accounts" ADD COLUMN "billing_day_basis" TEXT NOT NULL DEFAULT 'working';
