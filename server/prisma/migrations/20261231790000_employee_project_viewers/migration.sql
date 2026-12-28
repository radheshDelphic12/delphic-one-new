-- Employee projects (People): a view-only register of who is on which project. These are the people an admin lets read it. Additive.
CREATE TABLE "employee_project_viewer" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "org_membership_id" UUID NOT NULL,
    "added_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "employee_project_viewer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "employee_project_viewer_org_id_org_membership_id_key" ON "employee_project_viewer"("org_id", "org_membership_id");
