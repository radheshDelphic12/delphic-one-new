-- A meeting or demo that was planned keeps counting as "scheduled" after it is marked done or cancelled. Additive.
ALTER TABLE "dox_lead_notes" ADD COLUMN "was_planned" BOOLEAN NOT NULL DEFAULT false;
UPDATE "dox_lead_notes" SET "was_planned" = true WHERE "status" IN ('scheduled', 'cancelled');
