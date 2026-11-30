-- Month lock: a locked month (and every month before it) cannot be changed. org_id NULL = the whole group.
CREATE TABLE "month_locks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_group_id" UUID NOT NULL,
    "org_id" UUID,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "reason" TEXT,
    "locked_by" UUID,
    "locked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "month_locks_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "month_locks_org_group_id_year_month_idx" ON "month_locks"("org_group_id", "year", "month");
