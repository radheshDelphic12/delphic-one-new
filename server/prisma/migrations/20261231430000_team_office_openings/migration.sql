-- Open positions of a team, split by office (additive).
CREATE TABLE "team_office_openings" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "team_id" UUID NOT NULL,
  "location_id" UUID NOT NULL,
  "positions" INTEGER NOT NULL,
  CONSTRAINT "team_office_openings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "team_office_openings_team_id_location_id_key" ON "team_office_openings"("team_id", "location_id");
CREATE INDEX "team_office_openings_location_id_idx" ON "team_office_openings"("location_id");
ALTER TABLE "team_office_openings" ADD CONSTRAINT "team_office_openings_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "team_office_openings" ADD CONSTRAINT "team_office_openings_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
