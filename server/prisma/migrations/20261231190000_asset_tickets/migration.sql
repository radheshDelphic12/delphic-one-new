-- People > My assets: asset tickets (a new asset, or a problem with one held). Additive only.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'asset_ticket_raised';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'asset_ticket_updated';
ALTER TYPE "NotificationEntityType" ADD VALUE IF NOT EXISTS 'asset_ticket';

CREATE TABLE IF NOT EXISTS "asset_tickets" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "asset_id" UUID,
    "asset_type" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "status" TEXT NOT NULL DEFAULT 'open',
    "org_membership_id" UUID NOT NULL,
    "raised_by" UUID NOT NULL,
    "handled_by" UUID,
    "resolution_note" TEXT,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_tickets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "asset_tickets_org_id_number_key" ON "asset_tickets"("org_id", "number");
CREATE INDEX IF NOT EXISTS "asset_tickets_org_id_status_idx" ON "asset_tickets"("org_id", "status");
CREATE INDEX IF NOT EXISTS "asset_tickets_org_membership_id_idx" ON "asset_tickets"("org_membership_id");
