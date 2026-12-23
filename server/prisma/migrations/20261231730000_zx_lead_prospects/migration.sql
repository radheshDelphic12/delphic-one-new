-- Automated lead prospects: AI-found companies and decision makers, reviewed by a person before they become Zephyr leads.
CREATE TABLE "zx_lead_prospects" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "run_id" TEXT,
    "company" TEXT NOT NULL,
    "website" TEXT,
    "person_name" TEXT,
    "role" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "linkedin_url" TEXT,
    "source_url" TEXT,
    "city" TEXT,
    "industry" TEXT,
    "dedupe_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'new',
    "channel" TEXT,
    "last_contacted_at" TIMESTAMP(3),
    "notes" TEXT,
    "lead_id" UUID,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "zx_lead_prospects_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "zx_lead_prospects_org_id_dedupe_key_key" ON "zx_lead_prospects"("org_id", "dedupe_key");
CREATE INDEX "zx_lead_prospects_org_id_status_idx" ON "zx_lead_prospects"("org_id", "status");
CREATE INDEX "zx_lead_prospects_org_id_email_idx" ON "zx_lead_prospects"("org_id", "email");
CREATE INDEX "zx_lead_prospects_org_id_run_id_idx" ON "zx_lead_prospects"("org_id", "run_id");

ALTER TABLE "zx_lead_prospects" ADD CONSTRAINT "zx_lead_prospects_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
