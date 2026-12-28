-- Who wrote the feedback of an interview round, and when (the interviewer, HR or a manager can all write it).
ALTER TABLE "interview_rounds" ADD COLUMN "feedback_by" UUID;
ALTER TABLE "interview_rounds" ADD COLUMN "feedback_by_name" TEXT;
ALTER TABLE "interview_rounds" ADD COLUMN "feedback_at" TIMESTAMP(3);
