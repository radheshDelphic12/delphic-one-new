-- Our Group milestones: a milestone of the whole group (no company), and announcing a milestone to all employees between two dates.
ALTER TABLE "group_company_milestones" ALTER COLUMN "company_id" DROP NOT NULL;
ALTER TABLE "group_company_milestones" ADD COLUMN "org_group_id" UUID;
ALTER TABLE "group_company_milestones" ADD COLUMN "announce_from" DATE;
ALTER TABLE "group_company_milestones" ADD COLUMN "announce_until" DATE;
UPDATE "group_company_milestones" m SET "org_group_id" = c."org_group_id" FROM "group_companies" c WHERE c."id" = m."company_id";
CREATE INDEX "group_company_milestones_org_group_id_idx" ON "group_company_milestones"("org_group_id");
ALTER TABLE "group_company_milestones" ADD CONSTRAINT "group_company_milestones_org_group_id_fkey" FOREIGN KEY ("org_group_id") REFERENCES "org_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;
