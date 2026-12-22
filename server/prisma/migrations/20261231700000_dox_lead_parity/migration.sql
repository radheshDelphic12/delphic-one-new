-- Delphic One leads, same rules as Delphic Global accounts: a lead that is Not active is locked until it is reactivated with a reason,
-- who first brought a lead is kept (the credit does not move when the lead is handed over), and a meeting or demo keeps its details
-- (online / offline, date and time, place, length, the team members who attend). Additive.
ALTER TABLE "dox_leads" ADD COLUMN "is_locked" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "dox_leads" ADD COLUMN "origin_user_id" UUID;
UPDATE "dox_leads" SET "origin_user_id" = COALESCE("bda_user_id", "created_by");
UPDATE "dox_leads" SET "is_locked" = true WHERE "stage" = 'lost';

ALTER TABLE "dox_lead_notes" ADD COLUMN "meeting_mode" TEXT;
ALTER TABLE "dox_lead_notes" ADD COLUMN "meeting_at" TIMESTAMP(3);
ALTER TABLE "dox_lead_notes" ADD COLUMN "location" TEXT;
ALTER TABLE "dox_lead_notes" ADD COLUMN "duration_minutes" INTEGER;
ALTER TABLE "dox_lead_notes" ADD COLUMN "attendee_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];
ALTER TABLE "dox_lead_notes" ADD COLUMN "updated_at" TIMESTAMP(3);
CREATE INDEX "dox_lead_notes_org_id_meeting_at_idx" ON "dox_lead_notes"("org_id", "meeting_at");
