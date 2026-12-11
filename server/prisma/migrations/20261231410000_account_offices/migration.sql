-- Several offices per client / vendor account, each with its own map point (additive).
CREATE TABLE "account_offices" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "account_id" UUID NOT NULL,
  "label" TEXT NOT NULL,
  "address" TEXT,
  "city" TEXT,
  "latitude" DECIMAL(9,6),
  "longitude" DECIMAL(9,6),
  "created_by" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "account_offices_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "account_offices_account_id_idx" ON "account_offices"("account_id");
ALTER TABLE "account_offices" ADD CONSTRAINT "account_offices_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
