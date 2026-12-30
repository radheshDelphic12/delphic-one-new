-- Which salary mails went to whom and when, per payslip: the payslip itself, or the "salary credited" notice. Additive.
CREATE TABLE "payslip_emails" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_id" UUID NOT NULL,
  "payslip_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "to_email" TEXT NOT NULL,
  "sent_by" UUID NOT NULL,
  "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payslip_emails_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "payslip_emails_payslip_id_kind_idx" ON "payslip_emails"("payslip_id", "kind");
CREATE INDEX "payslip_emails_org_id_idx" ON "payslip_emails"("org_id");
ALTER TABLE "payslip_emails" ADD CONSTRAINT "payslip_emails_payslip_id_fkey" FOREIGN KEY ("payslip_id") REFERENCES "payslips"("id") ON DELETE CASCADE ON UPDATE CASCADE;
