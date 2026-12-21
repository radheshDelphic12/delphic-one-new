-- Payroll: the company's salary template (component percentages) with PF and ESIC switches and rates. Additive.
CREATE TABLE "payroll_salary_templates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "components" JSONB NOT NULL,
    "pf_enabled" BOOLEAN NOT NULL DEFAULT true,
    "pf_for_all" BOOLEAN NOT NULL DEFAULT false,
    "pf_employee_rate" DECIMAL(5,2) NOT NULL DEFAULT 12,
    "pf_employer_rate" DECIMAL(5,2) NOT NULL DEFAULT 12,
    "pf_wage_ceiling" DECIMAL(12,2) NOT NULL DEFAULT 15000,
    "esi_enabled" BOOLEAN NOT NULL DEFAULT false,
    "esi_employee_rate" DECIMAL(5,2) NOT NULL DEFAULT 0.75,
    "esi_employer_rate" DECIMAL(5,2) NOT NULL DEFAULT 3.25,
    "esi_gross_ceiling" DECIMAL(12,2) NOT NULL DEFAULT 21000,
    "updated_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payroll_salary_templates_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "payroll_salary_templates_org_id_key" ON "payroll_salary_templates"("org_id");
ALTER TABLE "payroll_salary_templates" ADD CONSTRAINT "payroll_salary_templates_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
