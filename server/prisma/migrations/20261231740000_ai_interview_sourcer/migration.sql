-- AI interview: the recruiter who sourced the candidate (name kept as it was on the day).
ALTER TABLE "ai_interviews" ADD COLUMN "sourcer_id" UUID, ADD COLUMN "sourcer_name" TEXT;
