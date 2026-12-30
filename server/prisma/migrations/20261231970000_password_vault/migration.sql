-- Password Logger: logins of each company and of clients' platforms (password stored encrypted), who is given access, and a history. Additive.
CREATE TABLE "vault_entries" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "account_id" UUID,
  "client_name" TEXT,
  "title" TEXT NOT NULL,
  "url" TEXT,
  "username" TEXT,
  "secret_enc" TEXT,
  "notes" TEXT,
  "password_changed_at" TIMESTAMP(3),
  "created_by" UUID NOT NULL,
  "archived_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "vault_entries_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "vault_entries_org_id_idx" ON "vault_entries"("org_id");
CREATE TABLE "vault_grants" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "entry_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "granted_by" UUID NOT NULL,
  "granted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMP(3),
  "revoked_at" TIMESTAMP(3),
  "revoked_by" UUID,
  "revoke_reason" TEXT,
  CONSTRAINT "vault_grants_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "vault_grants_entry_id_idx" ON "vault_grants"("entry_id");
CREATE INDEX "vault_grants_user_id_idx" ON "vault_grants"("user_id");
ALTER TABLE "vault_grants" ADD CONSTRAINT "vault_grants_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "vault_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE TABLE "vault_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "entry_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "action" TEXT NOT NULL,
  "detail" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "vault_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "vault_events_entry_id_idx" ON "vault_events"("entry_id");
ALTER TABLE "vault_events" ADD CONSTRAINT "vault_events_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "vault_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
