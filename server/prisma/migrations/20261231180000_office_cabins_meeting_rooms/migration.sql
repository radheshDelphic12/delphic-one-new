-- People > Seating: a seat can be a desk or a cabin. People > Meeting rooms: rooms of an office and their bookings. Additive only.
ALTER TABLE "office_seats" ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'desk';

CREATE TABLE IF NOT EXISTS "office_rooms" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "capacity" INTEGER NOT NULL DEFAULT 4,
    "floor" TEXT,
    "amenities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "office_rooms_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "office_rooms_location_id_name_key" ON "office_rooms"("location_id", "name");
CREATE INDEX IF NOT EXISTS "office_rooms_org_id_location_id_idx" ON "office_rooms"("org_id", "location_id");

CREATE TABLE IF NOT EXISTS "office_room_bookings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "note" TEXT,
    "attendees" INTEGER,
    "start_at" TIMESTAMP(3) NOT NULL,
    "end_at" TIMESTAMP(3) NOT NULL,
    "booked_by" UUID NOT NULL,
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "office_room_bookings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "office_room_bookings_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "office_rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "office_room_bookings_room_id_start_at_idx" ON "office_room_bookings"("room_id", "start_at");
CREATE INDEX IF NOT EXISTS "office_room_bookings_org_id_start_at_idx" ON "office_room_bookings"("org_id", "start_at");
