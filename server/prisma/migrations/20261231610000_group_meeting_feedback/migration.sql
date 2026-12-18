-- Group Dashboard > Travel: optional feedback on a meeting, which can also be a follow-up of a Directory contact (one record, shown in both places). Additive.
ALTER TABLE "group_directory_followups" ADD COLUMN "meeting_key" TEXT;
ALTER TABLE "group_directory_followups" ADD COLUMN "meeting_label" TEXT;

CREATE TABLE "group_meeting_feedback" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_group_id" UUID NOT NULL,
    "meeting_key" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "contact_id" UUID,
    "followup_id" UUID,
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "group_meeting_feedback_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "group_meeting_feedback_org_group_id_meeting_key_key" ON "group_meeting_feedback"("org_group_id", "meeting_key");
CREATE UNIQUE INDEX "group_meeting_feedback_followup_id_key" ON "group_meeting_feedback"("followup_id");
CREATE INDEX "group_meeting_feedback_contact_id_idx" ON "group_meeting_feedback"("contact_id");
ALTER TABLE "group_meeting_feedback" ADD CONSTRAINT "group_meeting_feedback_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "group_directory_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "group_meeting_feedback" ADD CONSTRAINT "group_meeting_feedback_followup_id_fkey" FOREIGN KEY ("followup_id") REFERENCES "group_directory_followups"("id") ON DELETE SET NULL ON UPDATE CASCADE;
