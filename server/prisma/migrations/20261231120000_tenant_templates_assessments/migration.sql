-- Customer workspaces run the interview and assessment modules: templates, questions and tests get the company that owns them.
-- Additive only: nullable columns and indexes. Existing rows stay null, which the tenant read guard treats as ours (never shown to a customer).
ALTER TABLE "interview_templates" ADD COLUMN "org_id" UUID;
ALTER TABLE "assessment_questions" ADD COLUMN "org_id" UUID;
ALTER TABLE "assessment_tests" ADD COLUMN "org_id" UUID;

CREATE INDEX "interview_templates_org_id_idx" ON "interview_templates"("org_id");
CREATE INDEX "assessment_questions_org_id_idx" ON "assessment_questions"("org_id");
CREATE INDEX "assessment_tests_org_id_idx" ON "assessment_tests"("org_id");
