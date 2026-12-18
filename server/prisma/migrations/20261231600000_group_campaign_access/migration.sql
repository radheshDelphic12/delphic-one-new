-- Group Dashboard > Marketing: share a campaign with emails, view only or edit. Additive.
CREATE TABLE "group_campaign_access" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "campaign_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "level" TEXT NOT NULL DEFAULT 'view',
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "group_campaign_access_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "group_campaign_access_campaign_id_email_key" ON "group_campaign_access"("campaign_id", "email");
CREATE INDEX "group_campaign_access_email_idx" ON "group_campaign_access"("email");
ALTER TABLE "group_campaign_access" ADD CONSTRAINT "group_campaign_access_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "group_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
