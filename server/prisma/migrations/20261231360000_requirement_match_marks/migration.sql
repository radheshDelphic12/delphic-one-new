-- Suggestions on a requirement: a recruiter's checked / skipped / ignored mark on a suggested profile or vendor (additive).
CREATE TABLE "requirement_match_marks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "requirement_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "target_id" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "note" TEXT,
    "marked_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "requirement_match_marks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "requirement_match_marks_requirement_id_kind_target_id_key" ON "requirement_match_marks"("requirement_id", "kind", "target_id");

CREATE INDEX "requirement_match_marks_org_id_requirement_id_idx" ON "requirement_match_marks"("org_id", "requirement_id");
