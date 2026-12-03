-- People > Letters "Sign & send": a signature request linked to a letter, emailed automatically once signed (additive)
ALTER TABLE "signature_requests" ADD COLUMN "letter_id" UUID, ADD COLUMN "auto_send" JSONB, ADD COLUMN "sent_at" TIMESTAMP(3);
CREATE INDEX "signature_requests_letter_id_idx" ON "signature_requests"("letter_id");
ALTER TABLE "letters" ADD COLUMN "sent_at" TIMESTAMP(3), ADD COLUMN "sent_to" TEXT;
