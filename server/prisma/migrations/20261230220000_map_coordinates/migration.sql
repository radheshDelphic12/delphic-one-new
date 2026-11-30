-- Group Dashboard > Map: optional coordinates on offices, client / project accounts and Zephyr properties (sites and outlets already have them).
ALTER TABLE "locations" ADD COLUMN "latitude" DECIMAL(9,6), ADD COLUMN "longitude" DECIMAL(9,6);
ALTER TABLE "accounts" ADD COLUMN "latitude" DECIMAL(9,6), ADD COLUMN "longitude" DECIMAL(9,6);
ALTER TABLE "zx_properties" ADD COLUMN "latitude" DECIMAL(9,6), ADD COLUMN "longitude" DECIMAL(9,6);
