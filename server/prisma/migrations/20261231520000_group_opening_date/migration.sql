-- Group Expenses > Money check / Balance match start from a DATE (the day the opening balance is true), not only a month.
ALTER TABLE "group_expense_settings" ADD COLUMN "opening_date" TEXT;
UPDATE "group_expense_settings" SET "opening_date" = "opening_month" || '-01' WHERE "opening_month" IS NOT NULL;
