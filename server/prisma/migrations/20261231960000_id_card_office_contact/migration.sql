-- ID card design per office: the line under the company name, and the website and email printed on the back. Additive.
ALTER TABLE "id_card_office_settings" ADD COLUMN "tagline" TEXT;
ALTER TABLE "id_card_office_settings" ADD COLUMN "website" TEXT;
ALTER TABLE "id_card_office_settings" ADD COLUMN "email" TEXT;
