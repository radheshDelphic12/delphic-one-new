-- Delphic One leads: who brought a lead (BDA), who works it (Sales), and a typed activity log (call, meeting, follow-up, demo, trial)
-- so the Performance report can count them. Additive; existing rows keep working.
ALTER TABLE "dox_leads" ADD COLUMN "bda_user_id" UUID;
ALTER TABLE "dox_leads" ADD COLUMN "sales_user_id" UUID;
ALTER TABLE "dox_leads" ADD COLUMN "last_activity_at" TIMESTAMP(3);
CREATE INDEX "dox_leads_org_id_bda_user_id_idx" ON "dox_leads"("org_id", "bda_user_id");
CREATE INDEX "dox_leads_org_id_sales_user_id_idx" ON "dox_leads"("org_id", "sales_user_id");
CREATE INDEX "dox_leads_org_id_created_at_idx" ON "dox_leads"("org_id", "created_at");

-- Leads that already exist: the person who made the lead is the BDA, the old owner is the Sales person.
UPDATE "dox_leads" SET "bda_user_id" = "created_by", "sales_user_id" = "owner_user_id";

ALTER TABLE "dox_lead_notes" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'note';
ALTER TABLE "dox_lead_notes" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'done';
ALTER TABLE "dox_lead_notes" ADD COLUMN "on_date" DATE;
CREATE INDEX "dox_lead_notes_org_id_created_at_idx" ON "dox_lead_notes"("org_id", "created_at");
CREATE INDEX "dox_lead_notes_org_id_kind_idx" ON "dox_lead_notes"("org_id", "kind");

-- Earlier notes that moved a lead to a stage are the stage moves of the history.
UPDATE "dox_lead_notes" SET "kind" = 'stage' WHERE "stage_to" IS NOT NULL;
