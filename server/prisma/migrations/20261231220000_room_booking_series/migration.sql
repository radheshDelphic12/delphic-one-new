-- People > Meeting rooms: recurring bookings. Each meeting of a series is its own booking row (so clashes, the daily limit and
-- cancelling one date work as before); series_id ties them together and repeat_rule says how it repeats. Additive only.
ALTER TABLE "office_room_bookings" ADD COLUMN IF NOT EXISTS "series_id" UUID;
ALTER TABLE "office_room_bookings" ADD COLUMN IF NOT EXISTS "repeat_rule" TEXT;
CREATE INDEX IF NOT EXISTS "office_room_bookings_series_id_idx" ON "office_room_bookings"("series_id");
