-- Team Feedback: a colleague gives feedback about another colleague; only the viewers an admin names (and the admins who manage it) read it. Additive.
CREATE TABLE "team_feedback" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "about_membership_id" UUID NOT NULL,
    "from_membership_id" UUID NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'appreciation',
    "rating" INTEGER,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "team_feedback_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "team_feedback_org_id_created_at_idx" ON "team_feedback"("org_id", "created_at");
CREATE INDEX "team_feedback_about_membership_id_idx" ON "team_feedback"("about_membership_id");
CREATE INDEX "team_feedback_from_membership_id_idx" ON "team_feedback"("from_membership_id");

CREATE TABLE "team_feedback_viewer" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "org_membership_id" UUID NOT NULL,
    "added_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "team_feedback_viewer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "team_feedback_viewer_org_id_org_membership_id_key" ON "team_feedback_viewer"("org_id", "org_membership_id");
