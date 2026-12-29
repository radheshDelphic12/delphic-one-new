-- Our Group: documents shared with the group's employees. ID cards: one per employee / contractor / staff member, per office.
CREATE TABLE "group_share_docs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_group_id" UUID NOT NULL,
  "company_id" UUID,
  "title" TEXT NOT NULL,
  "file_name" TEXT NOT NULL,
  "stored_name" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "visibility" TEXT NOT NULL DEFAULT 'all',
  "uploaded_by" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "group_share_docs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "group_share_docs_org_group_id_company_id_idx" ON "group_share_docs"("org_group_id", "company_id");

CREATE TABLE "group_share_viewers" (
  "doc_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  CONSTRAINT "group_share_viewers_pkey" PRIMARY KEY ("doc_id", "user_id"),
  CONSTRAINT "group_share_viewers_doc_id_fkey" FOREIGN KEY ("doc_id") REFERENCES "group_share_docs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "group_share_viewers_user_id_idx" ON "group_share_viewers"("user_id");

CREATE TABLE "id_cards" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "org_id" UUID NOT NULL,
  "org_membership_id" UUID,
  "location_id" UUID,
  "holder_type" TEXT,
  "name" TEXT,
  "designation" TEXT,
  "card_code" TEXT,
  "access_card_no" TEXT,
  "blood_group" TEXT,
  "emergency_phone" TEXT,
  "valid_until" DATE,
  "photo_stored" TEXT,
  "photo_mime" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "id_cards_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "id_cards_org_membership_id_key" ON "id_cards"("org_membership_id");
CREATE UNIQUE INDEX "id_cards_org_id_access_card_no_key" ON "id_cards"("org_id", "access_card_no");
CREATE INDEX "id_cards_org_id_idx" ON "id_cards"("org_id");

CREATE TABLE "id_card_office_settings" (
  "org_id" UUID NOT NULL,
  "location_id" UUID NOT NULL,
  "color" TEXT,
  "instructions" TEXT,
  CONSTRAINT "id_card_office_settings_pkey" PRIMARY KEY ("org_id", "location_id")
);
