-- Group Dashboard > "Group reports from": the month a holding group's reports start at (YYYY-MM). Additive, nullable.
ALTER TABLE "org_groups" ADD COLUMN "reports_start_month" TEXT;
