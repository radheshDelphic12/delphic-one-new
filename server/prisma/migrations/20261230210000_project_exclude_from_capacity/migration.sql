-- A project tagged here is not counted in People > Capacity & Allocation > Team Capacity (allocation counts). Off by default.
ALTER TABLE "accounts" ADD COLUMN "exclude_from_capacity" BOOLEAN NOT NULL DEFAULT false;
