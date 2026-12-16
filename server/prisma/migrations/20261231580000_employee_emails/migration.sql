-- Employee Onboarding & Exit Emails: editable templates, a record of what HR sent, and the FnF date rule.
ALTER TABLE "orgs" ADD COLUMN "fnf_days_after_lwd" INTEGER NOT NULL DEFAULT 45;

CREATE TABLE "employee_email_templates" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "updated_by" UUID,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "employee_email_templates_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "employee_email_templates_org_id_kind_key" ON "employee_email_templates"("org_id", "kind");

CREATE TABLE "employee_email_logs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_id" UUID NOT NULL,
  "org_membership_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "to_email" TEXT NOT NULL,
  "cc_email" TEXT,
  "subject" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "fnf_date" DATE,
  "outbox_id" UUID,
  "sent_by" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "employee_email_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "employee_email_logs_org_id_org_membership_id_idx" ON "employee_email_logs"("org_id", "org_membership_id");
