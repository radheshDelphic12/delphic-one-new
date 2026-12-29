-- People > Door access: the entry / exit doors of each office and who may use each. Door devices are integrated later.
CREATE TABLE "access_doors" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_id" UUID NOT NULL,
  "location_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "direction" TEXT NOT NULL DEFAULT 'both',
  "access_mode" TEXT NOT NULL DEFAULT 'office',
  "active" BOOLEAN NOT NULL DEFAULT true,
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "access_doors_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "access_doors_org_id_location_id_name_key" ON "access_doors"("org_id", "location_id", "name");

CREATE TABLE "access_door_people" (
  "door_id" UUID NOT NULL,
  "holder_id" UUID NOT NULL,
  CONSTRAINT "access_door_people_pkey" PRIMARY KEY ("door_id", "holder_id"),
  CONSTRAINT "access_door_people_door_id_fkey" FOREIGN KEY ("door_id") REFERENCES "access_doors"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
