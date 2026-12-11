-- Public share link for an AI interview recording (additive).
ALTER TABLE "ai_interviews" ADD COLUMN "recording_share_token" TEXT,
  ADD COLUMN "recording_shared_by" UUID,
  ADD COLUMN "recording_shared_at" TIMESTAMP(3);
CREATE UNIQUE INDEX "ai_interviews_recording_share_token_key" ON "ai_interviews"("recording_share_token");
