-- People > Seating: a cabin can seat several people. Each seat gets a capacity (1 for a desk), and who sits where moves to
-- office_seat_people (one row per person, a person has one seat at most). Existing assignments are copied over unchanged.
ALTER TABLE "office_seats" ADD COLUMN "capacity" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE "office_seat_people" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "seat_id" UUID NOT NULL,
    "org_membership_id" UUID NOT NULL,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "office_seat_people_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "office_seat_people_org_membership_id_key" ON "office_seat_people"("org_membership_id");
CREATE INDEX "office_seat_people_seat_id_idx" ON "office_seat_people"("seat_id");
ALTER TABLE "office_seat_people" ADD CONSTRAINT "office_seat_people_seat_id_fkey" FOREIGN KEY ("seat_id") REFERENCES "office_seats"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "office_seat_people" ("seat_id", "org_membership_id", "assigned_at")
SELECT "id", "org_membership_id", COALESCE("assigned_at", CURRENT_TIMESTAMP) FROM "office_seats" WHERE "org_membership_id" IS NOT NULL;

DROP INDEX IF EXISTS "office_seats_org_membership_id_key";
ALTER TABLE "office_seats" DROP COLUMN "org_membership_id", DROP COLUMN "assigned_at";
