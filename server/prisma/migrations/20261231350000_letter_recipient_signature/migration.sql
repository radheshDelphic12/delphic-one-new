-- Letters: after the company signs, the person the letter is for signs through a private link (additive only).
ALTER TABLE "signature_requests" ADD COLUMN "recipient_token_hash" TEXT;
ALTER TABLE "signature_requests" ADD COLUMN "recipient_expires_at" TIMESTAMP(3);
ALTER TABLE "signature_requests" ADD COLUMN "recipient_signed_at" TIMESTAMP(3);
ALTER TABLE "signature_requests" ADD COLUMN "recipient_signed_name" TEXT;
CREATE UNIQUE INDEX "signature_requests_recipient_token_hash_key" ON "signature_requests"("recipient_token_hash");
