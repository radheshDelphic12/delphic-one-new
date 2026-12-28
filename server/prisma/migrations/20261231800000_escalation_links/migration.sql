-- Escalations: an escalation can be linked to several clients, projects, contracts and resources (people involved). Additive; the old single link
-- (escalations.link_type / link_id) stays, and an old project / client link is copied here so the report counts it.
CREATE TABLE "escalation_links" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "escalation_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "ref_id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "escalation_links_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "escalation_links_escalation_id_kind_ref_id_key" ON "escalation_links"("escalation_id", "kind", "ref_id");
CREATE INDEX "escalation_links_org_id_kind_ref_id_idx" ON "escalation_links"("org_id", "kind", "ref_id");
ALTER TABLE "escalation_links" ADD CONSTRAINT "escalation_links_escalation_id_fkey" FOREIGN KEY ("escalation_id") REFERENCES "escalations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "escalation_links" ("org_id", "escalation_id", "kind", "ref_id", "label")
SELECT "org_id", "id", "link_type", "link_id", COALESCE("link_label", '')
FROM "escalations"
WHERE "link_type" IN ('project', 'client') AND "link_id" IS NOT NULL;
