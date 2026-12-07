-- Group Dashboard > Notebook: personal multi-page notebook of a group super admin (additive).
CREATE TABLE "group_notebook_pages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_group_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "title" TEXT NOT NULL DEFAULT 'Untitled page',
    "body" TEXT NOT NULL DEFAULT '',
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "group_notebook_pages_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "group_notebook_pages_org_group_id_user_id_position_idx" ON "group_notebook_pages"("org_group_id", "user_id", "position");
