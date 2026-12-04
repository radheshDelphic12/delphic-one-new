-- Provident Fund enrolment per salary structure (default off: nothing changes for existing employees).
ALTER TABLE "salary_structures" ADD COLUMN "pf_enrolled" BOOLEAN NOT NULL DEFAULT false;
