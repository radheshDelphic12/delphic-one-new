-- Password Logger sharing: a person's own logins, view or edit access, and password managers named by an admin. Additive.
ALTER TABLE "vault_entries" ADD COLUMN "owner_id" UUID;
ALTER TABLE "vault_grants" ADD COLUMN "level" TEXT NOT NULL DEFAULT 'view';
CREATE TABLE "vault_managers" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "added_by" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "vault_managers_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "vault_managers_org_id_user_id_key" ON "vault_managers"("org_id", "user_id");
CREATE INDEX "vault_managers_user_id_idx" ON "vault_managers"("user_id");
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'vault_access_given';
ALTER TYPE "NotificationEntityType" ADD VALUE IF NOT EXISTS 'vault_entry';
