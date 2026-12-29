-- A person's own profile picture. Additive.
ALTER TABLE "users" ADD COLUMN "photo_stored" TEXT, ADD COLUMN "photo_mime" TEXT, ADD COLUMN "photo_updated_at" TIMESTAMP(3);
