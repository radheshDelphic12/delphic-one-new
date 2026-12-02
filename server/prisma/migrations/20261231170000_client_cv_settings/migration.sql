-- Client CV (an extra feature, off until an admin switches it on): one settings row per company. Additive only.
CREATE TABLE IF NOT EXISTS "client_cv_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT false,
    "default_target_percent" INTEGER NOT NULL DEFAULT 80,
    "updated_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "client_cv_settings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "client_cv_settings_org_id_key" ON "client_cv_settings"("org_id");
