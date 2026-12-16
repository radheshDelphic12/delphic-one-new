-- Escalations can be deleted (kept in the table, hidden everywhere). Additive.
ALTER TABLE "escalations" ADD COLUMN "deleted_at" TIMESTAMP(3);
ALTER TABLE "escalations" ADD COLUMN "deleted_by" UUID;
