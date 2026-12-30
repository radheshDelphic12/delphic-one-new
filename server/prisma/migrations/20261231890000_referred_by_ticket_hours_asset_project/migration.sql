-- Employees: who referred them (a colleague's name or an outside person).
ALTER TABLE "org_memberships" ADD COLUMN "referred_by" TEXT;

-- Project Management tickets: scheduled (ideal) hours, hours actually taken, and the start / end dates of the task.
ALTER TABLE "pm_tickets" ADD COLUMN "estimated_hours" DECIMAL(7,2);
ALTER TABLE "pm_tickets" ADD COLUMN "actual_hours" DECIMAL(7,2);
ALTER TABLE "pm_tickets" ADD COLUMN "start_date" DATE;
ALTER TABLE "pm_tickets" ADD COLUMN "end_date" DATE;

-- Assets: the project the device is being used on (optional).
ALTER TABLE "assets" ADD COLUMN "project_account_id" UUID;
ALTER TABLE "assets" ADD CONSTRAINT "assets_project_account_id_fkey" FOREIGN KEY ("project_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
