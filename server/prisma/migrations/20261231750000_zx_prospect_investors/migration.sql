-- Automated leads can be real estate investors: a company or an individual. An individual has no company, so company becomes optional.
ALTER TABLE "zx_lead_prospects" ALTER COLUMN "company" DROP NOT NULL;
ALTER TABLE "zx_lead_prospects" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'company';
ALTER TABLE "zx_lead_prospects" ADD COLUMN "investor_type" TEXT;
ALTER TABLE "zx_lead_prospects" ADD COLUMN "interest" TEXT;
