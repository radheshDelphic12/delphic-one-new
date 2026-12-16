-- Escalations: urgent items with a priority, an owner, time limits and emails. Additive.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'escalation_raised';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'escalation_updated';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'escalation_overdue';
ALTER TYPE "NotificationEntityType" ADD VALUE IF NOT EXISTS 'escalation';

CREATE TABLE "escalation_settings" (
    "org_id" UUID NOT NULL,
    "enabled" BOOLEAN,
    "it_team" UUID[] DEFAULT ARRAY[]::UUID[],
    "management" UUID[] DEFAULT ARRAY[]::UUID[],
    "priorities" JSONB NOT NULL DEFAULT '{}',
    "categories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "seq" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "escalation_settings_pkey" PRIMARY KEY ("org_id")
);

CREATE TABLE "escalations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "impact" TEXT,
    "priority" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "link_type" TEXT NOT NULL DEFAULT 'general',
    "link_id" UUID,
    "link_label" TEXT,
    "raised_by" UUID NOT NULL,
    "owner_id" UUID,
    "extra_user_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "subject" TEXT NOT NULL,
    "ack_due_at" TIMESTAMP(3) NOT NULL,
    "resolve_due_at" TIMESTAMP(3) NOT NULL,
    "acknowledged_at" TIMESTAMP(3),
    "resolved_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "resolution" TEXT,
    "root_cause" TEXT,
    "prevention" TEXT,
    "escalation_level" INTEGER NOT NULL DEFAULT 0,
    "resolve_alert_at" TIMESTAMP(3),
    "last_update_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_reminded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "escalations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "escalations_org_id_number_key" ON "escalations"("org_id", "number");
CREATE INDEX "escalations_org_id_status_idx" ON "escalations"("org_id", "status");

CREATE TABLE "escalation_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "escalation_id" UUID NOT NULL,
    "actor_id" UUID,
    "action" TEXT NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "escalation_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "escalation_events_escalation_id_fkey" FOREIGN KEY ("escalation_id") REFERENCES "escalations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "escalation_events_escalation_id_created_at_idx" ON "escalation_events"("escalation_id", "created_at");

CREATE TABLE "escalation_attachments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "escalation_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "uploaded_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "escalation_attachments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "escalation_attachments_escalation_id_fkey" FOREIGN KEY ("escalation_id") REFERENCES "escalations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "escalation_attachments_escalation_id_idx" ON "escalation_attachments"("escalation_id");
