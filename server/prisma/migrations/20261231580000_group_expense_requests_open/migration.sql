-- Office expense requests are open to every employee of the group unless the group admin restricts them to the listed emails. Additive.
ALTER TABLE "group_expense_settings" ADD COLUMN "requests_open" BOOLEAN NOT NULL DEFAULT true;
