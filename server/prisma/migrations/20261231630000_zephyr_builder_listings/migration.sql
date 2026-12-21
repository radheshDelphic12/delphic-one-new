-- Zephyr: builder projects listed for sale / purchase / rent, with the vendors involved. Additive; existing properties stay 'own' / 'own_inventory'.
ALTER TABLE "zx_properties"
  ADD COLUMN "builder_party_id" UUID,
  ADD COLUMN "listing_type" TEXT NOT NULL DEFAULT 'own',
  ADD COLUMN "deal_mode" TEXT NOT NULL DEFAULT 'own_inventory',
  ADD COLUMN "commission_pct" DECIMAL(6,2),
  ADD COLUMN "rera_number" TEXT,
  ADD COLUMN "possession_date" DATE;
CREATE INDEX "zx_properties_org_id_builder_party_id_idx" ON "zx_properties"("org_id", "builder_party_id");

ALTER TABLE "zx_property_units"
  ADD COLUMN "list_price" DECIMAL(16,2),
  ADD COLUMN "list_rent" DECIMAL(16,2);

CREATE TABLE "zx_property_vendors" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "property_id" UUID NOT NULL,
    "vendor_party_id" UUID NOT NULL,
    "role" TEXT,
    "notes" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "zx_property_vendors_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "zx_property_vendors_org_id_property_id_idx" ON "zx_property_vendors"("org_id", "property_id");
CREATE INDEX "zx_property_vendors_org_id_vendor_party_id_idx" ON "zx_property_vendors"("org_id", "vendor_party_id");
ALTER TABLE "zx_property_vendors" ADD CONSTRAINT "zx_property_vendors_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "zx_property_vendors" ADD CONSTRAINT "zx_property_vendors_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "zx_properties"("id") ON DELETE CASCADE ON UPDATE CASCADE;
