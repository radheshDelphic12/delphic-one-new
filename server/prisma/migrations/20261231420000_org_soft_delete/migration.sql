-- Remove a workspace from the group without losing its data (additive).
ALTER TABLE "orgs" ADD COLUMN "deleted_at" TIMESTAMP(3),
  ADD COLUMN "deleted_by" UUID,
  ADD COLUMN "delete_reason" TEXT;
