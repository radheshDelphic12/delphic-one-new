-- Saved ways of sending a document for signature: title, what it is for, which document, note and who signs in which order.
CREATE TABLE "sign_templates" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "title" TEXT,
  "tag_kind" TEXT NOT NULL DEFAULT 'other',
  "doc_type" TEXT,
  "note" TEXT,
  "steps" JSONB NOT NULL DEFAULT '[]',
  "created_by" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deleted_at" TIMESTAMP(3),
  CONSTRAINT "sign_templates_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "sign_templates_org_id_deleted_at_idx" ON "sign_templates"("org_id", "deleted_at");
