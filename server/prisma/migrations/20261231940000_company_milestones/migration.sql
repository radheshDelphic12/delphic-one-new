-- Our Group: projected and achieved milestones of each group company (additive).
CREATE TABLE "group_company_milestones" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "projected_date" DATE,
    "achieved_date" DATE,
    "note" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "group_company_milestones_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "group_company_milestones_company_id_idx" ON "group_company_milestones"("company_id");
ALTER TABLE "group_company_milestones" ADD CONSTRAINT "group_company_milestones_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "group_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
