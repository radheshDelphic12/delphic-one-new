-- Adoption dashboard: how many times a person opened a screen on a day (screen path only, never page content). Additive.
CREATE TABLE "feature_visits" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "screen" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "hits" INTEGER NOT NULL DEFAULT 1,
    "first_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feature_visits_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "feature_visits_org_id_user_id_screen_day_key" ON "feature_visits"("org_id", "user_id", "screen", "day");

CREATE INDEX "feature_visits_org_id_day_idx" ON "feature_visits"("org_id", "day");
